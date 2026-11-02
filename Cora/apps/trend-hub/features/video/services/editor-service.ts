// 영상 편집기의 서버 서비스(상태 조회·동작 처리·파일 제공).
import { validateReference } from '../utils/reference';
import { videoDocFromSource } from '../utils/source-edit';
import { importFileAsSource } from './clips';
import { transcriberFromEnv, type Transcriber } from '../render/transcribe';
import { speakable } from '@/features/video/utils/speech-text';
import { shortsScript, shortsDoc, validateShortsScript } from './shorts-ai';
import { titleLines } from '../utils/shorts-script';
import { reframeDoc, RATIO_LABELS } from '../utils/reframe';
import {
  renderThumbnail,
  composedThumbnail,
  clipThumbnail,
  thumbnailImage,
  VIDEO_THUMB_WIDTH,
} from './thumbnail';
import type { VideoSummary } from '@/features/card-editor/server';
import { setRenderProgress, clearRenderProgress } from './render-progress';
import path from 'node:path';
import { stat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { CoraStore } from '@/lib/db/store';
import { strategyModule } from '@/features/planning/server';
import { STARTER_TEMPLATES } from '@/features/video/utils/starter-templates';
import { templateSummary } from '@/features/video/utils/video-template';
import { VideoEditorStore, docFromTemplate } from './editor-store';
import {
  validateVideoDoc,
  voice as checkVoice,
  splitSentences,
  SHORT_MAX_SECONDS,
  type VideoDoc,
} from '@/features/video/utils/scene-doc';
import { checkFacts } from './fact-check';
import { layersFor } from './layers';
import { aiEdit } from './ai-edit';
import { aiReview } from './ai-review';
import { generateText } from '@/lib/ai/gateway';
import { recordRunUsage, recordRunFailureUsage } from '@/lib/ai/usage-settlement';
import { renderSceneVideo } from '@/features/video/render/scene-video';
import { validateExport } from '@/features/video/utils/export-settings';
import { gifFromMp4 } from '@/features/video/render/export-gif';
import { dataRoot, safeId, userVideoDir } from './paths';
import { videoStore } from './db';
import { sourcePath } from './clips';
import { withUserLock } from './lock';
import type { TtsProvider } from '@/features/video/render/tts';
import { docsFromPacket, scenesResult } from './handoff';
import { productionClaimAction } from '@/features/planning/server';
import { scopedProductionRequest, productionRequestState } from '@/features/planning/server';
import { submitProductionScenes } from '@/features/planning/server';

/** 영상 편집 페이지의 서버 쪽: 템플릿, 버전 문서, 사실 확인, 렌더. */
export const editorModule = (s: CoraStore) =>
  s.module('video-editor', db => new VideoEditorStore(db));
const usageTable = (s: CoraStore) =>
  s.module('video-editor-tts-usage', db => {
    db.exec(
      'CREATE TABLE IF NOT EXISTS cora_video_tts_usage(user_id TEXT NOT NULL,day TEXT NOT NULL,chars INTEGER NOT NULL,PRIMARY KEY(user_id,day))'
    );
    return db;
  });
const str = (v: unknown, label: string) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 200)
    throw new Error(`${label}을 확인해 주세요.`);
  return v.trim();
};
const int = (v: unknown, label: string) => {
  if (!Number.isInteger(v) || (v as number) < 1) throw new Error(`${label}을 확인해 주세요.`);
  return v as number;
};

