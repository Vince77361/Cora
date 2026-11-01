// 카드 사진 생성 작업(묶음 예약·실행·글자 검사·카드 적용). 사진은 내 표에 두고, 적용하면 교수님 Slide.image 에 쓴다.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { schemaStep } from '@/lib/db/schema';
import type { CoraStore } from '@/lib/db/store';
import { validateDraft, type Project } from '@/features/card-editor/server';
import { preparationModules, type PrepGenerator } from '@/features/planning/server';
import { recordRunFailureUsage, recordRunUsage } from '@/lib/ai/usage-settlement';
import { FLUX_DEV, FalError, falKey } from './fal';
import {
  checkImageText,
  defaultOcrRunner,
  type OcrRunner,
  type TextCheck,
} from './image-text-check';
import {
  validatePlan,
  imagePrompt,
  cardImagePrompt,
  imageSizeFor,
  type PhotoPlan,
  type PlanCheck,
} from '../utils/photo-plan';
import { planContext, planPhotos, syntheticPlanner, writeScenes } from './photo-plan-service';
type ImageSize = ReturnType<typeof imageSizeFor>;

export type ImageState =
  'queued' | 'running' | 'ready' | 'applied' | 'failed' | 'unknown' | 'cancelled' | 'stale';
export interface ImageJob {
  id: string;
  clientId: string;
  itemId: string;
  projectId: string;
  version: number;
  brandVersion: number;
  runId: string;
  actorId: string;
  slideId: string;
  prompt: string;
  state: ImageState;
  attempt: number;
  started: number;
  created: number;
  error: string;
  batchId?: string;
  plan?: { style: string; scene: string; characters: string };
  size?: ImageSize;
  textCheck?: TextCheck;
  appliedVersion?: number;
  /** 출처 기록: 어떤 공급사·모델이 만들었는지. */
  provider?: string;
  model?: string;
  /** 교수님 호출 예약(work_items run) id. 유료 생성에만 있다. */
  usageRun?: string;
  /** 상태 조회 때만 채운다: 응답·비용이 불명인 시도가 있는지, 결과 사진(data URI). */
  uncertain?: boolean;
  image?: string;
}
export interface ImageCapabilities {
  enabled: boolean;
  simulation: boolean;
  provider: string;
  model: string;
  unitCapKRW: number | null;
  dailyCapKRW: number;
  dailyImages: number;
  reason: string;
}
export interface ImageDeps {
  generate?: (prompt: string) => Promise<Buffer>;
  /** undefined 면 기본 OCR, null 이면 검사하지 않음(unchecked). */
  ocr?: OcrRunner | null;
  now?: () => number;
  /** 시험·서버 설정 주입용. 없으면 process.env. */
  env?: Record<string, string | undefined>;
}
interface Generated {
  bytes: Buffer;
  provider: string;
  model: string;
  actualCostKRW: number | null;
}

const LEASE = 5 * 60_000,
  SLIDE_IMAGE_MAX = 400000,
  active = new Map<string, AbortController>();
/** 허용 모델과 모델별 상한 환경변수 키. 운영자가 모델별 견적을 확인해야 켜진다. */
export const IMAGE_MODELS: Record<string, { key: string; label: string }> = {
  [FLUX_DEV]: { key: 'FLUX_DEV', label: 'FLUX dev' },
  'openai/gpt-image-2.5': { key: 'GPT_IMAGE', label: 'gpt-image' },
};
const synthetic = (reason: string): ImageCapabilities => ({
  enabled: true,
  simulation: true,
  provider: 'synthetic',
  model: 'local-fixture',
  unitCapKRW: 0,
  dailyCapKRW: 0,
  dailyImages: 30,
  reason,
});
/** 개발·시험에서는 무료 합성 이미지가 기본. 운영(NODE_ENV=production)에서는 CORA_IMAGE_TEST_ONLY=1 일 때만 합성을 쓴다.
 * fal 을 켜려는 설정(CORA_IMAGE_ENABLED 또는 FAL_KEY)이 있는데 비용 상한·견적 근거가 빠지면 합성으로 넘어가지 않고 꺼진다. 가격을 추측하지 않는다. */
