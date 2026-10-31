import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { store, type CoraStore } from '@/lib/db/store';
import { shortsSourceHash, type Candidate, type PlanInput } from '@/features/video/services/shorts';
import type { SourceRow } from '@/features/video/services/db';

export type HumanRating = 'good' | 'needs_work' | 'unreviewed';
export type ShortsHumanFields = {
  sentence: HumanRating;
  context: HumanRating;
  goal: HumanRating;
  note: string;
};
export type ShortsHumanReview = ShortsHumanFields & {
  id: string;
  planId: string;
  sourceId: string;
  candidateIndex: number;
  version: number;
  planHash: string;
  sourceHash: string;
  candidate: Candidate;
  createdAt: string;
};
export const shortsScoreDefinition = (mode: string) =>
  mode === 'rules'
    ? '규칙 점수는 목적 단어·질문과 감탄·초당 글자 수로 계산하고, 같은 추천 요청에서 가장 높은 원본 점수를 100으로 환산한 상대 점수입니다. 다른 영상이나 요청의 점수와 직접 비교할 수 없습니다.'
    : 'AI 점수는 같은 추천 요청에서 AI가 제시한 0~100의 추천 판단입니다. 규칙 점수와 계산 기준이 다르며, 다른 영상이나 요청의 점수와 직접 비교할 수 없습니다.';
