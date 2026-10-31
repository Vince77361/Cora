import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InstagramAdapter, validateInstagramInput } from '@/features/publishing/services/instagram';

test('Instagram Reels: one public MP4/MOV, no images, REELS container; processing stays submitted until FINISHED', async () => {
  const base = { igUserId: '1784', caption: '릴스 캡션', imageUrls: [] as string[] };
  assert.ok(validateInstagramInput({ ...base, videoUrl: 'https://media.example.test/a.mp4' }));
  assert.throws(
    () => validateInstagramInput({ ...base, videoUrl: 'https://media.example.test/a.gif' }),
    /MP4 또는 MOV/
  );
  assert.throws(
    () => validateInstagramInput({ ...base, videoUrl: 'http://media.example.test/a.mp4' }),
    /공개 HTTPS/
  );
  assert.throws(
    () =>
      validateInstagramInput({
        ...base,
        imageUrls: ['https://x.test/a.jpg'],
        videoUrl: 'https://media.example.test/a.mp4',
      }),
    /영상 하나만/
  );
  const calls: { url: string; body: string }[] = [];
  let status = 'IN_PROGRESS';
  const t = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body ?? '') });
    const u = new URL(url);
    if (u.pathname.endsWith('/media'))
      return new Response(JSON.stringify({ id: '555' }), { status: 200 });
    if (u.pathname.endsWith('/555'))
      return new Response(JSON.stringify({ status_code: status }), { status: 200 });
    if (u.pathname.endsWith('/media_publish'))
      return new Response(JSON.stringify({ id: '777' }), { status: 200 });
    if (u.pathname.endsWith('/777'))
      return new Response(JSON.stringify({ permalink: 'https://www.instagram.com/reel/abc/' }), {
        status: 200,
      });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const a = new InstagramAdapter('T', t);
  const sub = await a.submit({ ...base, videoUrl: 'https://media.example.test/a.mp4' });
  assert.deepEqual(sub, { state: 'submitted', submissionId: '1784_555' });
  const form = new URLSearchParams(calls[0].body);
  assert.equal(form.get('media_type'), 'REELS');
  assert.equal(form.get('video_url'), 'https://media.example.test/a.mp4');
  assert.equal((await a.status('1784_555')).state, 'submitted', 'video still processing');
  status = 'FINISHED';
  const done = await a.status('1784_555');
  assert.equal(done.state, 'published');
  assert.equal(done.publicUrl, 'https://www.instagram.com/reel/abc/');
});