export function imageCapabilities(
  env: Record<string, string | undefined> = process.env
): ImageCapabilities {
  if (env.CORA_IMAGE_TEST_ONLY === '1') return synthetic('합성 이미지 검수 모드 · 외부 호출 없음');
  const model = env.CORA_IMAGE_MODEL?.trim() || FLUX_DEV,
    info = IMAGE_MODELS[model];
  const off = (reason: string): ImageCapabilities => ({
    enabled: false,
    simulation: false,
    provider: 'fal',
    model,
    unitCapKRW: null,
    dailyCapKRW: 0,
    dailyImages: 3,
    reason,
  });
  if (!info)
    return off(
      `허용되지 않은 이미지 모델입니다(${model}). 허용: ${Object.keys(IMAGE_MODELS).join(', ')}`
    );
  // 4장 묶음과 재시도 몇 번을 담는 기본값. 운영자가 CORA_IMAGE_DAILY_IMAGES 로 바꾼다.
  const dailyImagesEnv = Number(env.CORA_IMAGE_DAILY_IMAGES),
    dailyImages = Number.isSafeInteger(dailyImagesEnv) && dailyImagesEnv > 0 ? dailyImagesEnv : 8;
  const capKey = `CORA_IMAGE_UNIT_CAP_KRW__${info.key}`,
    quote = Number(env[capKey] ?? (model === FLUX_DEV ? env.CORA_IMAGE_UNIT_CAP_KRW : undefined)),
    daily = Number(env.CORA_IMAGE_DAILY_CAP_KRW);
  const missing = [
    ...(env.CORA_IMAGE_ENABLED === '1' ? [] : ['CORA_IMAGE_ENABLED=1']),
    ...(env.FAL_KEY?.trim() ? [] : ['FAL_KEY']),
    ...(env.CORA_IMAGE_COST_VERIFIED === '1' ? [] : ['CORA_IMAGE_COST_VERIFIED=1']),
    ...(env.CORA_IMAGE_QUOTE_REFERENCE?.trim() ? [] : ['CORA_IMAGE_QUOTE_REFERENCE']),
    ...(Number.isSafeInteger(quote) && quote > 0
      ? []
      : [model === FLUX_DEV ? `${capKey}(또는 CORA_IMAGE_UNIT_CAP_KRW)` : capKey]),
    ...(Number.isSafeInteger(daily) && daily >= (quote || 1)
      ? []
      : ['CORA_IMAGE_DAILY_CAP_KRW(장당 상한 이상)']),
  ];
  const requested = env.CORA_IMAGE_ENABLED === '1' || !!env.FAL_KEY?.trim();
  if (requested && missing.length)
    return off(
      'fal 사진 생성 설정이 덜 됐습니다. 빠진 설정: ' + missing.join(', ') + '. 호출하지 않습니다.'
    );
  if (!requested) {
    if (env.NODE_ENV === 'production')
      return off('사진 생성이 설정되지 않았습니다. 운영자가 fal 비용 상한을 확인해 켜야 합니다.');
    return synthetic(
      '무료 합성 이미지(개발용) · 외부 이미지 생성은 운영자가 공급사 비용 상한·권한을 확인해 켜기 전에는 호출하지 않습니다.'
    );
  }
  return {
    enabled: true,
    simulation: false,
    provider: 'fal',
    model,
    unitCapKRW: quote,
    dailyCapKRW: daily,
    dailyImages,
    reason: `${info.label} · 운영자가 확인한 비용 상한으로 예약합니다. 실제 청구액이 없으면 예약을 유지합니다.`,
  };
}