/** 문서들의 장면 사진(서로 다른 것)을 센다. */
export function brandPhotoCount(docs: { scenes: { image?: string }[] }[]) {
  return new Set(docs.flatMap(d => d.scenes.map(x => x.image).filter((x): x is string => !!x)))
    .size;
}
/** 결과 3열 카드의 영상 그림(JPEG). 지금 저장본의 렌더가 있으면 그 화면, 없으면 첫 장면을 겹쳐 그린다. */
const composedCache = new Map<string, Buffer>();
export async function videoThumbnail(s: CoraStore, user: string, id: string) {
  const m = editorModule(s),
    got = m.get(user, id);
  if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
  // 썸네일이 있으면 결과 카드도 그것(영상 첫 화면이 아니라 표지).
  if (got.doc.thumbnail) {
    const key = id + ':thumb:' + got.meta.version,
      hit = composedCache.get(key);
    if (hit) return hit;
    const out = await thumbnailImage(got.doc, VIDEO_THUMB_WIDTH);
    if (composedCache.size > 100) composedCache.delete(composedCache.keys().next().value!);
    composedCache.set(key, out);
    return out;
  }
  const renders = m.renders(user, id),
    r = renders.find(x => !x.stale) ?? null;
  if (r) {
    try {
      return await renderThumbnail(r.dir, got.doc.scenes[0]?.seconds ?? 2);
    } catch {
      /* 파일이 지워졌으면 겹쳐 그린다 */
    }
  }
  const key = id + ':' + got.meta.version,
    hit = composedCache.get(key);
  if (hit) return hit;
  const first = got.doc.scenes[0],
    src =
      first?.video && !first.image && !first.card
        ? videoStore().getSource(user, first.video.source)
        : null;
  let out: Buffer | null = null;
  if (src && src.status === 'ready') {
    try {
      out = await clipThumbnail(sourcePath(user, src), first!.video!.start + 0.2, got.doc.ratio);
    } catch {
      /* 원본이 지워졌으면 겹쳐 그린다 */
    }
  }
  out ??= await composedThumbnail(got.doc);
  if (composedCache.size > 100) composedCache.delete(composedCache.keys().next().value!);
  composedCache.set(key, out);
  return out;
}
/** 결과 화면용 영상 요약(장면 수·길이·최근 최종 MP4). */
export function videoLibrary(s: CoraStore, user: string): VideoSummary[] {
  const m = editorModule(s);
  return m.list(user).map(meta => {
    const doc = m.get(user, meta.id)?.doc,
      fin = m.renders(user, meta.id).find(r => r.kind === 'final');
    return {
      id: meta.id,
      title: meta.title,
      clientId: meta.clientId,
      version: meta.version,
      updatedAt: meta.updatedAt,
      scenes: doc?.scenes.length ?? 0,
      seconds: Math.round((doc?.scenes ?? []).reduce((n, x) => n + x.seconds, 0)),
      final: fin
        ? { id: fin.id, version: fin.version, createdAt: fin.createdAt, stale: fin.stale }
        : null,
    };
  });
}
export function editorState(
  s: CoraStore,
  user: string,
  q: { id?: string; clientId?: string | null }
) {
  const m = editorModule(s);
  const docs = m.list(user, q.clientId === undefined ? undefined : q.clientId),
    inbox = videoInbox(s, user, m);
  // D115 이 브랜드 자료함의 사진 수: 이 브랜드 영상 문서에 올린 서로 다른 사진.
  const photoLibrary = brandPhotoCount(
    docs.map(d => m.get(user, d.id)?.doc).filter((d): d is NonNullable<typeof d> => !!d)
  );
  // 템플릿으로 만들기는 없앴다(유비 10/27: 영상 유형으로). 템플릿 틀은 AI 숏폼·요청함 초안이 안에서 쓴다.
  if (!q.id) return { docs, inbox, doc: null, photoLibrary };
  const got = m.get(user, q.id);
  if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
  return {
    docs,
    inbox,
    photoLibrary,
    doc: {
      ...got,
      versions: m.versions(user, q.id),
      renders: m.renders(user, q.id).map(({ dir: _dir, ...r }) => r),
    },
  };
}

