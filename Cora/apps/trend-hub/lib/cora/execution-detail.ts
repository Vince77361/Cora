import { proposalFollowupEligible } from './campaign-followup-context';
import type { CoraStore } from './store';
import type { Draft } from './model';
import { preparationModules } from './preparation-service';
import { revisionsReader } from './editor/revisions';
import { executionStatus } from './executions';
import { executionNext } from './execution-next';
import { followupEligible } from './execution-followup-context';
import { campaignModule } from './campaign';

export interface ExecutionInput {
  version: 1;
  count: number | null;
  slideCount: number | null;
  sources: { id: string; title: string }[];
  target: string | null;
  scope: string | null;
  note: string | null;
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const positive = (v: unknown, max = 1000000) =>
  Number.isSafeInteger(v) && Number(v) > 0 && Number(v) <= max ? Number(v) : null;
const id = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(v) ? v : null);
/** Only the declared input summary is copied. Never export raw run.data/prompt/errors. */
export function executionInput(value: unknown): ExecutionInput | null {
  if (
    !record(value) ||
    value.version !== 1 ||
    !Array.isArray(value.sources) ||
    value.sources.length > 100
  )
    return null;
  const sources = value.sources.flatMap(s =>
    record(s) &&
    typeof s.id === 'string' &&
    s.id.length <= 200 &&
    typeof s.title === 'string' &&
    s.title.length <= 200
      ? [{ id: s.id, title: s.title }]
      : []
  );
  if (sources.length !== value.sources.length) return null;
  const target = ['headline', 'first', 'body', 'caption'].includes(String(value.target))
    ? String(value.target)
    : null;
  const scope = ['content', 'brand'].includes(String(value.scope)) ? String(value.scope) : null;
  return {
    version: 1,
    count: positive(value.count, 3),
    slideCount: positive(value.slideCount, 12),
    sources,
    target,
    scope,
    note: typeof value.note === 'string' && value.note.length <= 1000 ? value.note : null,
  };
}
const text = (d: Draft) => ({
  title: d.idea,
  slides: d.slides.map(s => ({ headline: s.headline, body: s.body })),
  caption: d.caption,
});
/** Side-effect-free after module setup: no expiry, retries, provider requests, approval or saves. */
export function executionDetail(
  s: CoraStore,
  actor: string,
  client: string,
  runId: string,
  now = Date.now()
) {
  if (!id(runId)) throw new Error('실행 기록을 확인해 주세요.');
  const { p } = preparationModules(s),
    reader = revisionsReader(s),
    campaign = campaignModule(s);
  return s.withClientAccess(actor, client, owner => {
    const run = p.runById(owner, client, runId);
    if (!run) throw new Error('NOT_FOUND');
    function snapshot(projectId: string, version: number | null) {
      if (!version) return null;
      const current = s.get(owner, projectId);
      if (!current || current.clientId !== client) return null;
      const row = reader.get(projectId, version);
      if (!row) return null;
      try {
        const draft = JSON.parse(row.body) as Draft;
        if (draft.clientId !== client || !Array.isArray(draft.slides)) return null;
        return { version, content: text(draft) };
      } catch {
        return null;
      }
    }
    const revision = run.kind === 'revision',
      projectId = id(run.data.projectId);
    const projectIds = revision
      ? projectId
        ? [projectId]
        : []
      : p.runItems(owner, client, run.id);
    const refs = Array.isArray(run.data.resultRefs) ? run.data.resultRefs : [];
    const outputs = projectIds.flatMap(projectId => {
      const current = s.get(owner, projectId);
      if (!current || current.clientId !== client) return [];
      const ref = refs.find(r => record(r) && r.id === projectId);
      const producedVersion = revision
        ? positive(run.data.resultVersion)
        : record(ref)
          ? positive(ref.version)
          : null;
      return [
        {
          id: projectId,
          producedVersion,
          produced: snapshot(projectId, producedVersion),
          current: { version: current.version, content: text(current) },
        },
      ];
    });
    return {
      next: executionNext(s, p, owner, actor, client, run, now, campaign),
      run: {
        id: run.id,
        canFollowup: actor === owner && followupEligible(run),
        canProposalFollowup: actor === owner && proposalFollowupEligible(run),
        state: run.state,
        status: executionStatus(run),
        createdAt: run.createdAt,
        kind:
          run.data.campaignProposal === true
            ? '기획 후보'
            : revision
              ? '부분 수정'
              : '카드·캡션 제작',
      },
      input: executionInput(run.data.inputSnapshot),
      priorContent:
        revision && projectId ? snapshot(projectId, positive(run.data.projectVersion)) : null,
      outputs,
      notice:
        '실행 당시 기록된 입력 요약과 저장된 텍스트 버전입니다. 원문 자료·프롬프트·이미지·공급사 원문은 포함하지 않습니다. 과거 미기록 값은 현재 설정으로 채우지 않습니다. 비교는 생성·저장·승인·게시를 실행하지 않습니다.',
    };
  });
}
export type ExecutionDetail = ReturnType<typeof executionDetail>;
