import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { store } from '@/lib/db/store';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import {
  editorAction,
  editorFile,
  editorState,
  fontSamplePng,
  getRenderProgress,
  lazyTts,
  videoErrors,
  videoLibrary,
  videoStore,
  videoThumbnail,
} from '@/features/video/server';
/** 영상 문서 저장 요청 상한: 숏폼 장면마다 사진 2장(장당 400KB 안)까지 담는다. */
const VIDEO_DOC_MAX_BYTES = 12_000_000;
export const runtime = 'nodejs';
export const maxDuration = 300;
const query = z.object({
  id: z.string().optional(),
  render: z.string().optional(),
  file: z.string().optional(),
  inline: z.string().optional(),
  fontSample: z.string().optional(),
  thumb: z.string().optional(),
  library: z.string().optional(),
  progress: z.string().optional(),
});
/** GET: templates, my documents and the open document; with render & file, the rendered file itself. */
export const GET = defineRoute({
  auth: 'required',
  input: query,
  mapError: videoErrors(),
  handler: async ({ input: q, user }) => {
    if (q.fontSample)
      return new Response(new Uint8Array(await fontSamplePng(q.fontSample)), {
        headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' },
      });
    // 결과 3열 카드의 영상 그림.
    if (q.id && q.thumb === '1')
      return new Response(new Uint8Array(await videoThumbnail(store(), user.id, q.id)), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' },
      });
    // 결과 화면 한 목록용 영상 요약.
    if (q.library === '1') return { videos: videoLibrary(store(), user.id) };
    // D41: 렌더 중 진행(장면 n/전체, 단계, 시작 시각). 자기 문서만.
    if (q.id && q.progress === '1') return { progress: getRenderProgress(user.id, q.id) };
    if (q.id && q.render && q.file) {
      const f = editorFile(
        store(),
        user.id,
        q.id,
        q.render,
        q.file as 'mp4' | 'srt' | 'manifest' | 'gif'
      );
      return new Response(new Uint8Array(await readFile(f.path)), {
        headers: {
          'Content-Type': f.type,
          'Content-Disposition': `${q.inline ? 'inline' : 'attachment'}; filename="${f.filename}"`,
          'Cache-Control': 'private, no-store',
        },
      });
    }
    return {
      ...editorState(store(), user.id, { id: q.id }),
      audio: videoStore().listAudio(user.id),
    };
  },
});
/** POST actions: create, save, restore, rename, fact-check, render (requests stay under the 3MB request limit). */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  maxBytes: VIDEO_DOC_MAX_BYTES,
  mapError: videoErrors(),
  handler: async ({ input, user }) =>
    editorAction(store(), user.id, input as never, { tts: lazyTts() }),
});