export const shortsScoreUncertainty =
  '점수는 조회수·바이럴·성공 확률이 아니며 실제 성과로 검증되지 않았습니다. 한국어 문장 완결성·앞뒤 맥락·목적 적합성은 사람이 원문과 영상을 따로 확인해 기록합니다.';
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v))
    throw new Error('저장 추천 ID를 확인해 주세요.');
  return v;
};
const index = (v: unknown) => {
  if (!Number.isSafeInteger(v) || Number(v) < 0 || Number(v) > 7)
    throw new Error('추천 구간 번호를 확인해 주세요.');
  return Number(v);
};
export function validateShortsHumanFields(value: unknown): ShortsHumanFields {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('사람 평가를 확인해 주세요.');
  const v = value as Record<string, unknown>,
    rating = (k: string) => {
      if (!['good', 'needs_work', 'unreviewed'].includes(String(v[k])) || typeof v[k] !== 'string')
        throw new Error('각 평가를 직접 선택해 주세요.');
      return v[k] as HumanRating;
    };
  const sentence = rating('sentence'),
    context = rating('context'),
    goal = rating('goal');
  if (
    [sentence, context, goal].every(x => x === 'unreviewed') ||
    typeof v.note !== 'string' ||
    !v.note.trim() ||
    v.note.length > 2000
  )
    throw new Error('확인한 기준을 하나 이상 선택하고 근거를 2000자 이내로 직접 적어 주세요.');
  return { sentence, context, goal, note: v.note };
}
/** Separate append-only human observations about a saved, unedited candidate. No score/plan mutation, AI, rendering or approval. */
export class ShortsHumanReviews {
  constructor(
    private s: CoraStore,
    private db: DatabaseSync
  ) {}
  private exists(table: string) {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(table);
  }
  private context(actor: string, planId: string, candidateIndex: number) {
    if (!this.exists('video_short_plans')) throw new Error('NOT_FOUND');
    const row = this.db
      .prepare('SELECT * FROM video_short_plans WHERE user_id=? AND id=?')
      .get(actor, planId) as Record<string, string> | undefined;
    if (!row) throw new Error('NOT_FOUND');
    const { _sourceHash, ...input } = JSON.parse(row.input) as PlanInput & {
        _sourceHash?: unknown;
      },
      candidates = JSON.parse(row.candidates) as Candidate[];
    const candidate = candidates[candidateIndex];
    if (!candidate) throw new Error('NOT_FOUND');
    const sourceHash =
      typeof _sourceHash === 'string' && /^[a-f0-9]{64}$/.test(_sourceHash) ? _sourceHash : null;
    const src = this.exists('cora_video_sources')
      ? (this.db
          .prepare('SELECT * FROM cora_video_sources WHERE user_id=? AND id=?')
          .get(actor, row.source_id) as Record<string, string | number | null> | undefined)
      : undefined;
    const source: SourceRow | null = src
      ? {
          id: String(src.id),
          name: String(src.name),
          ext: String(src.ext),
          size: Number(src.size),
          received: Number(src.received),
          status: src.status as SourceRow['status'],
          duration: Number(src.duration),
          width: Number(src.width),
          height: Number(src.height),
          hasAudio: !!src.has_audio,
          srt: src.srt ? JSON.parse(String(src.srt)) : null,
          createdAt: String(src.created),
        }
      : null;
    return {
      planId,
      sourceId: row.source_id,
      candidateIndex,
      candidate,
      input,
      mode: row.mode,
      planHash: hash(row),
      sourceHash,
      sourceCurrent:
        !!sourceHash &&
        !!source &&
        source.status === 'ready' &&
        !!source.srt?.length &&
        shortsSourceHash(source) === sourceHash,
      scoreDefinition: shortsScoreDefinition(row.mode),
      scoreUncertainty: shortsScoreUncertainty,
    };
  }
  private history(actor: string, planId: string, candidateIndex: number): ShortsHumanReview[] {
    if (!this.exists('video_short_reviews')) return [];
    return (
      this.db
        .prepare(
          'SELECT body FROM video_short_reviews WHERE user_id=? AND plan_id=? AND candidate_index=? ORDER BY version DESC'
        )
        .all(actor, planId, candidateIndex) as { body: string }[]
    ).map(r => JSON.parse(r.body) as ShortsHumanReview);
  }
  get(actor: string, planId: unknown, candidateIndex: unknown) {
    const key = id(planId),
      i = index(candidateIndex),
      ctx = this.context(actor, key, i),
      reviews = this.history(actor, key, i);
    return {
      ...ctx,
      version: reviews[0]?.version ?? 0,
      reviews: reviews.map(r => ({
        ...r,
        current:
          ctx.sourceCurrent && r.planHash === ctx.planHash && r.sourceHash === ctx.sourceHash,
      })),
    };
  }
  save(
    actor: string,
    planId: unknown,
    candidateIndex: unknown,
    expectedVersion: unknown,
    expectedPlanHash: unknown,
    fields: unknown,
    authorize: () => boolean = () => true
  ) {
    const key = id(planId),
      i = index(candidateIndex),
      v = validateShortsHumanFields(fields);
    if (
      !Number.isSafeInteger(expectedVersion) ||
      Number(expectedVersion) < 0 ||
      Number(expectedVersion) >= 100 ||
      typeof expectedPlanHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(expectedPlanHash)
    )
      throw new Error('불러온 평가 버전과 추천 원본을 확인해 주세요.');
    return this.s.withClientAccess(actor, null, () => {
      if (!authorize()) throw new Error('UNAUTHORIZED');
      const ctx = this.context(actor, key, i),
        history = this.history(actor, key, i),
        version = history[0]?.version ?? 0;
      if (!ctx.sourceCurrent || ctx.planHash !== expectedPlanHash || version !== expectedVersion)
        throw new Error('STALE');
      const review: ShortsHumanReview = {
        ...v,
        id: randomUUID(),
        planId: key,
        sourceId: ctx.sourceId,
        candidateIndex: i,
        version: version + 1,
        planHash: ctx.planHash,
        sourceHash: ctx.sourceHash!,
        candidate: ctx.candidate,
        createdAt: new Date().toISOString(),
      };
      this.db.exec(
        `CREATE TABLE IF NOT EXISTS video_short_reviews(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),plan_id TEXT NOT NULL,candidate_index INTEGER NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,UNIQUE(user_id,plan_id,candidate_index,version))`
      );
      this.db
        .prepare('INSERT INTO video_short_reviews VALUES(?,?,?,?,?,?,?)')
        .run(review.id, actor, key, i, review.version, JSON.stringify(review), review.createdAt);
      if (!authorize()) throw new Error('UNAUTHORIZED');
      return review;
    });
  }
}
export const shortsHumanReviews = () =>
  store().module('video-short-reviews', db => new ShortsHumanReviews(store(), db));
