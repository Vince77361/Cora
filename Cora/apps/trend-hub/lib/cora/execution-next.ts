import type { CoraStore } from './store';
import type { PreparationRun, PreparationStore } from './preparation';
import { strategyModule } from './strategy';
import type { CampaignStore } from './campaign';
import { operationSnapshot } from './operations-status';

const identifier = (v: unknown) =>
  typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(v) ? v : null;
const version = (v: unknown) => (Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null);
/** Called in the existing access transaction. Navigation only: no replay, expiry or writes. */
export function executionNext(
  s: CoraStore,
  p: PreparationStore,
  owner: string,
  actor: string,
  client: string,
  run: PreparationRun,
  now: number,
  campaign: CampaignStore
) {
  const profile = p.profile(owner, client),
    brand = s.clients.get(owner, client)!,
    briefs = strategyModule(s).briefs(owner, client),
    brief = briefs[0] ?? null;
  const campaignId = identifier(run.data.campaignId),
    plan = campaignId ? campaign.get(owner, client, campaignId) : null;
  const projectId = identifier(run.data.projectId),
    project = run.kind === 'revision' && projectId ? s.get(owner, projectId) : null;
  const currentProject = project?.clientId === client ? project : null;
  const operations = operationSnapshot(s, p, owner, client, now);
  const changes: {
    label: string;
    recorded: string | null;
    current: string | null;
    changed: boolean | null;
  }[] = [];
  function compare(
    label: string,
    recorded: string | null,
    current: string | null,
    changed: boolean | null = recorded === null ? null : recorded !== current
  ) {
    changes.push({ label, recorded, current, changed });
  }
  const brandVersion = version(run.data.brandVersion),
    profileVersion = version(run.data.profileVersion),
    planVersion = version(run.data.campaignVersion);
  compare('브랜드 규칙', brandVersion === null ? null : 'v' + brandVersion, 'v' + brand.version);
  compare(
    '제작 설정',
    profileVersion === null ? null : 'v' + profileVersion,
    'v' + profile.version
  );
  const oldBrief = identifier(run.data.strategyBriefId ?? run.data.briefId);
  const previousBrief = oldBrief ? briefs.find(b => b.id === oldBrief) : null;
  compare(
    '확정 방향',
    oldBrief
      ? previousBrief
        ? 'v' + previousBrief.version
        : '기록된 확정본 · 버전 확인 불가'
      : null,
    brief ? 'v' + brief.version : null,
    oldBrief === null ? null : oldBrief !== brief?.id
  );
  if (campaignId)
    compare(
      '기획 버전',
      planVersion === null ? null : 'v' + planVersion,
      plan ? 'v' + plan.version : null
    );
  if (run.kind === 'revision') {
    const v = version(run.data.projectVersion);
    compare(
      '수정 대상 콘텐츠',
      v === null ? null : 'v' + v,
      currentProject ? 'v' + currentProject.version : null
    );
  }
  const links: { label: string; href: string; reason: string }[] = [];
  const workspace = (tab: string, extra: Record<string, string> = {}) =>
    '/workspace?' + new URLSearchParams({ clientId: client, tab, ...extra });
  links.push({
    label: '기존 결과 확인',
    href: '/prepare?' + new URLSearchParams({ clientId: client }),
    reason: '먼저 저장된 후보와 편집 중인 초안을 확인하세요. 이 이동은 생성 요청이 아닙니다.',
  });
  const blockers: { code: string; message: string }[] = [];
  const add = (code: string, message: string) => blockers.push({ code, message });
  if (operations.running > 0)
    add('RUNNING', '처리 중인 요청이 있습니다. 실행 목록을 새로고침해서 상태부터 확인하세요.');
  if (operations.clientCalls.remaining === 0)
    add('CLIENT_LIMIT', '이 고객사의 최근 24시간 호출 한도에 도달했습니다.');
  if (operations.accountCalls.remaining === 0)
    add('ACCOUNT_LIMIT', '계정 전체의 최근 24시간 호출 한도에 도달했습니다.');
  if (actor !== owner)
    add(
      'OWNER_REQUIRED',
      '현재 공유 편집자입니다. 기획 확정과 이 경로의 새 제작 판단은 고객사 소유자가 진행하세요.'
    );
  const proposal = run.data.campaignProposal === true;
  if (run.kind === 'batch' && !proposal) {
    const count = plan?.plan.count ?? profile.settings.count;
    if (operations.inventory.used + count > profile.settings.maxBacklog)
      add(
        'BACKLOG_LIMIT',
        '새 묶음을 넣을 재고 여유가 없습니다. 결과함에서 후보를 제외·보관 완료로 정리하거나 제작 설정을 조정하세요.'
      );
  }
  if ((campaignId || proposal) && (!brief || brief.brandVersion !== brand.version))
    add('BRIEF_REQUIRED', '현재 브랜드 규칙에 맞는 운영 브리프를 다시 검토·확정하세요.');
  if (campaignId) {
    if (!plan)
      add(
        'PLAN_MISSING',
        '이 고객사에서 원래 기획을 찾을 수 없습니다. 다른 고객사의 기획으로 대체하지 않습니다.'
      );
    else {
      if (plan.stage !== 'selected')
        add(
          'PLAN_SELECTION',
          '현재 기획은 선택 상태가 아닙니다. 구성과 선택 이유를 다시 검토하세요.'
        );
      if (plan.briefId !== brief?.id)
        add(
          'PLAN_BRIEF_CHANGED',
          '원래 기획의 브리프가 현재 확정 방향과 다릅니다. 최신 방향으로 새 기획을 검토하세요.'
        );
      if (plan.plan.format !== 'carousel')
        add(
          'VIDEO_PENDING',
          '영상 기획은 저장·내보내기 경로를 사용하세요. 영상 제작 모듈 연결은 검증 대기입니다.'
        );
      links.push({
        label: '현재 기획 검토',
        href: workspace('campaign', { planId: plan.id, planVersion: String(plan.version) }),
        reason:
          '확인 시점의 현재 기획 버전을 읽기 전용으로 엽니다. 선택 상태를 검토하고, 수정하려면 현재 저장본을 별도로 여세요. 이전 실행을 재전송하지 않습니다.',
      });
    }
  }
  if (run.kind === 'revision') {
    if (!currentProject)
      add(
        'PROJECT_MISSING',
        '수정 대상이 삭제되었거나 다른 고객사로 이동했습니다. 이전 문장을 다른 콘텐츠에 적용하지 않습니다.'
      );
    else
      links.push({
        label: '현재 콘텐츠 직접 편집',
        href: '/studio?' + new URLSearchParams({ clientId: client, projectId: currentProject.id }),
        reason:
          '현재 버전을 열어 직접 고칠 수 있습니다. 과거 수정 요청과 브랜드 기억을 다시 적용하지 않습니다.',
      });
  }
  if (run.state === 'unknown')
    add(
      'UNCONFIRMED',
      '이 실행의 응답·과금 확인이 끝나지 않았습니다. 새 호출은 중복 비용이 생길 수 있으므로 기존 결과와 공급사 기록을 먼저 확인하세요.'
    );
  links.push({
    label: '브리프·자료 검토',
    href: workspace('brief'),
    reason: '확정한 방향과 사실 자료를 확인하세요. 과거 입력은 현재 자료로 자동 대체하지 않습니다.',
  });
  if (actor === owner)
    links.push({
      label: proposal ? '새 기획을 직접 준비' : '새 제작 설정 검토',
      href: proposal
        ? workspace('campaign')
        : '/prepare?' + new URLSearchParams({ clientId: client }),
      reason:
        '현재 자료·수량·범위를 사람이 다시 정한 뒤 별도 요청을 보낼 수 있습니다. 이동만으로 요청하지 않습니다.',
    });
  return {
    observedAt: operations.observedAt,
    changes,
    blockers,
    links,
    quotas: { client: operations.clientCalls, account: operations.accountCalls },
    notice:
      '현재 저장 상태를 확인한 안내입니다. 사실 자료 전체·편집 중인 입력·공급사 청구를 검증하지 않았습니다. 차단 사유가 없어도 재실행 허가나 성공 보장이 아니며 새 요청 시 서버에서 다시 검사합니다. 이전 요청·승인·기억·자동 실행을 복구하거나 재전송하지 않습니다.',
  };
}