export class PreparedImageStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'photo-planning-images-v1', () =>
      db.exec(`
 CREATE TABLE IF NOT EXISTS preparation_image_jobs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,source_version INTEGER NOT NULL,slide_id TEXT NOT NULL,batch_id TEXT NOT NULL,body TEXT NOT NULL,image TEXT NOT NULL DEFAULT '',UNIQUE(user_id,client_id,project_id,source_version,slide_id));
 CREATE TABLE IF NOT EXISTS preparation_image_attempts(job_id TEXT NOT NULL REFERENCES preparation_image_jobs(id) ON DELETE CASCADE,attempt INTEGER NOT NULL,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,reserved_krw INTEGER NOT NULL CHECK(reserved_krw>=0),actual_krw INTEGER CHECK(actual_krw>=0),state TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(job_id,attempt));
 CREATE INDEX IF NOT EXISTS preparation_image_budget ON preparation_image_attempts(user_id,created);`)
    );
  }
  jobs(owner: string, client: string): ImageJob[] {
    return (
      this.db
        .prepare(
          'SELECT body FROM preparation_image_jobs WHERE user_id=? AND client_id=? ORDER BY rowid DESC LIMIT 300'
        )
        .all(owner, client) as { body: string }[]
    ).map(r => JSON.parse(r.body));
  }
  get(owner: string, client: string, id: string) {
    const r = this.db
      .prepare('SELECT body FROM preparation_image_jobs WHERE user_id=? AND client_id=? AND id=?')
      .get(owner, client, id) as { body: string } | undefined;
    return r ? (JSON.parse(r.body) as ImageJob) : null;
  }
  image(owner: string, client: string, id: string) {
    const r = this.db
      .prepare('SELECT image FROM preparation_image_jobs WHERE user_id=? AND client_id=? AND id=?')
      .get(owner, client, id) as { image: string } | undefined;
    return r?.image || null;
  }
  slide(owner: string, client: string, projectId: string, version: number, slideId: string) {
    const r = this.db
      .prepare(
        'SELECT body FROM preparation_image_jobs WHERE user_id=? AND client_id=? AND project_id=? AND source_version=? AND slide_id=?'
      )
      .get(owner, client, projectId, version, slideId) as { body: string } | undefined;
    return r ? (JSON.parse(r.body) as ImageJob) : null;
  }
  reserve(owner: string, j: ImageJob) {
    this.db
      .prepare(
        'INSERT INTO preparation_image_jobs(id,user_id,client_id,project_id,source_version,slide_id,batch_id,body) VALUES(?,?,?,?,?,?,?,?)'
      )
      .run(
        j.id,
        owner,
        j.clientId,
        j.projectId,
        j.version,
        j.slideId,
        j.batchId ?? j.id,
        JSON.stringify(j)
      );
    return j;
  }
  put(owner: string, j: ImageJob, image?: string) {
    const { uncertain: _u, image: _i, ...body } = j;
    void _u;
    void _i;
    if (image === undefined)
      this.db
        .prepare(
          'UPDATE preparation_image_jobs SET body=? WHERE user_id=? AND client_id=? AND id=?'
        )
        .run(JSON.stringify(body), owner, j.clientId, j.id);
    else
      this.db
        .prepare(
          'UPDATE preparation_image_jobs SET body=?,image=? WHERE user_id=? AND client_id=? AND id=?'
        )
        .run(JSON.stringify(body), image, owner, j.clientId, j.id);
    return body as ImageJob;
  }
  uncertain(owner: string, j: ImageJob) {
    return (
      j.attempt > 0 &&
      !!this.db
        .prepare(
          'SELECT 1 FROM preparation_image_attempts WHERE user_id=? AND job_id=? AND attempt=? AND actual_krw IS NULL'
        )
        .get(owner, j.id, j.attempt)
    );
  }
  cost(owner: string, since: number) {
    return this.db
      .prepare(
        'SELECT COALESCE(SUM(COALESCE(actual_krw,reserved_krw)),0) cost,COUNT(*) calls FROM preparation_image_attempts WHERE user_id=? AND created>=?'
      )
      .get(owner, since) as { cost: number; calls: number };
  }
  /** 이미지 전용 하루 상한(장 수·원화). 교수님 호출 예약과 별개로 한 번 더 막는다. */
  claim(owner: string, j: ImageJob, cap: ImageCapabilities, now: number) {
    const day = this.cost(owner, now - 86400000),
      quote = cap.unitCapKRW!;
    if (day.calls >= cap.dailyImages || day.cost + quote > cap.dailyCapKRW)
      throw new Error('IMAGE_BUDGET');
    this.db
      .prepare('INSERT INTO preparation_image_attempts VALUES(?,?,?,?,?,?,?,?)')
      .run(j.id, j.attempt, owner, j.clientId, quote, null, 'reserved', now);
  }
  settle(owner: string, j: ImageJob, cost: number | null) {
    if (cost !== null && (!Number.isSafeInteger(cost) || cost < 0))
      throw new Error('IMAGE_COST_UNKNOWN');
    this.db
      .prepare(
        'UPDATE preparation_image_attempts SET actual_krw=?,state=? WHERE user_id=? AND job_id=? AND attempt=?'
      )
      .run(cost, cost === null ? 'unknown' : 'settled', owner, j.id, j.attempt);
  }
  expire(owner: string, client: string, now: number) {
    for (const j of this.jobs(owner, client))
      if (j.state === 'running' && j.started + LEASE < now) {
        this.put(owner, {
          ...j,
          state: 'unknown',
          error: '응답 불명 · 예약 비용을 유지합니다. 자동 재시도하지 않습니다.',
        });
        this.settle(owner, j, null);
        active.get(j.id)?.abort();
      }
  }
}
/** 표 준비(schemaStep)는 트랜잭션 밖에서 해야 하므로 각 함수 맨 앞에서 부른다. */
export function imageModules(s: CoraStore) {
  preparationModules(s);
  return s.module('photo-planning-images', db => new PreparedImageStore(db));
}
function projectFor(s: CoraStore, owner: string, j: ImageJob) {
  const { p } = preparationModules(s),
    item = p.item(owner, j.clientId, j.itemId),
    project = s.get(owner, j.projectId);
  if (!item || item.projectId !== j.projectId || !project || project.clientId !== j.clientId)
    throw new Error('NOT_FOUND');
  if (
    project.version !== j.version ||
    s.clients.rules(owner, j.clientId).version !== j.brandVersion ||
    !project.slides.some(sl => sl.id === j.slideId)
  )
    throw new Error('STALE_IMAGE');
  if (!['pending', 'selected'].includes(item.status)) throw new Error('STALE_IMAGE');
  return project;
}
const ownerOnly = (owner: string, actor: string, what: string) => {
  if (owner !== actor) throw new Error(`소유자만 ${what}할 수 있습니다.`);
};

export function photoState(
  s: CoraStore,
  actor: string,
  client: string,
  deps: ImageDeps = {}
): { jobs: ImageJob[]; capabilities: ImageCapabilities } {
  const images = imageModules(s);
  return s.withClientAccess(actor, client, owner => {
    images.expire(owner, client, (deps.now ?? Date.now)());
    // 결과 사진은 적용 전(ready)인 장만 보낸다. 적용한 사진은 카드에 있다.
    const jobs = images.jobs(owner, client).map(j => ({
      ...j,
      uncertain: images.uncertain(owner, j),
      ...(j.state === 'ready' ? { image: images.image(owner, client, j.id) ?? undefined } : {}),
    }));
    return { jobs, capabilities: imageCapabilities(deps.env) };
  });
}

