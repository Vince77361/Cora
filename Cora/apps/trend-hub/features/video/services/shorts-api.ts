import { store } from '@/lib/db/store';
import { generateText } from '@/lib/ai/gateway';
import { dailyGenerationLimit } from '@/lib/ai/generation-limit';
import { ApiError } from '@/lib/http/errors';
import { shortsHumanReviews } from '../utils/shorts-human-review';
import { assertShortsCandidates } from './shorts-plan-request';
import { withUserLock } from './lock';
import {
  THEMES,
  currentShortsPlan,
  planShorts,
  readySource,
  renderShort,
  shortsPlans,
  transcribe,
  validatePlanInput,
  validateShortOptions,
  whisperConfigured,
  type ShortRender,
} from './shorts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

/** GET ?sourceId= : 저장한 추천, 주제 예시, 로컬 받아쓰기 가능 여부. planId가 있으면 그 사람 평가 한 건. */
export function shortsRead(
  userId: string,
  q: { sourceId?: string; planId?: string; candidateIndex?: string }
) {
  if (q.planId !== undefined)
    return shortsHumanReviews().get(
      userId,
      q.planId,
      /^[0-7]$/.test(q.candidateIndex ?? '') ? Number(q.candidateIndex) : NaN
    );
  return {
    plans: shortsPlans().list(userId, q.sourceId),
    themes: Object.entries(THEMES).map(([id, t]) => ({ id, label: t.label, guide: t.guide })),
    whisper: whisperConfigured(),
  };
}

/**
 * POST {action:'plan', sourceId, mode:'ai'|'rules', theme, custom?, count, minSec, maxSec, audience?, rangeStart?, rangeEnd?}
 * POST {action:'render', sourceId, items:[{start,end,title?,keyword?,hook?}], fit?, burn?, hookCard?, bgmId?, bgmVolume?, voiceVolume?, fadeOut?}
 * POST {action:'transcribe', sourceId, lang?}
 * POST {action:'human-review', planId, candidateIndex, expectedVersion, planHash, fields}
 */
export async function shortsAct(
  userId: string,
  b: Body,
  /** 본문을 읽은 뒤 다시 확인한 로그인 사용자 ID. */
  freshUserId: () => string | undefined
): Promise<{ data: unknown; created?: boolean }> {
  if (b.action === 'human-review') {
    const fresh = freshUserId();
    if (!fresh) throw new ApiError('UNAUTHENTICATED', '로그인이 필요합니다.', 401);
    return {
      data: {
        review: shortsHumanReviews().save(
          fresh,
          b.planId,
          b.candidateIndex,
          b.expectedVersion,
          b.planHash,
          b.fields,
          () => freshUserId() === fresh
        ),
      },
      created: true,
    };
  }
  if (typeof b.sourceId !== 'string') throw new Error('원본 영상이 필요합니다.');
  if (b.action === 'plan') {
    const input = validatePlanInput(b);
    const mode = b.mode === 'rules' ? 'rules' : 'ai';
    if (mode === 'ai' && store().generationCount(userId) >= dailyGenerationLimit())
      throw new ApiError(
        'RATE_LIMITED',
        `하루 ${dailyGenerationLimit()}회 AI 한도입니다. 규칙 기반 추천은 계속 쓸 수 있습니다.`,
        429
      );
    return {
      data: {
        plan: await planShorts(userId, b.sourceId, input, mode, async (uid, prompt) => {
          store().addItem(uid, 'run', 'AI 숏츠 구간 추천', { sourceId: b.sourceId });
          return generateText(uid, prompt);
        }),
      },
      created: true,
    };
  }
  if (b.action === 'render') {
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 8)
      throw new Error('만들 숏츠 구간을 1~8개 골라 주세요.');
    const items = (b.items as Record<string, unknown>[]).map(x => ({
      start: Number(x.start),
      end: Number(x.end),
      title: typeof x.title === 'string' ? x.title.slice(0, 30) : '',
      keyword: typeof x.keyword === 'string' ? x.keyword.slice(0, 20) : '',
      hook: typeof x.hook === 'string' ? x.hook.slice(0, 40) : '',
    })) as ShortRender[];
    const preflight = () => {
      if (b.planId !== undefined) {
        if (typeof b.planId !== 'string') throw new Error('저장한 추천을 확인해 주세요.');
        const plan = currentShortsPlan(userId, b.planId, b.sourceId as string);
        assertShortsCandidates(
          plan.input,
          items,
          readySource(userId, b.sourceId as string).duration
        );
      }
    };
    preflight();
    const options = validateShortOptions(b);
    return withUserLock(userId, async () => {
      const results = [];
      for (const it of items) {
        preflight();
        const r = await renderShort(userId, b.sourceId as string, it, options);
        results.push({ ...r, url: `/api/cora/video-clips/${r.clip.id}` });
      }
      return { data: { shorts: results }, created: true };
    });
  }
  if (b.action === 'transcribe')
    return withUserLock(userId, async () => ({
      data: {
        segments: (
          await transcribe(userId, b.sourceId as string, typeof b.lang === 'string' ? b.lang : 'ko')
        ).length,
      },
    }));
  throw new Error('지원하지 않는 숏츠 작업입니다.');
}
