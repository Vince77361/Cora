import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import { validateDraft, type Project } from '@/features/card-editor/server';
import { figmaExport } from '@/features/card-editor/server';
import { zip } from '@/features/card-editor/server';
import { artwork } from '@/features/card-editor/server';
import { timeline, sceneSpans, subtitles } from '@/features/video/server';
import { savedAudioBytes } from '@/features/card-editor/server';

const enc = new TextEncoder();
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(v)) throw new Error('INVALID_EXPORT');
  return v;
};
const version = (v: unknown) => {
  if (!Number.isSafeInteger(v) || Number(v) < 1) throw new Error('INVALID_EXPORT');
  return Number(v);
};
/** Exact stored scene input for the editor renderer. Missing timings are never filled from legacy defaults. */
export function productionVideoSource(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  projectId: unknown,
  expectedVersion: unknown
) {
  const client = id(clientId),
    project = id(projectId),
    expected = version(expectedVersion);
  return s.withClientAccess(actor, client, owner => {
    const p = s.get(owner, project);
    if (!p || p.clientId !== client) throw new Error('NOT_FOUND');
    if (p.version !== expected) throw new Error('CONFLICT');
    return savedVideoSourceData(p, client, project, expected);
  });
}
/** Pure renderer snapshot used only after the caller has checked owner/client/project/version under a transaction. */
export function savedVideoSourceData(
  p: Project,
  client: string,
  project: string,
  expected: number
) {
  const draft = validateDraft(p);
  if (draft.slides.some(slide => slide.seconds === undefined || slide.subtitle === undefined))
    throw new Error('EXPORT_TIMING_REQUIRED');
  // The existing renderer normalizes subtitle whitespace; retain the stored text separately.
  const rendererTimeline = timeline(draft.slides.length, draft.slides),
    spans = sceneSpans(rendererTimeline);
  const cards = draft.slides.map((slide, i) => artwork(slide, draft, i));
  if (cards.some(card => card.overflow)) throw new Error('EXPORT_OVERFLOW');
  const height = Number(/height="(\d+)"/.exec(cards[0].svg)![1]);
  const scenes = draft.slides.map((slide, i) => ({
    id: slide.id,
    svg: cards[i].svg,
    seconds: slide.seconds!,
    subtitle: slide.subtitle!,
    ...(slide.keyword ? { keyword: slide.keyword } : {}),
    ...spans[i],
  }));
  const data = {
    format: 'cora-saved-video-source-v1' as const,
    clientId: client,
    projectId: project,
    projectVersion: expected,
    width: 1080,
    height,
    ratio: draft.design?.ratio ?? '4:5',
    scenes,
    rendererTimeline,
    totalSeconds: spans[spans.length - 1].end,
    subtitles: subtitles(rendererTimeline),
    caption: draft.caption,
    ...(draft.backgroundAudio ? { audio: draft.backgroundAudio } : {}),
    policy: {
      rendered: false,
      publishing: false,
      approvalCopied: false,
      hosted: false,
      audioIncluded: !!draft.backgroundAudio,
    },
  };
  const encoded = enc.encode(JSON.stringify(data));
  if (encoded.byteLength > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
  return { ...data, snapshotHash: sha(encoded) };
}
/** Offline renderer handoff only: SVG scenes plus timing and SRT, never a rendered video receipt. */
export function productionVideoPackage(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  projectId: unknown,
  expectedVersion: unknown
) {
  const source = productionVideoSource(s, actor, clientId, projectId, expectedVersion);
  const entries = source.scenes.map((scene, i) => ({
    name: `scenes/scene-${String(i + 1).padStart(2, '0')}.svg`,
    bytes: enc.encode(scene.svg),
  }));
  entries.push(
    {
      name: 'timeline.json',
      bytes: enc.encode(
        JSON.stringify(
          {
            format: 'cora-video-timeline-v1',
            scenes: source.scenes.map(({ svg, ...scene }, i) => ({
              ...scene,
              file: entries[i].name,
            })),
            rendererTimeline: source.rendererTimeline,
            totalSeconds: source.totalSeconds,
            ratio: source.ratio,
            width: source.width,
            height: source.height,
          },
          null,
          2
        )
      ),
    },
    { name: 'subtitles.srt', bytes: enc.encode(source.subtitles) },
    { name: 'caption.txt', bytes: enc.encode(source.caption) }
  );
  if (source.audio)
    entries.push(
      { name: 'background.wav', bytes: savedAudioBytes(source.audio.data) },
      {
        name: 'audio.json',
        bytes: enc.encode(
          JSON.stringify({
            name: source.audio.name,
            license: source.audio.license,
            volume: source.audio.volume,
            fadeOut: source.audio.fadeOut,
          })
        ),
      }
    );
  const manifest = {
    format: 'cora-saved-video-package-v1',
    clientId: source.clientId,
    projectId: source.projectId,
    projectVersion: source.projectVersion,
    snapshotHash: source.snapshotHash,
    files: entries.map(e => ({ name: e.name, bytes: e.bytes.byteLength, sha256: sha(e.bytes) })),
    policy: source.policy,
  };
  entries.push(
    { name: 'manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 2)) },
    {
      name: 'README.txt',
      bytes: enc.encode(
        '저장 영상 장면의 편집/렌더 입력입니다. MP4·소리·렌더 완료·게시 승인이 아닙니다.\n장면 SVG의 사진/문안은 포함됩니다. 추가 자료 원문 필드·프로젝트 JSON·이메일은 넣지 않습니다.\n저장된 배경음악이 있으면 background.wav와 이름·이용조건 메모·음량·끝 페이드 설정의 audio.json이 포함됩니다. 메모는 이용권한 검증이 아닙니다.\n timeline.json은 저장 자막과 기존 렌더기가 정규화한 자막을 구분합니다. 비어 있는 자막도 시간에는 포함됩니다.\n렌더 뒤 전달하기 직전에 같은 고객사/프로젝트/버전의 video-check snapshotHash와 현재 로그인 사용자를 다시 확인해야 합니다.\n이미 받은 파일은 권한 철회로 회수되지 않습니다. 설치된 글꼴에 따라 배치가 달라질 수 있습니다.\n'
      ),
    }
  );
  const bytes = zip(entries);
  if (bytes.byteLength > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
  return {
    bytes,
    manifest,
    filename: `cora-${source.projectId}-v${source.projectVersion}-video-source.zip`,
  };
}
/** A bounded saved snapshot for the existing browser PNG renderer. Recomputed for the final delivery check. */
export function productionPngSource(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  projectId: unknown,
  expectedVersion: unknown
) {
  const client = id(clientId),
    project = id(projectId),
    expected = version(expectedVersion);
  return s.withClientAccess(actor, client, owner => {
    const p = s.get(owner, project);
    if (!p || p.clientId !== client) throw new Error('NOT_FOUND');
    if (p.version !== expected) throw new Error('CONFLICT');
    return savedPngSourceData(p, client, project, expected);
  });
}
/** Pure saved PNG snapshot; callers check access and version in their current transaction. */
export function savedPngSourceData(p: Project, client: string, project: string, expected: number) {
  const draft = validateDraft(p),
    cards = draft.slides.map((slide, i) => artwork(slide, draft, i));
  if (cards.some(c => c.overflow)) throw new Error('EXPORT_OVERFLOW');
  const height = Number(/height="(\d+)"/.exec(cards[0].svg)![1]);
  const data = {
    format: 'cora-saved-png-source-v1' as const,
    clientId: client,
    projectId: project,
    projectVersion: expected,
    width: 1080,
    height,
    cards: cards.map(c => c.svg),
    caption: draft.caption,
  };
  const encoded = enc.encode(JSON.stringify(data));
  if (encoded.byteLength > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
  return { ...data, snapshotHash: sha(encoded) };
}
/** Explicit export of one current saved version. No project, receipt, approval or hosted asset is written. */
export function productionSvgExport(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  projectId: unknown,
  expectedVersion: unknown
) {
  const client = id(clientId),
    project = id(projectId),
    expected = version(expectedVersion);
  return s.withClientAccess(actor, client, owner => {
    const p = s.get(owner, project);
    if (!p || p.clientId !== client) throw new Error('NOT_FOUND');
    if (p.version !== expected) throw new Error('CONFLICT');
    return savedSvgExportData(p, client, project, expected);
  });
}
/** Exact deterministic saved SVG bytes; caller checks current scope/version in its transaction. */
export function savedSvgExportData(p: Project, client: string, project: string, expected: number) {
  // Validate old stored data as well: only embedded raster images, escaped text and known layers.
  const draft = validateDraft(p),
    rendered = figmaExport(draft);
  if (rendered.cards.some(c => c.overflow)) throw new Error('EXPORT_OVERFLOW');
  const entries = [
    ...rendered.cards.map(c => ({ name: 'cards/' + c.name, bytes: enc.encode(c.svg) })),
    { name: 'frames.svg', bytes: enc.encode(rendered.frames) },
    { name: 'caption.txt', bytes: enc.encode(draft.caption) },
  ];
  if (entries.reduce((n, e) => n + e.bytes.byteLength, 0) > 20_000_000)
    throw new Error('EXPORT_TOO_LARGE');
  const manifest = {
    format: 'cora-saved-svg-export-v1',
    clientId: client,
    projectId: project,
    projectVersion: expected,
    width: 1080,
    height: rendered.height,
    cardCount: rendered.cards.length,
    files: entries.map(e => ({ name: e.name, bytes: e.bytes.byteLength, sha256: sha(e.bytes) })),
    policy: {
      publishing: false,
      approvalCopied: false,
      hosted: false,
      pngVerified: false,
      videoVerified: false,
    },
    fontPolicy: 'text elements use installed fonts; replacement fonts may change appearance',
  };
  entries.push(
    { name: 'manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 2)) },
    {
      name: 'README.txt',
      bytes: enc.encode(
        'Cora 저장 버전의 SVG 카드·캡션\n\nmanifest.json의 프로젝트 ID·버전과 파일 바이트·SHA256을 확인하세요.\n현재 저장 버전을 서버에서 읽어 생성한 파일입니다. 내보내기는 저장·검토·게시 승인이 아닙니다.\nSVG 글자는 text로 유지하며 설치된 글꼴에 따라 모양이 달라질 수 있습니다. 사진·로고는 데이터로 포함됩니다.\n브랜드 원문 자료 필드·프로젝트 JSON·이메일·자격증명은 추가로 포함하지 않습니다. 카드 문안과 사진에는 선택한 자료가 담길 수 있습니다.\nPNG·MP4 파일과 유비 모듈의 실제 렌더 통합은 이 계약에 포함되지 않습니다.\n'
      ),
    }
  );
  return { bytes: zip(entries), manifest, filename: `cora-${project}-v${expected}-svg.zip` };
}
/** SVG retention checks the exact export bytes; no card timings or browser-uploaded file is required. */
export function productionSvgFileSource(
  s: CoraStore,
  actor: string,
  client: unknown,
  project: unknown,
  expected: unknown
) {
  const out = productionSvgExport(s, actor, client, project, expected);
  return {
    ...out,
    clientId: out.manifest.clientId,
    projectId: out.manifest.projectId,
    projectVersion: out.manifest.projectVersion,
    snapshotHash: sha(out.bytes),
  };
}
