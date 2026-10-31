import { NextRequest } from 'next/server';
import { readFile } from 'node:fs/promises';
import { json, body } from '@/lib/http/http';
import { store } from '@/lib/db/store';
import { auth, fail } from '@/features/video/server';
import { videoStore } from '@/features/video/server';
import {
  editorAction,
  editorFile,
  editorState,
  videoLibrary,
  videoThumbnail,
  fontSamplePng,
  lazyTts,
  getRenderProgress,
} from '@/features/video/server';
/** 영상 문서 저장 요청 상한: 숏폼 장면마다 사진 2장(장당 400KB 안)까지 담는다. */
const VIDEO_DOC_MAX_BYTES = 12_000_000;
export const runtime = 'nodejs';
export const maxDuration = 300;
/** GET: templates, my documents and the open document; with render & file, the rendered file itself. */
export async function GET(req: NextRequest) {
  const a = auth(req, false);
  if ('res' in a) return a.res;
  const q = req.nextUrl.searchParams,
    id = q.get('id') ?? undefined,
    render = q.get('render'),
    file = q.get('file');
  try {
    const sample = q.get('fontSample');
    if (sample)
      return new Response(new Uint8Array(await fontSamplePng(sample)), {
        headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' },
      });
    // 결과 3열 카드의 영상 그림.
    if (id && q.get('thumb') === '1')
      return new Response(new Uint8Array(await videoThumbnail(store(), a.u.id, id)), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' },
      });
    // 결과 화면 한 목록용 영상 요약.
    if (q.get('library') === '1') return json({ videos: videoLibrary(store(), a.u.id) });
    // D41: 렌더 중 진행(장면 n/전체, 단계, 시작 시각). 자기 문서만.
    if (id && q.get('progress') === '1') return json({ progress: getRenderProgress(a.u.id, id) });
    if (id && render && file) {
      const f = editorFile(store(), a.u.id, id, render, file as 'mp4' | 'srt' | 'manifest' | 'gif');
      return new Response(new Uint8Array(await readFile(f.path)), {
        headers: {
          'Content-Type': f.type,
          'Content-Disposition': `${q.get('inline') ? 'inline' : 'attachment'}; filename="${f.filename}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }
    return json({ ...editorState(store(), a.u.id, { id }), audio: videoStore().listAudio(a.u.id) });
  } catch (e) {
    return fail(e);
  }
}
/** POST actions: create, save, restore, rename, fact-check, render (requests stay under the 3MB request limit). */
export async function POST(req: NextRequest) {
  const a = auth(req, true);
  if ('res' in a) return a.res;
  try {
    return json(
      await editorAction(store(), a.u.id, await body(req, VIDEO_DOC_MAX_BYTES), { tts: lazyTts() })
    );
  } catch (e) {
    return fail(e);
  }
}
