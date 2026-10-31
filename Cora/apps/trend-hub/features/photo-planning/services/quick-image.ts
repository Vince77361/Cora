// AI로 사진 만들기: 카드 한 장·영상 장면 하나에 바로 넣을 사진 1장. 기존 사진 작업과 같은 공급사·비용 규칙을 쓴다.
// - 개발·시험: 무료 합성 사진(외부 호출 없음). 운영: 운영자가 fal 비용 상한을 켰을 때만, 사용자가 비용에 동의해야 호출.
// - 유료 호출은 하루 AI 호출·월 예산 예약(reserveGeneration)을 먼저 잡고, 끝나면 사용을 기록한다. 자동 재시도 없음.
import type { CoraStore } from '@/lib/cora/store';
import { recordRunFailureUsage, recordRunUsage } from '@/lib/cora/usage-settlement';
import {
  imageCapabilities,
  falImageGenerator,
  syntheticGenerator,
  fitSlideImage,
  type ImageDeps,
} from './prepared-images';
import { checkImageText, defaultOcrRunner, type TextCheck } from './image-text-check';
import {
  quickImagePrompt,
  quickImageSize,
  hasHangul,
  translateScenePrompt,
  type QuickTarget,
} from '../utils/quick-image';
import { generateText, textAiState } from '@/lib/cora/gateway';

export interface QuickImageInput {
  target: QuickTarget;
  clientId?: string | null;
  description: string;
  headline?: string;
  body?: string;
  ratio?: string;
  /** 영상 전체 화풍(AI 대본의 visual_style). 장면마다 같은 화풍으로. */ style?: string;
  confirm?: boolean;
}
export interface QuickImageResult {
  image: string;
  provider: string;
  model: string;
  simulation: boolean;
  textCheck: TextCheck;
  used: number;
  limit: number;
}

const day = (now: number) => new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
const counter = (s: CoraStore) =>
  s.module('quick-image-count', db => {
    db.exec(
      'CREATE TABLE IF NOT EXISTS cora_quick_images(user_id TEXT NOT NULL,day TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(user_id,day))'
    );
    return {
      used: (u: string, now: number) =>
        Number(
          (
            db
              .prepare('SELECT count FROM cora_quick_images WHERE user_id=? AND day=?')
              .get(u, day(now)) as { count: number } | undefined
          )?.count ?? 0
        ),
      add: (u: string, now: number) =>
        db
          .prepare(
            'INSERT INTO cora_quick_images VALUES(?,?,1) ON CONFLICT(user_id,day) DO UPDATE SET count=count+1'
          )
          .run(u, day(now)),
    };
  });
const busy = new Set<string>();

/** 화면에 보일 상태: 켜짐·무료 합성인지·하루 남은 장수. */
export function quickImageState(s: CoraStore, user: string, deps: ImageDeps = {}) {
  const cap = imageCapabilities(deps.env),
    now = (deps.now ?? Date.now)();
  return {
    enabled: cap.enabled,
    simulation: cap.simulation,
    model: cap.model,
    unitCapKRW: cap.unitCapKRW,
    reason: cap.reason,
    used: counter(s).used(user, now),
    limit: cap.dailyImages,
  };
}

/** 한글 설명을 영어 장면으로 바꾸는 글 AI. 실패하면 null(한글 그대로 쓴다). */
type Translate = ((korean: string, user: string) => Promise<string | null>) | null;
const defaultTranslate: Translate = async (korean, user) => {
  if (!textAiState().enabled) return null;
  const r = await generateText(user, translateScenePrompt(korean), 'text');
  return r.text;
};
const cleanEnglish = (v: string | null) => {
  const t = (v ?? '')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .split('\n')[0]
    .trim();
  return t && !hasHangul(t) && t.length >= 8 ? t.slice(0, 300) : null;
};