/** 계획 없이 한 장: 준비 항목의 사실 자료(brief)와 브랜드 규칙, 해당 카드 문구로 지시문을 만든다. */
export function enqueueImage(
  s: CoraStore,
  actor: string,
  client: string,
  itemId: string,
  version: number,
  card: number,
  now = Date.now()
) {
  const images = imageModules(s);
  return s.withClientAccess(actor, client, owner => {
    ownerOnly(owner, actor, '사진 생성 요청을 만들');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    if (!Number.isInteger(card) || card < 1 || card > project.slides.length)
      throw new Error('사진을 넣을 카드 번호를 확인해 주세요.');
    const slide = project.slides[card - 1],
      prior = images.slide(owner, client, project.id, version, slide.id);
    if (prior) return { job: prior, reused: true };
    const item = preparationModules(s).p.item(owner, client, itemId)!;
    const job: ImageJob = {
      id: randomUUID(),
      clientId: client,
      itemId,
      projectId: project.id,
      version,
      brandVersion: rules.version,
      runId: item.runId,
      actorId: actor,
      slideId: slide.id,
      prompt: cardImagePrompt(slide, card, project.slides.length, rules),
      size: imageSizeFor(card, project.design?.ratio),
      state: 'queued',
      attempt: 0,
      started: 0,
      created: now,
      error: '',
    };
    projectFor(s, owner, job);
    return { job: images.reserve(owner, job), reused: false };
  });
}

export function enqueueBatch(
  s: CoraStore,
  actor: string,
  client: string,
  itemId: string,
  version: number,
  plan: PhotoPlan,
  deps: { env?: Record<string, string | undefined>; now?: () => number } = {}
) {
  const images = imageModules(s),
    now = (deps.now ?? Date.now)(),
    cap = imageCapabilities(deps.env);
  return s.withClientAccess(actor, client, owner => {
    ownerOnly(owner, actor, '사진 생성 요청을 만들');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    // 같은 저장본, 또는 이 묶음의 적용으로 생긴 저장본에는 새 묶음을 만들지 않는다(중복 결제 방지).
    const prior = images
      .jobs(owner, client)
      .filter(
        x => x.projectId === project.id && (x.version === version || x.appliedVersion === version)
      );
    if (prior.length) {
      const ids = new Set(prior.map(x => x.batchId ?? x.id));
      return {
        jobs: images
          .jobs(owner, client)
          .filter(x => ids.has(x.batchId ?? x.id))
          .reverse(),
        reused: true,
        dropped: [] as PlanCheck['dropped'],
      };
    }
    const checked = validatePlan(plan, project.slides.length, rules, { min: 2 });
    if (!checked.plan) throw new Error('사진 계획을 확인해 주세요: ' + checked.reason);
    if (!cap.enabled || cap.unitCapKRW === null) throw new Error('IMAGE_DISABLED');
    const good = checked.plan,
      n = good.slots.length,
      day = images.cost(owner, now - 86400000);
    // 묶음 전체가 들어갈 때만 예약한다. 하나라도 넘치면 한 장도 만들지 않는다.
    if (day.cost + cap.unitCapKRW * n > cap.dailyCapKRW || day.calls + n > cap.dailyImages)
      throw new Error('IMAGE_BUDGET');
    const item = preparationModules(s).p.item(owner, client, itemId)!,
      batchId = randomUUID();
    const jobs = good.slots.map(slot =>
      images.reserve(owner, {
        id: randomUUID(),
        clientId: client,
        itemId,
        projectId: project.id,
        version,
        brandVersion: rules.version,
        runId: item.runId,
        actorId: actor,
        slideId: project.slides[slot.card - 1].id,
        prompt: imagePrompt(good, slot, rules),
        size: imageSizeFor(slot.card, project.design?.ratio),
        state: 'queued',
        attempt: 0,
        started: 0,
        created: now,
        error: '',
        batchId,
        plan: { style: good.style, scene: slot.scene, characters: good.characters },
      })
    );
    return { jobs, reused: false, dropped: checked.dropped };
  });
}

/** 묶음을 만들기 전 확인: 이미 묶음이 있으면 reused, 아니면 사진 없는 카드와 사진 한도. 장면 AI 를 부르기 전에 막을 것을 먼저 막는다. */
export function missingCards(
  s: CoraStore,
  actor: string,
  client: string,
  itemId: string,
  version: number,
  deps: { env?: Record<string, string | undefined>; now?: () => number } = {}
) {
  const images = imageModules(s),
    now = (deps.now ?? Date.now)(),
    cap = imageCapabilities(deps.env);
  return s.withClientAccess(actor, client, owner => {
    ownerOnly(owner, actor, '사진 생성 요청을 만들');
    const { project } = planContext(s, owner, client, itemId, version);
    if (
      images
        .jobs(owner, client)
        .some(
          x => x.projectId === project.id && (x.version === version || x.appliedVersion === version)
        )
    )
      return { cards: [] as number[], reused: true };
    const cards = project.slides.map((sl, i) => (sl.image ? 0 : i + 1)).filter(Boolean);
    if (!cards.length) throw new Error('모든 카드에 이미 사진이 있습니다.');
    if (!cap.enabled || cap.unitCapKRW === null) throw new Error('IMAGE_DISABLED');
    const day = images.cost(owner, now - 86400000);
    if (
      day.cost + cap.unitCapKRW * cards.length > cap.dailyCapKRW ||
      day.calls + cards.length > cap.dailyImages
    )
      throw new Error('IMAGE_BUDGET');
    return { cards, reused: false };
  });
}