/** 사용자 고객의 숏폼 요청 중 아직 어떤 편집 문서도 가져가지 않은 대기 건. */
function videoInbox(s: CoraStore, user: string, m: VideoEditorStore) {
  const out: {
    clientId: string;
    clientName: string;
    requestId: string;
    requestVersion: number;
    title: string;
    count: number;
    slideCount: number;
  }[] = [];
  for (const c of s.accessibleClients(user)) {
    let requests: {
      id: string;
      version: number;
      status: string;
      current: boolean;
      result?: unknown;
      packet: import('@/features/planning/server').ProductionPacket;
    }[] = [];
    try {
      requests = (productionRequestState(s, user, c.id) as { requests: typeof requests }).requests;
    } catch {
      continue;
    }
    for (const r of requests) {
      const plan = r.packet.campaign.plan;
      if (
        r.status === 'waiting' &&
        r.current &&
        !r.result &&
        plan.format === 'short_video' &&
        !m.linked(user, r.id).length
      )
        out.push({
          clientId: c.id,
          clientName: c.name,
          requestId: r.id,
          requestVersion: r.version,
          title: plan.title,
          count: plan.count,
          slideCount: plan.slideCount,
        });
    }
  }
  return out;
}

/** 사용자별 하루 유료 음성 글자 수(CORA_TTS_DAILY_CHARS, 기본 20,000). 합성 음성은 무료라 세지 않는다. */
export function ttsAllowance(
  s: CoraStore,
  user: string,
  provider: TtsProvider['id'],
  chars: number,
  env: Record<string, string | undefined> = process.env
) {
  if (provider === 'synthetic') return true;
  const limit = Number(env.CORA_TTS_DAILY_CHARS ?? 20000),
    day = new Date().toISOString().slice(0, 10),
    db = usageTable(s);
  const used =
    (
      db
        .prepare('SELECT chars FROM cora_video_tts_usage WHERE user_id=? AND day=?')
        .get(user, day) as { chars: number } | undefined
    )?.chars ?? 0;
  if (used + chars > limit) return false;
  db.prepare(
    'INSERT INTO cora_video_tts_usage VALUES (?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET chars=chars+excluded.chars'
  ).run(user, day, chars);
  return true;
}

function clientMaterial(s: CoraStore, user: string, clientId: string | null) {
  if (!clientId) return '';
  return s.withClientAccess(user, clientId, owner =>
    strategyModule(s)
      .profile(owner, clientId)
      .draft.knowledge.filter(k => k.enabled)
      .map(k => k.title + '\n' + k.text)
      .join('\n\n')
  );
}

