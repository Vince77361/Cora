import { NextRequest } from 'next/server';
import { readFile } from 'node:fs/promises';
import { json, body } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { auth, fail } from '@/lib/cora/video/http';
import { videoStore } from '@/lib/cora/video/db';
import { editorAction, editorFile, editorState } from '@/lib/cora/video/editor-service';
import { ttsFromEnv } from '@/lib/cora/video/tts';
import { fontSamplePng } from '@/lib/cora/video/font-sample';
export const runtime = 'nodejs';
export const maxDuration = 300;
/** GET: templates, my documents and the open document; with render & file, the rendered file itself. */
export async function GET(req: NextRequest) {
  const a = auth(req, false); if ('res' in a) return a.res;
  const q = req.nextUrl.searchParams, id = q.get('id') ?? undefined, render = q.get('render'), file = q.get('file');
  try {
    const sample = q.get('fontSample');
    if (sample) return new Response(new Uint8Array(await fontSamplePng(sample)), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' } });
    if (id && render && file) {
      const f = editorFile(store(), a.u.id, id, render, file as 'mp4' | 'srt' | 'manifest' | 'gif');
      return new Response(new Uint8Array(await readFile(f.path)), { headers: { 'Content-Type': f.type, 'Content-Disposition': `${q.get('inline') ? 'inline' : 'attachment'}; filename="${f.filename}"`, 'Cache-Control': 'private, no-store' } });
    }
    return json({ ...editorState(store(), a.u.id, { id }), audio: videoStore().listAudio(a.u.id) });
  } catch (e) { return fail(e); }
}
/** POST actions: create, save, restore, rename, fact-check, render (requests stay under the 3MB request limit). */
export async function POST(req: NextRequest) {
  const a = auth(req, true); if ('res' in a) return a.res;
  try { return json(await editorAction(store(), a.u.id, await body(req), { tts: ttsFromEnv() })); } catch (e) { return fail(e); }
}
