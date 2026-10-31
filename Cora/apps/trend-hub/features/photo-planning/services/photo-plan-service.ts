// 카드 사진 계획 AI 호출. 교수님 store 의 호출 예약(하루 10회·월 원화 예약)을 먼저 잡고 결과·실패를 정산 기록한다.
import type { CoraStore } from '@/lib/db/store';
import type { Project } from '@/features/card-editor/server';
import type { BrandRules } from '@/lib/brand/brand-rules';
import { preparationModules, type PrepGenerator } from '@/features/planning/server';
import { recordRunFailureUsage, recordRunUsage } from '@/lib/ai/usage-settlement';
import {
  planPrompt,
  parsePlan,
  scenePrompt,
  parseScenes,
  PHOTO_STYLES,
  type PlanCheck,
} from '../utils/photo-plan';

/** 계획·묶음 예약이 함께 쓰는 입력 확인. 준비 항목의 저장본과 버전, 브랜드 규칙을 읽는다. */
export function planContext(
  s: CoraStore,
  owner: string,
  client: string,
  itemId: string,
  version: number
): { project: Project; rules: BrandRules } {
  const { p } = preparationModules(s);
  const item = typeof itemId === 'string' ? p.item(owner, client, itemId) : null,
    project = item?.projectId ? s.get(owner, item.projectId) : null;
  if (!project || project.clientId !== client) throw new Error('NOT_FOUND');
  if (!Number.isSafeInteger(version) || project.version !== version) throw new Error('CONFLICT');
  // 보류·제외·보관한 후보에는 비용을 쓰지 않는다.
  if (!['pending', 'selected'].includes(item!.status))
    throw new Error('새 후보 또는 선택한 콘텐츠에서만 사진을 준비할 수 있습니다.');
  return { project, rules: s.clients.rules(owner, client) };
}

/** 교수님 campaign.ts 흐름 그대로: 예약 → 공급사 호출 → 성공은 recordRunUsage, 실패는 recordRunFailureUsage(예약은 돌려주지 않음). */
export async function planPhotos(
  s: CoraStore,
  actor: string,
  client: string,
  itemId: string,
  version: number,
  generate: PrepGenerator
): Promise<PlanCheck> {
  // 모듈 표 준비(schemaStep)는 트랜잭션 밖에서 한다.
  preparationModules(s);
  const claim = s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('소유자만 사진 계획을 만들 수 있습니다.');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    const usageRun = s.reserveGeneration(owner, client, '카드 사진 계획', {
      itemId,
      projectId: project.id,
      version,
    }).id;
    return { owner, project, rules, usageRun };
  });
  const prompt = planPrompt(claim.project.slides, claim.rules);
  let result: Awaited<ReturnType<PrepGenerator>>;
  try {
    result = await generate(claim.owner, prompt);
  } catch (e) {
    recordRunFailureUsage(s, claim.owner, claim.usageRun, e);
    throw e;
  }
  recordRunUsage(s, claim.owner, claim.usageRun, result);
  return parsePlan(result.text, claim.project.slides.length, claim.rules);
}

/** 사진 없는 카드 묶음 전에 카드별 영어 장면을 한 번 받는다. 예약·정산은 계획과 같다. 일부 카드가 규칙에 걸리면 그 카드는 카드 문구로 요청한다. */
export async function writeScenes(
  s: CoraStore,
  actor: string,
  client: string,
  itemId: string,
  version: number,
  cards: number[],
  generate: PrepGenerator
): Promise<Record<number, string>> {
  preparationModules(s);
  const claim = s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('소유자만 사진을 요청할 수 있습니다.');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    const usageRun = s.reserveGeneration(owner, client, '카드 사진 장면', {
      itemId,
      projectId: project.id,
      version,
    }).id;
    return { owner, project, rules, usageRun };
  });
  let result: Awaited<ReturnType<PrepGenerator>>;
  try {
    result = await generate(claim.owner, scenePrompt(claim.project.slides, cards, claim.rules));
  } catch (e) {
    recordRunFailureUsage(s, claim.owner, claim.usageRun, e);
    throw e;
  }
  recordRunUsage(s, claim.owner, claim.usageRun, result);
  return parseScenes(result.text, cards, claim.rules);
}

/** 외부 호출 없는 합성 계획기(오프라인·검수 모드). 표지·가운데·마지막 앞 카드에 숫자 없는 장면을 둔다. */
export function syntheticPlanner(slideCount: number): PrepGenerator {
  return async () => {
    const cards = [
      ...new Set([1, Math.max(2, Math.ceil(slideCount / 2)), Math.max(3, slideCount - 1)]),
    ].filter(c => c <= slideCount);
    while (cards.length < 3 && cards.length < slideCount) cards.push(cards.length + 1);
    return {
      text: JSON.stringify({
        style: PHOTO_STYLES[1].id,
        characters: '합성 인물: 남색 외투, 노란 목도리',
        slots: cards
          .slice(0, 3)
          .map(card => ({ card, scene: '합성 검수용 장면, 밤하늘 아래 조용한 공원' })),
      }),
      provider: 'synthetic',
      model: 'local-plan-fixture',
      cost: 0,
    };
  };
}
