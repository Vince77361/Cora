import { dailyGenerationLimit } from '@/lib/cora/generation-limit';
import { shortsHumanReviews } from '@/lib/cora/video/shorts-human-review';
import { NextRequest } from 'next/server';
import { json, body } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { generateText } from '@/lib/cora/gateway';
import { auth, fail } from '@/lib/cora/video/http';
import { assertShortsCandidates } from '@/lib/cora/shorts-plan-request';
import { withUserLock } from '@/lib/cora/video/lock';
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
} from '@/lib/cora/video/shorts';
export const runtime = 'nodejs';
export const maxDuration = 900;
/** GET ?sourceId= : saved plans, theme presets and whether local transcription is available. */
export function GET(req: NextRequest) {
  const a = auth(req, false);
  if ('res' in a) return a.res;
  if (req.nextUrl.searchParams.has('planId')) {
    try {
      return json(
        shortsHumanReviews().get(
          a.u.id,
          req.nextUrl.searchParams.get('planId'),
          /^[0-7]$/.test(req.nextUrl.searchParams.get('candidateIndex') ?? '')
            ? Number(req.nextUrl.searchParams.get('candidateIndex'))
            : NaN
        )
      );
    } catch (e) {
      return humanFailure(e);
    }
  }
  return json({
    plans: shortsPlans().list(a.u.id, req.nextUrl.searchParams.get('sourceId') ?? undefined),
    themes: Object.entries(THEMES).map(([id, t]) => ({ id, label: t.label, guide: t.guide })),
    whisper: whisperConfigured(),
  });
}
/**
 * POST {action:'plan', sourceId, mode:'ai'|'rules', theme, custom?, count, minSec, maxSec, audience?, rangeStart?, rangeEnd?}
 * POST {action:'render', sourceId, items:[{start,end,title?,keyword?,hook?}], fit?, burn?, hookCard?, bgmId?, bgmVolume?, voiceVolume?, fadeOut?}
 * POST {action:'transcribe', sourceId, lang?}
 */
export async function POST(req: NextRequest) {
  const a = auth(req, true);
  if ('res' in a) return a.res;
  const u = a.u;
  try {
    const b = await body(req);
    if (b.action === 'human-review') {
      const fresh = auth(req, true);
      if ('res' in fresh) return fresh.res;
      try {
        return json(
          {
            review: shortsHumanReviews().save(
              fresh.u.id,
              b.planId,
              b.candidateIndex,
              b.expectedVersion,
              b.planHash,
              b.fields,
              () => {
                const a = auth(req, true);
                return !('res' in a) && a.u.id === fresh.u.id;
              }
            ),
          },
          201
        );
      } catch (e) {
        return humanFailure(e);
      }
    }
    if (typeof b.sourceId !== 'string') throw new Error('원본 영상이 필요합니다.');
    if (b.action === 'plan') {
      const input = validatePlanInput(b);
      const mode = b.mode === 'rules' ? 'rules' : 'ai';
      if (mode === 'ai' && store().generationCount(u.id) >= dailyGenerationLimit())
        return json(
          {
            error: `하루 ${dailyGenerationLimit()}회 AI 한도입니다. 규칙 기반 추천은 계속 쓸 수 있습니다.`,
          },
          429
        );
      return json(
        {
          plan: await planShorts(u.id, b.sourceId, input, mode, async (userId, prompt) => {
            store().addItem(userId, 'run', 'AI 숏츠 구간 추천', { sourceId: b.sourceId });
            return generateText(userId, prompt);
          }),
        },
        201
      );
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
          const plan = currentShortsPlan(u.id, b.planId, b.sourceId as string);
          assertShortsCandidates(
            plan.input,
            items,
            readySource(u.id, b.sourceId as string).duration
          );
        }
      };
      preflight();
      const options = validateShortOptions(b);
      return await withUserLock(u.id, async () => {
        const results = [];
        for (const it of items) {
          preflight();
          const r = await renderShort(u.id, b.sourceId as string, it, options);
          results.push({ ...r, url: `/api/cora/video-clips/${r.clip.id}` });
        }
        return json({ shorts: results }, 201);
      });
    }
    if (b.action === 'transcribe')
      return await withUserLock(u.id, async () =>
        json({
          segments: (
            await transcribe(u.id, b.sourceId as string, typeof b.lang === 'string' ? b.lang : 'ko')
          ).length,
        })
      );
    throw new Error('지원하지 않는 숏츠 작업입니다.');
  } catch (e) {
    return fail(e);
  }
}

function humanFailure(e: unknown) {
  const m = e instanceof Error ? e.message : '';
  return m === 'NOT_FOUND'
    ? json({ error: '현재 계정의 저장 추천 구간을 찾을 수 없습니다.' }, 404)
    : m === 'STALE'
      ? json(
          {
            error: '추천 원본·자막 또는 평가 버전이 바뀌었습니다. 저장하지 않았습니다.',
            code: 'STALE',
          },
          409
        )
      : m === 'UNAUTHORIZED'
        ? json({ error: '현재 로그인이 유효하지 않습니다.' }, 401)
        : fail(e);
}