export async function editorAction(
  s: CoraStore,
  user: string,
  b: Record<string, unknown>,
  deps: {
    tts: TtsProvider;
    generate?: (prompt: string) => Promise<{ text: string }>;
    /** 발음 검사(받아 적기). 없으면 서버 설정(CORA_TTS=openai, CORA_TTS_VERIFY≠0)으로 정한다. 최종 MP4에서만 쓴다. */
    verify?: Transcriber;
  }
) {
  const m = editorModule(s);
  const view = (id: string) => ({ doc: editorState(s, user, { id }).doc });
  switch (b.action) {
    case 'create': {
      const t = STARTER_TEMPLATES.find(x => x.id === b.templateId);
      if (!t) throw new Error('템플릿을 골라 주세요.');
      const clientId =
        b.clientId === undefined || b.clientId === null || b.clientId === ''
          ? null
          : str(b.clientId, '고객사');
      if (clientId)
        s.withClientAccess(user, clientId, owner => {
          if (owner !== user) throw new Error('소유자만 영상을 만들 수 있습니다.');
        });
      const values = (b.values && typeof b.values === 'object' ? b.values : {}) as Record<
          string,
          string
        >,
        groups = (b.groups && typeof b.groups === 'object' ? b.groups : {}) as Record<
          string,
          Record<string, string>[]
        >;
      const doc = docFromTemplate(t, values, groups),
        music = b.music === false ? undefined : videoStore().listAudio(user)[0];
      // F043: 새 영상은 사용자의 가장 최근 음악을 작게, 음성 아래로 낮춰 깔고 시작한다. music:false면 건너뛴다.
      if (music)
        doc.bgm = {
          file: `${music.id}.${music.ext}`,
          title: music.name,
          author: '',
          source: music.source || '직접 올림',
          license: music.license,
          start: 0,
          volume: 0.25,
          fadeIn: 0.5,
          fadeOut: 2,
          duck: true,
        };
      const { id } = m.create(user, clientId, str(b.title, '영상 제목'), t.id, doc);
      return view(id);
    }
    case 'save': {
      const id = str(b.id, '영상 문서');
      m.save(
        user,
        id,
        int(b.expectedVersion, '불러온 버전'),
        validateVideoDoc(b.doc),
        typeof b.note === 'string' ? b.note : '편집'
      );
      return view(id);
    }
    case 'restore': {
      const id = str(b.id, '영상 문서');
      m.restore(user, id, int(b.version, '되돌릴 버전'), int(b.expectedVersion, '불러온 버전'));
      return view(id);
    }
    // 뷰어용 장면 층(글자·자막 SVG). 저장하지 않은 편집 중 문서로 그리고, AI·비용이 없다.
    case 'layers':
      return layersFor(b.doc, b.indexes);
    // 'AI로 수정': 하루 AI 한도 안에서 한 번 요청하고, 바로 적용하지 않고 제안만 돌려준다.
    case 'ai-edit': {
      const r = await aiEdit(b, {
        reserve: () => {
          try {
            return s.reserveGeneration(user, null, '영상 AI 수정', { scope: b.scope }, Date.now(), {
              uncounted: true,
            }).id;
          } catch (e) {
            if ((e as Error).message === 'CALL_LIMIT')
              throw new Error(
                `오늘 AI 사용 한도(${s.generationWindow(user).limit}회)에 도달했어요. 내일 다시 요청하거나 직접 고쳐 주세요.`
              );
            throw e;
          }
        },
        record: (run, result) => recordRunUsage(s, user, run, result),
        fail: (run, e) => recordRunFailureUsage(s, user, run, e),
        generate: prompt =>
          (deps.generate ?? ((p: string) => generateText(user, p, 'json', { fresh: true })))(
            prompt
          ),
      });
      return { ...r, usage: s.generationWindow(user) };
    }
    // AI 검수: 규칙이 못 보는 훅·메시지·행동 안내·사실·흐름 의견(AI 1회). 문서는 고치지 않는다.
    case 'ai-review': {
      const r = await aiReview(b, {
        reserve: () => {
          try {
            return s.reserveGeneration(user, null, '영상 AI 검수', { review: true }, Date.now(), {
              uncounted: true,
            }).id;
          } catch (e) {
            if ((e as Error).message === 'CALL_LIMIT')
              throw new Error(
                `오늘 AI 사용 한도(${s.generationWindow(user).limit}회)에 도달했어요. 내일 다시 받거나 규칙 검수만 써 주세요.`
              );
            throw e;
          }
        },
        record: (run, result) => recordRunUsage(s, user, run, result),
        fail: (run, e) => recordRunFailureUsage(s, user, run, e),
        generate: prompt =>
          (deps.generate ?? ((p: string) => generateText(user, p, 'json')))(prompt),
      });
      return { ...r, usage: s.generationWindow(user) };
    }
    // AI로 숏폼·롱폼 만들기: 대본(AI 1회, AI가 꺼진 서버면 예시 대본) → 고친 대본으로 숏폼(9:16)·롱폼(16:9) 문서.
    case 'shorts-script': {
      const r = await shortsScript(b, {
        offline: process.env.CORA_GATEWAY === 'offline' && !deps.generate,
        reserve: () => {
          try {
            return s.reserveGeneration(
              user,
              typeof b.clientId === 'string' && b.clientId ? b.clientId : null,
              b.kind === 'long' ? '롱폼 대본' : '숏폼 대본',
              { shorts: true, kind: b.kind === 'long' ? 'long' : 'short' }
            ).id;
          } catch (e) {
            if ((e as Error).message === 'CALL_LIMIT')
              throw new Error(
                `오늘 AI 사용 한도(${s.generationWindow(user).limit}회)에 도달했어요. 내일 다시 시도해 주세요.`
              );
            throw e;
          }
        },
        record: (run, out) => recordRunUsage(s, user, run, out),
        fail: (run, e) => recordRunFailureUsage(s, user, run, e),
        generate: prompt =>
          (deps.generate ?? ((p: string) => generateText(user, p, 'json', { fresh: true })))(
            prompt
          ),
      });
      return { ...r, usage: s.generationWindow(user) };
    }
    case 'shorts-create': {
      const clientId =
        b.clientId === undefined || b.clientId === null || b.clientId === ''
          ? null
          : str(b.clientId, '고객사');
      let brand = '',
        accent = '#205b4a';
      if (clientId)
        s.withClientAccess(user, clientId, owner => {
          if (owner !== user) throw new Error('소유자만 영상을 만들 수 있습니다.');
          const c = s.clients.rules(owner, clientId);
          brand = c.name;
          accent = c.accent;
        });
      // 레퍼런스 대표 색은 정보 전달 판 장면 바탕색에 돌아가며 쓴다.
      const ref = validateReference(b.reference),
        script = validateShortsScript(b.script),
        doc = shortsDoc(script, { brand, accent, palette: ref?.style?.palette });
      // 만들 때 고른 자막 자리(플레이테스터 10/27). 숏폼은 앱 버튼이 가리는 아래 35%를 피한다.
      if (b.captionPos !== undefined && b.captionPos !== null) {
        const c = b.captionPos as Record<string, unknown>,
          ok = (n: unknown) =>
            typeof n === 'number' && Number.isFinite(n) && n >= 0.05 && n <= 0.95;
        if (!c || !ok(c.x) || !ok(c.y)) throw new Error('자막 자리를 확인해 주세요.');
        doc.captionPos = {
          x: c.x as number,
          y: doc.format === 'short' ? Math.min(c.y as number, 0.65) : (c.y as number),
        };
      }
      const { id } = m.create(
        user,
        clientId,
        titleLines(script.title).join(' ').slice(0, 80) ||
          (script.kind === 'long' ? 'AI 롱폼' : 'AI 숏폼'),
        `narrated-scenes`,
        doc
      );
      return view(id);
    }
    // 긴 영상 자르기 편집: 올린 영상(또는 Cora에서 만든 영상)을 통째로 한 장면에 깔아 새 문서를 만든다.
    case 'video-create': {
      const clientId =
        b.clientId === undefined || b.clientId === null || b.clientId === ''
          ? null
          : str(b.clientId, '고객사');
      let brand = '',
        accent = '#205b4a';
      if (clientId)
        s.withClientAccess(user, clientId, owner => {
          if (owner !== user) throw new Error('소유자만 영상을 만들 수 있습니다.');
          const c = s.clients.rules(owner, clientId);
          brand = c.name;
          accent = c.accent;
        });
      const src = videoStore().getSource(user, str(b.sourceId, '원본 영상'));
      if (!src || src.status !== 'ready')
        throw new Error('원본 영상을 찾을 수 없습니다. 다시 올려 주세요.');
      const title = (
        typeof b.title === 'string' && b.title.trim() ? b.title : src.name.replace(/\.[^.]+$/, '')
      ).slice(0, 80);
      const { id } = m.create(
        user,
        clientId,
        title,
        'video-edit',
        videoDocFromSource(src, { brand, accent })
      );
      return view(id);
    }
    // 내가 만든 영상(MP4)을 원본 영상으로 들여 다시 자르고 편집할 수 있게 한다.
    case 'render-to-source': {
      const id = str(b.id, '영상 문서'),
        got = m.get(user, id);
      if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
      const f = editorFile(s, user, id, str(b.renderId, '만든 영상'), 'mp4');
      const src = await importFileAsSource(
        user,
        f.path,
        `${
          got.meta.title
            .replace(/[^\w가-힣 .-]/g, '')
            .trim()
            .slice(0, 60) || 'cora-video'
        }.mp4`
      );
      return { source: { id: src.id, name: src.name, duration: src.duration } };
    }
    case 'rename': {
      const id = str(b.id, '영상 문서');
      m.rename(user, id, str(b.title, '영상 제목'));
      return view(id);
    }
    case 'fact-check': {
      const id = str(b.id, '영상 문서'),
        got = m.get(user, id);
      if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
      const material =
        typeof b.material === 'string' && b.material.trim()
          ? b.material.slice(0, 60000)
          : clientMaterial(s, user, got.meta.clientId);
      if (!material.trim())
        throw new Error(
          '대조할 브랜드 자료가 없습니다. 브랜드 지식에 자료를 넣거나 대조할 글을 붙여 넣어 주세요.'
        );
      return { findings: checkFacts(got.doc, material) };
    }
    // 다른 비율로 다시 만들기: 지금 저장본을 새 비율 복사본 문서로 만든다(원본은 그대로).
    case 'copy-ratio': {
      const id = str(b.id, '영상 문서'),
        got = m.get(user, id);
      if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
      if (b.version !== got.meta.version)
        throw new Error(
          `저장본 v${got.meta.version} 기준으로만 복사합니다. 저장한 뒤 다시 눌러 주세요.`
        );
      const to = b.ratio as VideoDoc['ratio'];
      if (!Object.hasOwn(RATIO_LABELS, to)) throw new Error('비율을 골라 주세요.');
      const doc = validateVideoDoc(reframeDoc(got.doc, to));
      const created = m.create(
        user,
        got.meta.clientId,
        `${got.meta.title} · ${to}`.slice(0, 80),
        got.meta.templateId,
        doc
      );
      return view(created.id);
    }
    case 'render': {
      if (b.confirm !== true) throw new Error('렌더를 확인해 주세요.');
      const id = str(b.id, '영상 문서'),
        got = m.get(user, id);
      if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
      if (b.version !== got.meta.version)
        throw new Error(
          `저장본 v${got.meta.version} 기준으로만 렌더합니다. 저장한 뒤 다시 눌러 주세요.`
        );
      {
        const total = got.doc.scenes.reduce((n, x) => n + x.seconds, 0);
        if (got.doc.format === 'short' && total > SHORT_MAX_SECONDS + 0.5)
          throw new Error(
            `숏폼은 ${SHORT_MAX_SECONDS}초까지예요(지금 ${Math.round(total)}초). 장면을 줄이거나 '일반 영상(롱폼)으로 바꾸기'를 눌러 주세요.`
          );
      }
      const kind = b.kind === 'final' ? 'final' : 'preview',
        doc = got.doc,
        exp = kind === 'final' ? validateExport(b.export) : undefined;
      // 본인 녹음을 쓴 장면은 AI 음성을 만들지 않으니 글자 수에서 뺀다.
      const chars = doc.scenes.reduce((n, x) => n + (x.voiceTake ? 0 : x.narration.length), 0);
      for (const [k, x] of doc.scenes.entries())
        if (
          x.voiceTake &&
          !videoStore().getAudio(user, x.voiceTake.file.replace(/\.[a-z0-9]+$/, ''))
        )
          throw new Error(
            `${k + 1}번 장면의 내 목소리 녹음 파일을 찾을 수 없어요. 다시 녹음해 주세요.`
          );
      if (chars && !ttsAllowance(s, user, deps.tts.id, chars))
        throw new Error(
          '오늘 쓸 수 있는 음성 합성 글자 수를 넘었습니다. 내일 다시 시도하거나 낭독을 줄여 주세요.'
        );
      if (doc.bgm && !videoStore().getAudio(user, doc.bgm.file.replace(/\.[a-z0-9]+$/, '')))
        throw new Error('배경음악을 찾을 수 없습니다. 음악을 다시 골라 주세요.');
      return withUserLock(user, async () => {
        const dir = path.join(
          dataRoot(),
          safeId(user),
          'video',
          'editor',
          safeId(id),
          `v${got.meta.version}-${kind}-${Date.now()}`
        );
        setRenderProgress(user, id, { done: 0, total: doc.scenes.length, stage: '렌더 준비 중' });
        try {
          const verify = kind === 'final' ? (deps.verify ?? transcriberFromEnv()) : undefined;
          const r = await renderSceneVideo(doc, {
            dir,
            tts: deps.tts,
            preview: kind === 'preview',
            ...(verify ? { verify } : {}),
            onProgress: p => setRenderProgress(user, id, p),
            musicDir: userVideoDir(user, 'audio'),
            export: exp,
            videoFile: async source => {
              const v = videoStore().getSource(user, source);
              if (!v || v.status !== 'ready')
                throw new Error('장면 영상을 찾을 수 없습니다. 영상을 다시 올려 주세요.');
              return sourcePath(user, v);
            },
          });
          if (exp?.format === 'gif')
            await gifFromMp4(r.file, path.join(dir, 'video.gif'), r.seconds);
          const rid = m.addRender(user, id, {
            version: got.meta.version,
            kind,
            seconds: r.seconds,
            dir,
            bytes: (await stat(r.file)).size,
            export: exp,
          });
          const { dir: _dir, ...render } = m.render(user, id, rid)!;
          return {
            render,
            scenes: r.scenes.map(x => ({ id: x.id, seconds: x.seconds, captions: x.captions })),
            speechIssues: r.speechIssues,
          };
        } finally {
          clearRenderProgress(user, id);
        }
      });
    }
    case 'delete': {
      // 결과물 지우기(11/2): 바로 목록에서 빠지고 30일 뒤 실제로 지운다.
      if (typeof b.id !== 'string') throw new Error('영상 문서를 찾을 수 없습니다.');
      m.remove(user, b.id);
      return { deleted: b.id };
    }
    case 'thumbnail': {
      // 썸네일 패널 미리 보기·받기(11/2): 저장 전 썸네일도 그린다. width가 없으면 영상 원래 크기.
      if (typeof b.id !== 'string') throw new Error('영상 문서를 찾을 수 없습니다.');
      const got = m.get(user, b.id);
      if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
      const doc = validateVideoDoc({ ...got.doc, thumbnail: b.thumbnail ?? null });
      if (!doc.thumbnail) throw new Error('썸네일 제목을 적어 주세요.');
      const width =
        typeof b.width === 'number' &&
        Number.isInteger(b.width) &&
        b.width >= 120 &&
        b.width <= 1080
          ? b.width
          : undefined;
      return {
        image: 'data:image/jpeg;base64,' + (await thumbnailImage(doc, width)).toString('base64'),
      };
    }
    case 'voice-sample': {
      // F041: 렌더 전에 음성을 들어 본다. 문장은 첫 내레이션 문장(또는 고정 문장)이고 최대 60자다.
      // 문서 id를 주면 내 문서여야 한다. 남의 id는 다른 동작처럼 '찾을 수 없음'으로 막는다.
      const v = checkVoice(b.voice),
        got = typeof b.id === 'string' ? m.get(user, b.id) : null;
      if (typeof b.id === 'string' && !got) throw new Error('영상 문서를 찾을 수 없습니다.');
      // 장면 음성 패널은 그 장면 낭독(저장 전 글)을 보낸다: 첫 문장만 읽는다.
      const own = typeof b.text === 'string' ? splitSentences(b.text.slice(0, 400))[0] : undefined,
        first = own ?? got?.doc.scenes.map(x => splitSentences(x.narration)[0]).find(Boolean) ?? '',
        line = (first || '안녕하세요. 이 목소리로 영상을 읽어 드릴게요.').slice(0, 60);
      if (!ttsAllowance(s, user, deps.tts.id, line.length))
        throw new Error('오늘 쓸 수 있는 음성 합성 글자 수를 넘었습니다. 내일 다시 들어 주세요.');
      const dir = await mkdtemp(path.join(tmpdir(), 'cora-voice-'));
      try {
        const r = await deps.tts.synthesize(
          speakable(line, got?.doc.pronounce),
          path.join(dir, 'sample.wav'),
          { voice: v.name, speed: v.speed }
        );
        return {
          sample: {
            text: line,
            voice: deps.tts.id === 'openai' ? v.name : 'synthetic',
            seconds: r.seconds,
            audio: 'data:audio/wav;base64,' + (await readFile(r.file)).toString('base64'),
          },
        };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    case 'claim-request': {
      const clientId = str(b.clientId, '고객사'),
        requestId = str(b.requestId, '제작 요청'),
        requestVersion = int(b.requestVersion, '제작 요청 버전');
      const prior = m.linked(user, requestId);
      if (prior.length) return { docs: prior };
      const claimed = productionClaimAction(s, user, clientId, {
        action: 'claim',
        requestId,
        requestVersion,
        version: 0,
        confirm: true,
      }) as {
        lease: { id: string; version: number };
        packet: import('@/features/planning/server').ProductionPacket;
      };
      if (claimed.packet.campaign.plan.format !== 'short_video')
        throw new Error(
          '짧은 영상 기획만 영상 제작기로 받을 수 있습니다. 카드 기획은 카드 편집기에서 받아 주세요.'
        );
      const docs = docsFromPacket(claimed.packet),
        plan = claimed.packet.campaign.plan;
      const ids = docs.map(
        (d, index) =>
          m.create(
            user,
            clientId,
            `${plan.title} ${docs.length > 1 ? `(${index + 1}/${docs.length})` : ''}`
              .trim()
              .slice(0, 80),
            'narrated-scenes',
            d,
            {
              clientId,
              requestId,
              requestVersion,
              leaseId: claimed.lease.id,
              leaseVersion: claimed.lease.version,
              index,
              count: docs.length,
            }
          ).id
      );
      return { docs: ids.map(id => m.get(user, id)!.meta) };
    }
    case 'submit-request': {
      if (b.confirm !== true) throw new Error('결과 제출을 확인해 주세요.');
      const id = str(b.id, '영상 문서'),
        got = m.get(user, id);
      if (!got) throw new Error('영상 문서를 찾을 수 없습니다.');
      const h = got.meta.handoff;
      if (!h) throw new Error('제작 요청과 연결되지 않은 영상입니다.');
      const linked = m.linked(user, h.requestId);
      if (linked.length !== h.count)
        throw new Error(`이 요청의 영상 ${h.count}개가 모두 있어야 제출할 수 있습니다.`);
      const packet = s.withClientAccess(
        user,
        h.clientId,
        owner => scopedProductionRequest(s, owner, h.clientId, h.requestId).packet
      );
      const renewed = productionClaimAction(s, user, h.clientId, {
        action: 'renew',
        confirm: true,
        requestId: h.requestId,
        requestVersion: h.requestVersion,
        leaseId: h.leaseId,
        version: h.leaseVersion,
      }) as { lease: { id: string; version: number } };
      for (const d of linked) m.setLease(user, d.id, renewed.lease.id, renewed.lease.version);
      const result = scenesResult(
        linked.map(d => m.get(user, d.id)!.doc),
        packet
      );
      return submitProductionScenes(s, user, h.clientId, {
        action: 'submit-scenes',
        confirm: true,
        requestId: h.requestId,
        leaseId: renewed.lease.id,
        requestVersion: h.requestVersion,
        version: renewed.lease.version,
        result,
      });
    }
    default:
      throw new Error('지원하지 않는 작업입니다.');
  }
}

const FILES = {
  mp4: { name: 'preview.mp4', final: 'video.mp4', type: 'video/mp4' },
  srt: { name: 'captions.srt', final: 'captions.srt', type: 'application/x-subrip; charset=utf-8' },
  manifest: { name: 'manifest.json', final: 'manifest.json', type: 'application/json' },
  gif: { name: 'preview.gif', final: 'video.gif', type: 'image/gif' },
} as const;
/** 이 사용자가 가진 렌더 파일의 경로. 아는 파일 종류만 지정할 수 있다. */
export function editorFile(
  s: CoraStore,
  user: string,
  id: string,
  renderId: string,
  kind: keyof typeof FILES
) {
  const f = FILES[kind];
  if (!f || !Object.hasOwn(FILES, kind)) throw new Error('받을 파일 형식을 확인해 주세요.');
  const r = editorModule(s).render(user, id, renderId);
  if (!r) throw new Error('렌더 파일을 찾을 수 없습니다.');
  return {
    path: path.join(r.dir, r.kind === 'final' ? f.final : f.name),
    type: f.type,
    filename: `cora-video-v${r.version}-${r.kind}.${kind === 'manifest' ? 'json' : kind}`,
  };
}
