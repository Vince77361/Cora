// 자동 게시용 공개 이미지(유비 10/30): Instagram이 직접 가져가는 JPEG를 추측할 수 없는 주소로 48시간만 연다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import {
  PublicMedia,
  publicMediaUrl,
  PUBLIC_MEDIA_TTL,
} from '@/features/publishing/services/public-media';
import { renderCardJpegs } from '@/features/publishing/services/card-jpeg';
import { outline, ideasFor, sampleBrief, type Draft } from '@/features/card-editor/utils/model';

const NOW = Date.parse('2026-10-30T01:00:00Z');

test('공개 이미지: 저장한 바이트를 토큰으로 읽고, 만료되면 없다', () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('media@synthetic.test', 'synthetic-password');
  const m = s.module('public-media', db => new PublicMedia(db));
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const token = m.put(u.id, bytes, NOW);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(m.get(token, NOW + 1000), bytes);
  assert.equal(m.get(token, NOW + PUBLIC_MEDIA_TTL + 1), null, '48시간 뒤에는 없음');
  assert.equal(m.get('nope', NOW), null);
  assert.equal(m.sweep(NOW + PUBLIC_MEDIA_TTL + 1), 1);
  assert.throws(() => m.put(u.id, Buffer.from('not a jpeg'), NOW), /JPEG/);
});

test('공개 이미지 주소: 서버 주소 + 토큰 + .jpg, 주소가 HTTPS가 아니면 만들지 않는다', () => {
  assert.equal(
    publicMediaUrl('https://cora-demo.onrender.com', 'abc'),
    'https://cora-demo.onrender.com/api/cora/public-media/abc.jpg'
  );
  assert.throws(() => publicMediaUrl('http://127.0.0.1:3412', 'abc'), /HTTPS/);
  assert.throws(() => publicMediaUrl(undefined, 'abc'), /HTTPS/);
});

test('승인 버전 카드를 JPEG로: 장마다 JPEG 머리, 10장까지', async () => {
  const base = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  const draft: Draft = {
    workStatus: 'draft',
    ...base,
    clientId: '11111111-1111-4111-8111-111111111111',
    design: { ratio: '4:5', template: 'minimal', font: 'sans', textScale: 1 },
    caption: '캡션',
    slides: base.slides.slice(0, 3),
  };
  const project = {
    ...draft,
    id: '22222222-2222-4222-8222-222222222222',
    version: 1,
    createdAt: '2026-10-30T00:00:00Z',
    updatedAt: '2026-10-30T00:00:00Z',
  };
  const out = await renderCardJpegs(project);
  assert.equal(out.length, 3);
  for (const b of out) {
    assert.equal(b[0], 0xff);
    assert.equal(b[1], 0xd8);
  }
});

test('첫 출시 범위: 공개 이미지 주소는 읽기만, 다른 형태는 막는다', async () => {
  const { releaseDenial } = await import('@/lib/http/release');
  const t = 'a'.repeat(43);
  assert.equal(releaseDenial(`/api/cora/public-media/${t}.jpg`, 'GET', undefined, 'focused'), null);
  assert.ok(releaseDenial(`/api/cora/public-media/${t}.jpg`, 'POST', undefined, 'focused'));
  assert.ok(releaseDenial(`/api/cora/public-media/${t}.png`, 'GET', undefined, 'focused'));
});