/** 계획 없이 사진 없는 카드 전부를 한 묶음으로: 카드 문구로 영어 사진 지시문을 만든다(AI 호출 없음). 이미 사진이 있는 카드는 건너뛴다. */
export function enqueueMissing(
  s: CoraStore,
  actor: string,
  client: string,
  itemId: string,
  version: number,
  deps: { env?: Record<string, string | undefined>; now?: () => number } = {},
  scenes: Record<number, string> = {}
) {
  const images = imageModules(s),
    now = (deps.now ?? Date.now)(),
    cap = imageCapabilities(deps.env);
  return s.withClientAccess(actor, client, owner => {
    ownerOnly(owner, actor, '사진 생성 요청을 만들');
    const { project, rules } = planContext(s, owner, client, itemId, version);
    const prior = images
      .jobs(owner, client)
      .filter(
        x => x.projectId === project.id && (x.version === version || x.appliedVersion === version)
      );
    if (prior.length) {
      const ids = new Set(prior.map(x => x.batchId ?? x.id));
      return {
        jobs: images
          .jobs(owner, client)
          .filter(x => ids.has(x.batchId ?? x.id))
          .reverse(),
        reused: true,
        dropped: [] as PlanCheck['dropped'],
      };
    }
    const missing = project.slides
      .map((slide, i) => ({ slide, card: i + 1 }))
      .filter(x => !x.slide.image);
    if (!missing.length) throw new Error('모든 카드에 이미 사진이 있습니다.');
    if (!cap.enabled || cap.unitCapKRW === null) throw new Error('IMAGE_DISABLED');
    const n = missing.length,
      day = images.cost(owner, now - 86400000);
    if (day.cost + cap.unitCapKRW * n > cap.dailyCapKRW || day.calls + n > cap.dailyImages)
      throw new Error('IMAGE_BUDGET');
    const item = preparationModules(s).p.item(owner, client, itemId)!,
      batchId = randomUUID();
    const jobs = missing.map(({ slide, card }) =>
      images.reserve(owner, {
        id: randomUUID(),
        clientId: client,
        itemId,
        projectId: project.id,
        version,
        brandVersion: rules.version,
        runId: item.runId,
        actorId: actor,
        slideId: slide.id,
        prompt: cardImagePrompt(slide, card, project.slides.length, rules, scenes[card]),
        size: imageSizeFor(card, project.design?.ratio),
        state: 'queued',
        attempt: 0,
        started: 0,
        created: now,
        error: '',
        batchId,
        plan: { style: 'film-snap', scene: scenes[card] ?? slide.headline, characters: '' },
      })
    );
    return { jobs, reused: false, dropped: [] as PlanCheck['dropped'] };
  });
}

export function changeImage(
  s: CoraStore,
  actor: string,
  client: string,
  id: string,
  action: 'cancel' | 'retry',
  confirmUncertain = false
) {
  const images = imageModules(s);
  return s.withClientAccess(actor, client, owner => {
    const j = images.get(owner, client, id);
    if (!j) throw new Error('NOT_FOUND');
    ownerOnly(owner, actor, '사진 작업을 변경');
    if (action === 'cancel') {
      if (!['queued', 'running'].includes(j.state)) throw new Error('CONFLICT');
      if (j.state === 'running') {
        images.settle(owner, j, null);
        active.get(j.id)?.abort();
      }
      return {
        job: images.put(owner, {
          ...j,
          state: 'cancelled',
          error:
            '결과 저장을 취소했습니다. 이미 보낸 공급사 요청의 중단·비용 회수는 확인되지 않습니다.',
        }),
      };
    }
    const textFlagged = j.state === 'ready' && j.textCheck?.status === 'text';
    if (!['failed', 'unknown', 'cancelled'].includes(j.state) && !textFlagged)
      throw new Error('CONFLICT');
    if (images.uncertain(owner, j) && !confirmUncertain)
      throw new Error('이전 호출의 비용·응답이 불명입니다. 추가 호출 동의를 확인해 주세요.');
    projectFor(s, owner, j);
    return {
      job: images.put(
        owner,
        { ...j, state: 'queued', error: '', actorId: actor, textCheck: undefined },
        ''
      ),
    };
  });
}

/** 공급사 CDN 결과만 받는다. 사용자가 준 주소는 이 경로로 들어오지 않고, 리다이렉트는 거절한다. */
export async function providerImageBytes(
  url: string,
  transport: typeof fetch = fetch,
  signal?: AbortSignal
) {
  const u = new URL(url);
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    !(/(^|\.)fal\.media$/.test(u.hostname) || /(^|\.)fal\.ai$/.test(u.hostname))
  )
    throw new Error('공급사의 허용된 이미지 주소가 아닙니다.');
  const r = await transport(u.toString(), {
    redirect: 'error',
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000),
  });
  if (!r.ok || !r.headers.get('content-type')?.match(/^image\/(png|jpeg|webp)(;|$)/))
    throw new Error('공급사 이미지 형식을 확인하지 못했습니다.');
  const reader = r.body?.getReader();
  if (!reader) throw new Error('공급사 이미지가 비어 있습니다.');
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const x = await reader.read();
    if (x.done) break;
    size += x.value.length;
    if (size > 8_000_000) {
      await reader.cancel();
      throw new Error('공급사 이미지가 너무 큽니다.');
    }
    parts.push(x.value);
  }
  return { bytes: Buffer.concat(parts), type: r.headers.get('content-type')!.split(';')[0] };
}