export async function quickImage(
  s: CoraStore,
  user: string,
  input: QuickImageInput,
  deps: ImageDeps & { translate?: Translate } = {}
): Promise<QuickImageResult> {
  const cap = imageCapabilities(deps.env),
    now = deps.now ?? Date.now,
    c = counter(s);
  if (!cap.enabled) throw new Error(cap.reason);
  if (input.target !== 'card' && input.target !== 'video')
    throw new Error('사진을 넣을 곳을 확인해 주세요.');
  const clientId = typeof input.clientId === 'string' && input.clientId ? input.clientId : null;
  let brand = '',
    accent = '';
  if (clientId)
    s.withClientAccess(user, clientId, owner => {
      const r = s.clients.rules(owner, clientId);
      brand = r.name;
      accent = r.accent;
    });
  const promptInput = {
    description: String(input.description ?? ''),
    headline: input.headline,
    body: input.body,
    brand,
    accent,
    target: input.target,
    ratio: input.ratio,
    style: typeof input.style === 'string' ? input.style : undefined,
  };
  let prompt = quickImagePrompt(promptInput);
  if (c.used(user, now()) >= cap.dailyImages)
    throw new Error(
      `오늘 AI 사진 한도(${cap.dailyImages}장)를 다 썼어요. 내일 다시 만들 수 있어요.`
    );
  if (!cap.simulation && input.confirm !== true)
    throw new Error('AI 사진 생성은 비용이 들어요. 비용에 동의한 뒤 다시 눌러 주세요.');
  if (busy.has(user)) throw new Error('사진을 만드는 중이에요. 끝난 뒤 다시 눌러 주세요.');
  busy.add(user);
  try {
    // 유료: 호출 전에 하루 호출·월 예산을 예약한다(한도면 여기서 멈추고 공급사를 부르지 않는다).
    const run = cap.simulation
      ? undefined
      : s.reserveGeneration(
          user,
          clientId,
          input.target === 'video' ? '영상 장면 사진 생성' : '카드 사진 생성',
          { quickImage: true, model: cap.model },
          now()
        ).id;
    c.add(user, now());
    // 실제 그림 AI에만: 한글 설명을 영어 장면 한 줄로 바꿔 넣는다(실패해도 한글 그대로 진행). 시험에서 generate를 주입하면 기본 번역을 부르지 않는다.
    const translate =
      deps.translate !== undefined ? deps.translate : deps.generate ? null : defaultTranslate;
    const korean =
      promptInput.description.trim() ||
      [promptInput.headline, promptInput.body].filter(Boolean).join(' — ');
    if (!cap.simulation && translate && hasHangul(korean)) {
      let english: string | null = null;
      try {
        english = cleanEnglish(await translate(korean, user));
      } catch {
        english = null;
      }
      if (english) prompt = quickImagePrompt({ ...promptInput, description: english });
    }
    const controller = new AbortController();
    let out: { bytes: Buffer; provider: string; model: string };
    try {
      out = deps.generate
        ? {
            bytes: await deps.generate(prompt),
            provider: cap.simulation ? 'synthetic' : cap.provider,
            model: cap.model,
          }
        : cap.simulation
          ? await syntheticGenerator(prompt, controller.signal)
          : await falImageGenerator(
              prompt,
              controller.signal,
              fetch,
              cap.model,
              quickImageSize(input.ratio)
            );
    } catch (e) {
      recordRunFailureUsage(s, user, run, e);
      throw e;
    }
    recordRunUsage(s, user, run, { provider: out.provider, model: out.model });
    const image = await fitSlideImage(out.bytes);
    const textCheck = await checkImageText(
      image,
      deps.ocr === undefined ? defaultOcrRunner() : deps.ocr
    );
    return {
      image,
      provider: out.provider,
      model: out.model,
      simulation: cap.simulation,
      textCheck,
      used: c.used(user, now()),
      limit: cap.dailyImages,
    };
  } finally {
    busy.delete(user);
  }
}