/** fal 동기 엔드포인트 호출. 교수님 lib/core/fal.ts 는 취소 신호·전송 주입이 없어 여기서 같은 요청을 직접 보낸다. */
export async function falImageGenerator(
  prompt: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
  model: string = FLUX_DEV,
  size: ImageSize | 'square_hd' = 'square_hd'
): Promise<Generated> {
  const key = falKey();
  if (!key) throw new FalError('FAL_KEY 가 없습니다.', 400);
  const res = await transport(`https://fal.run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt,
      image_size: size,
      num_images: 1,
      // 기본 3.5보다 낮추면 피부·질감이 덜 매끈해져 실제 사진에 가깝다(11/1).
      guidance_scale: 2.8,
      enable_safety_checker: true,
      output_format: 'jpeg',
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
  });
  const text = await res.text();
  if (!res.ok) throw new FalError(`fal 응답 ${res.status}`, res.status, text.slice(0, 300));
  const json = JSON.parse(text) as { images?: { url?: string }[]; has_nsfw_concepts?: boolean[] };
  const images = (json.images ?? []).filter(i => i.url),
    nsfw = json.has_nsfw_concepts ?? [];
  const index = images.findIndex((_, i) => nsfw[i] === false);
  if (index < 0) throw new Error('공급사 안전 확인을 통과한 이미지가 없습니다.');
  const image = await providerImageBytes(images[index].url!, transport, signal);
  return { bytes: image.bytes, provider: 'fal', model, actualCostKRW: null };
}

export async function syntheticGenerator(prompt: string, signal: AbortSignal): Promise<Generated> {
  // 화면에서 취소를 확인할 수 있게 지연을 줄 수 있다. 유료 공급사로 넘어가는 일은 없다.
  const delay = Math.min(2000, Math.max(0, Number(process.env.CORA_IMAGE_TEST_DELAY_MS) || 0));
  if (delay)
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(new FalError('합성 요청 취소'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, delay);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
  // 형식 실패 경로를 화면에서 확인하기 위한 표시.
  if (prompt.includes('[synthetic-format-failure]'))
    return {
      bytes: Buffer.from('not-an-image'),
      provider: 'synthetic',
      model: 'local-fixture',
      actualCostKRW: 0,
    };
  const bytes = await sharp({
    create: { width: 1080, height: 1080, channels: 3, background: '#d699ce' },
  })
    .composite([
      {
        input: Buffer.from(
          '<svg width="1080" height="1080"><circle cx="540" cy="540" r="260" fill="#703480"/><path d="M220 760 L540 260 L860 760" fill="none" stroke="#f6eac8" stroke-width="40"/></svg>'
        ),
      },
    ])
    .png()
    .toBuffer();
  return { bytes, provider: 'synthetic', model: 'local-fixture', actualCostKRW: 0 };
}

/** 교수님 Slide.image 규칙(png/jpeg/webp data URI, 400000자 이하)에 맞게 긴 변 1080px JPEG 로 줄인다. 화질을 낮추며 맞춘다. */
export async function fitSlideImage(bytes: Buffer): Promise<string> {
  for (const size of [1080, 900, 720])
    for (const quality of [82, 72, 62, 52, 42]) {
      const out = await sharp(bytes, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      const uri = 'data:image/jpeg;base64,' + out.toString('base64');
      if (uri.length <= SLIDE_IMAGE_MAX) return uri;
    }
  throw new Error('생성 사진을 카드 사진 크기(400KB)로 줄이지 못했습니다.');
}

export async function runImage(
  s: CoraStore,
  actor: string,
  client: string,
  id: string,
  confirm: boolean,
  deps: ImageDeps = {}
) {
  const images = imageModules(s),
    now = deps.now ?? Date.now,
    cap = imageCapabilities(deps.env);
  const claim = s.withClientAccess(actor, client, owner => {
    const old = images.get(owner, client, id);
    if (!old) throw new Error('NOT_FOUND');
    ownerOnly(owner, actor, '사진 생성 비용을 실행');
    images.expire(owner, client, now());
    const current = images.get(owner, client, id)!;
    if (current.state !== 'queued') return { owner, job: current, reused: true as const };
    if (!cap.enabled || cap.unitCapKRW === null) throw new Error('IMAGE_DISABLED');
    if (confirm !== true) throw new Error('사진 생성과 비용 예약에 명시적으로 동의해 주세요.');
    projectFor(s, owner, current);
    if (images.jobs(owner, client).some(j => j.state === 'running')) throw new Error('IMAGE_BUSY');
    const j: ImageJob = {
      ...current,
      state: 'running',
      attempt: current.attempt + 1,
      started: now(),
      error: '',
    };
    images.claim(owner, j, cap, now());
    // 유료 공급사 호출은 교수님 호출 예약(하루 10회·월 원화 예약)을 같은 트랜잭션에서 잡는다. 한도면 전부 되돌아간다.
    if (!cap.simulation)
      j.usageRun = s.reserveGeneration(
        owner,
        client,
        '카드 사진 생성',
        { imageJob: j.id, attempt: j.attempt, model: cap.model },
        now()
      ).id;
    images.put(owner, j);
    return { owner, job: j, reused: false as const };
  });
  if (claim.reused) return { job: claim.job, reused: true };
  const controller = new AbortController();
  active.set(id, controller);
  const generator = deps.generate
    ? async (prompt: string): Promise<Generated> => ({
        bytes: await deps.generate!(prompt),
        provider: cap.simulation ? 'synthetic' : cap.provider,
        model: cap.model,
        actualCostKRW: cap.simulation ? 0 : null,
      })
    : cap.simulation
      ? syntheticGenerator
      : (prompt: string, signal: AbortSignal) =>
          falImageGenerator(prompt, signal, fetch, cap.model, claim.job.size);
  let result: Generated | undefined;
  try {
    try {
      result = await generator(claim.job.prompt, controller.signal);
    } catch (e) {
      recordRunFailureUsage(s, claim.owner, claim.job.usageRun, e);
      throw e;
    }
    recordRunUsage(s, claim.owner, claim.job.usageRun, {
      provider: result.provider,
      model: result.model,
    });
    const image = await fitSlideImage(result.bytes);
    const textCheck = await checkImageText(
      image,
      deps.ocr === undefined ? defaultOcrRunner() : deps.ocr
    );
    const done = result;
    return s.withClientAccess(actor, client, owner => {
      const j = images.get(owner, client, id);
      if (
        !j ||
        j.state !== 'running' ||
        j.attempt !== claim.job.attempt ||
        j.started + LEASE < now()
      )
        throw new Error('STALE_IMAGE');
      projectFor(s, owner, j);
      images.settle(owner, j, done.actualCostKRW);
      const job = images.put(
        owner,
        {
          ...j,
          state: 'ready',
          textCheck,
          provider: done.provider,
          model: done.model,
          error:
            textCheck.status === 'text'
              ? '그림 안에 글자·숫자가 보여 적용할 수 없습니다. 다시 시도해 주세요.'
              : '사용 권리와 사실 적합성을 확인한 뒤 지정 카드에 적용하세요.',
        },
        image
      );
      return { job, reused: false };
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : '사진 응답 실패';
    try {
      s.withClientAccess(claim.owner, client, owner => {
        const j = images.get(owner, client, id);
        if (j?.state === 'running' && j.attempt === claim.job.attempt) {
          images.settle(owner, j, result ? result.actualCostKRW : null);
          const uncertain =
            !result &&
            ((e instanceof FalError && !e.status) ||
              error.includes('응답') ||
              controller.signal.aborted);
          images.put(owner, {
            ...j,
            state:
              error === 'STALE_IMAGE' || error === 'NOT_FOUND'
                ? 'stale'
                : uncertain
                  ? 'unknown'
                  : 'failed',
            error: (
              '사진 결과를 저장하지 않았습니다. 자동 재시도하지 않습니다. 비용 예약은 유지합니다. ' +
              (error === 'STALE_IMAGE' ? '저장본 또는 브랜드 규칙이 바뀌었습니다.' : error)
            ).slice(0, 300),
          });
        }
      });
    } catch {
      /* 고객사·계정이 지워졌으면 남길 결과가 없다. */
    }
    throw e;
  } finally {
    if (active.get(id) === controller) active.delete(id);
  }
}

/**
 * 동의 한 번으로 묶음의 대기 장을 차례로 실행한다. 요청 하나는 다음 대기 장 1장만 만든다 —
 * 유료 생성(장당 최대 180초)을 여러 장 한 요청에 묶으면 라우트 시간 제한(maxDuration)을 넘기 때문이다.
 * 화면은 remaining이 0이 되거나 stopped가 될 때까지 다시 부른다. 한도·권한 문제면 stopped로 멈춘다.
 */
export async function runAll(
  s: CoraStore,
  actor: string,
  client: string,
  batchId: string,
  confirm: boolean,
  deps: ImageDeps = {}
) {
  if (confirm !== true) throw new Error('사진 생성과 비용 예약에 명시적으로 동의해 주세요.');
  const images = imageModules(s);
  const list = () =>
    s.withClientAccess(actor, client, owner =>
      images
        .jobs(owner, client)
        .filter(j => j.batchId === batchId)
        .reverse()
    );
  const queued = list().filter(j => j.state === 'queued');
  if (!queued.length && !list().length) throw new Error('NOT_FOUND');
  const failed: { id: string; error: string }[] = [];
  let stopped = false;
  const next = queued[0];
  if (next) {
    try {
      await runImage(s, actor, client, next.id, true, deps);
    } catch (e) {
      const error = e instanceof Error ? e.message : '사진 생성 실패';
      failed.push({ id: next.id, error });
      stopped = /BUDGET|LIMIT|IMAGE_DISABLED|NOT_FOUND|소유자/.test(error);
    }
  }
  const jobs = list();
  return {
    jobs,
    failed,
    stopped,
    remaining: stopped ? 0 : jobs.filter(j => j.state === 'queued').length,
  };
}

export function applyImage(
  s: CoraStore,
  actor: string,
  client: string,
  id: string,
  confirmNoText = false
) {
  const images = imageModules(s);
  return s.withClientAccess(actor, client, (owner, _save, update) => {
    const j = images.get(owner, client, id);
    if (!j) throw new Error('NOT_FOUND');
    // 사진의 사용 권리·사실 적합성 판단은 소유자 몫이다.
    ownerOnly(owner, actor, '생성 사진을 카드에 적용');
    if (j.state === 'applied') return { job: j, project: s.get(owner, j.projectId)!, reused: true };
    if (j.state !== 'ready') throw new Error('사진 결과가 준비되지 않았습니다.');
    if (j.textCheck?.status === 'text')
      throw new Error('그림 속 글자가 있어 적용할 수 없습니다. 다시 시도해 주세요.');
    if ((j.textCheck?.status ?? 'unchecked') === 'unchecked' && !confirmNoText)
      throw new Error('그림 속 글자 없음 확인이 필요합니다(자동 글자 검사를 하지 못했습니다).');
    const project: Project = projectFor(s, owner, j),
      image = images.image(owner, client, j.id);
    if (!image) throw new Error('사진 결과가 준비되지 않았습니다.');
    const { id: _id, version: _v, createdAt: _c, updatedAt: _u, ...draft } = project;
    void _id;
    void _v;
    void _c;
    void _u;
    // 교수님 편집 저장과 같은 길: 버전 확인 후 새 저장본을 만든다.
    const saved = update(
      project.id,
      validateDraft({
        ...draft,
        slides: project.slides.map(sl => (sl.id === j.slideId ? { ...sl, image } : sl)),
        workStatus: 'draft',
      }),
      j.version
    );
    // 같은 묶음의 다른 장은 이 적용으로 바뀐 저장본 버전으로 옮긴다. 묶음 밖 저장(사용자 편집)은 여전히 STALE 이다.
    if (j.batchId)
      for (const x of images.jobs(owner, client))
        if (
          x.batchId === j.batchId &&
          x.id !== j.id &&
          x.version === j.version &&
          x.state !== 'applied'
        )
          images.put(owner, { ...x, version: saved.version });
    return {
      project: saved,
      job: images.put(owner, { ...j, state: 'applied', appliedVersion: saved.version }),
      reused: false,
    };
  });
}

export type PhotoDeps = ImageDeps & { planner?: PrepGenerator };
export type PhotoActionResult =
  | {
      jobs: ImageJob[];
      project?: Project;
      failed?: { id: string; error: string }[];
      reused?: boolean;
      dropped?: PlanCheck['dropped'];
      note?: string;
    }
  | PlanCheck;
const text = (x: unknown, label: string) => {
  if (typeof x !== 'string' || !x || x.length > 120)
    throw new Error(label + '을(를) 확인해 주세요.');
  return x;
};
/** 화면의 작업 이름을 서비스로 잇는다. 고객사 접근·소유자 확인은 각 서비스가 같은 트랜잭션에서 한다. */
export async function photoAction(
  s: CoraStore,
  actor: string,
  input: unknown,
  deps: PhotoDeps = {}
): Promise<PhotoActionResult> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('작업을 확인해 주세요.');
  const b = input as Record<string, unknown>,
    client = text(b.clientId, '고객사'),
    version = Number(b.version);
  switch (b.action) {
    case 'plan': {
      const itemId = text(b.itemId, '콘텐츠');
      const planner =
        deps.planner ??
        syntheticPlanner(
          s.withClientAccess(actor, client, owner => {
            const { p } = preparationModules(s),
              item = p.item(owner, client, itemId);
            return (item?.projectId ? s.get(owner, item.projectId)?.slides.length : 0) ?? 0;
          })
        );
      return planPhotos(s, actor, client, itemId, version, planner);
    }
    case 'batch':
      return enqueueBatch(
        s,
        actor,
        client,
        text(b.itemId, '콘텐츠'),
        version,
        b.plan as PhotoPlan,
        deps
      );
    case 'batch-missing': {
      // 장면 AI 가 있으면(실제 AI 경로) 카드별 영어 장면을 먼저 받는다. 실패하면 카드 문구로 요청하고 이유를 알린다.
      const itemId = text(b.itemId, '콘텐츠'),
        need = missingCards(s, actor, client, itemId, version, deps);
      let scenes: Record<number, string> = {},
        note = '';
      if (!need.reused && deps.planner) {
        try {
          scenes = await writeScenes(s, actor, client, itemId, version, need.cards, deps.planner);
          const miss = need.cards.filter(c => !scenes[c]);
          if (miss.length)
            note = '장면을 받지 못한 카드(' + miss.join(', ') + ')는 카드 문구로 요청했습니다.';
        } catch (e) {
          note =
            '사진 장면 AI 를 쓰지 못해 카드 문구로 요청했습니다: ' +
            (e instanceof Error ? e.message : '');
        }
      }
      return { ...enqueueMissing(s, actor, client, itemId, version, deps, scenes), note };
    }
    case 'enqueue':
      return {
        jobs: [
          enqueueImage(
            s,
            actor,
            client,
            text(b.itemId, '콘텐츠'),
            version,
            Number(b.card ?? 1),
            (deps.now ?? Date.now)()
          ).job,
        ],
      };
    case 'run':
      return {
        jobs: [
          (await runImage(s, actor, client, text(b.id, '사진 작업'), b.confirm === true, deps)).job,
        ],
      };
    case 'run-all':
      return runAll(s, actor, client, text(b.batchId, '사진 묶음'), b.confirm === true, deps);
    case 'change': {
      if (b.change !== 'cancel' && b.change !== 'retry')
        throw new Error('사진 작업 변경 종류를 확인해 주세요.');
      return {
        jobs: [
          changeImage(
            s,
            actor,
            client,
            text(b.id, '사진 작업'),
            b.change,
            b.confirmUncertain === true
          ).job,
        ],
      };
    }
    case 'apply': {
      const r = applyImage(s, actor, client, text(b.id, '사진 작업'), b.confirmNoText === true);
      return { jobs: [r.job], project: r.project };
    }
    default:
      throw new Error('지원하지 않는 사진 작업입니다.');
  }
}
