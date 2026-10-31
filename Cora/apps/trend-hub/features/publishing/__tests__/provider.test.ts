// 자동 게시 전송(유비 10/30): 실제 게시로 기록된 대기열만 Instagram으로, 나머지는 모의. 실제 전송은 가짜 transport로만 시험한다.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { igOf } from '@/features/publishing/services/instagram-connect';
import { seal } from '@/features/publishing/services/instagram-connect';
import { InstagramAdapter } from '@/features/publishing/services/instagram';
import { PublicMedia } from '@/features/publishing/services/public-media';
import { schedulerHandlers } from '@/features/publishing/services/scheduler-handlers';
import { autopostAfterApproval, autopostOf } from '../services/after-approval';
import {
  instagramQueueProvider,
  autopostProviderFor,
} from '@/features/publishing/services/provider';

const NOW = Date.parse('2026-10-30T01:00:00Z'),
  KEY = 'k'.repeat(40);
// 예약 검사 일부(store 캘린더)는 실제 시계로 '미래'를 본다. 날짜가 지나도 시험이 같게 돌도록 이 파일의 시계를 NOW에 고정한다.
mock.timers.enable({ apis: ['Date'], now: NOW });
const ENV = {
  CORA_LIVE_PUBLISH: '1',
  CORA_ORIGIN: 'https://cora-demo.onrender.com',
  CORA_SECRET_KEY: KEY,
};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
// 토큰 복호화에 쓰는 Instagram 앱 설정(가짜 값). 실제 Instagram은 부르지 않는다.
Object.assign(process.env, {
  CORA_IG_APP_ID: '123',
  CORA_IG_APP_SECRET: 'synthetic-secret',
  CORA_IG_REDIRECT_URI: 'https://cora-demo.onrender.com/api/cora/connect/instagram/callback',
  CORA_SECRET_KEY: KEY,
});

/** 가짜 Instagram: 컨테이너 만들기 → FINISHED → 게시 → 게시물 주소. 보낸 요청을 기록한다. */
function fakeInstagram() {
  const calls: { method: string; url: string; body: string }[] = [];
  const transport = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET',
      body = init.body ? String(init.body) : '';
    calls.push({ method, url, body });
    const u = new URL(url),
      json = (v: unknown, status = 200) =>
        new Response(JSON.stringify(v), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
    if (method === 'POST' && u.pathname.endsWith('/1784/media')) return json({ id: '111' });
    if (method === 'GET' && u.pathname.endsWith('/111')) return json({ status_code: 'FINISHED' });
    if (method === 'POST' && u.pathname.endsWith('/1784/media_publish')) return json({ id: '999' });
    if (method === 'GET' && u.pathname.endsWith('/999'))
      return json({ permalink: 'https://www.instagram.com/p/AbC123/' });
    return json({ error: 'unexpected' }, 400);
  }) as typeof fetch;
  return { calls, transport };
}

function setup(allowLive = true) {
  const s = new CoraStore(':memory:'),
    a = s.signup('owner@synthetic.test', 'synthetic-password'),
    b = s.signup('reviewer@synthetic.test', 'synthetic-password');
  const c = s.clients.save(a.id, {
    name: '하루카페',
    audience: '',
    goal: '',
    voice: '',
    visualRules: '',
    pillars: '',
    avoid: '',
    accent: '#205b4a',
  });
  const m = s.team.invite(a.id, b.email, 'reviewer', undefined, [c.id]);
  s.team.respond(b.id, m.id, true, m.version);
  const p = s.save(a.id, { ...outline(sampleBrief, ideasFor(sampleBrief)[0]), clientId: c.id })!,
    r = s.requestReview(a.id, p.id, 1, b.email)!;
  s.decideReview(b.id, r.id, 'approved', 'OK');
  igOf(s);
  s.module('raw-db', d => d)
    .prepare(
      'INSERT INTO ig_accounts(user_id,ig_user_id,username,token,expires_at,connected,refreshed,scopes) VALUES(?,?,?,?,?,?,?,?)'
    )
    .run(
      a.id,
      '1784',
      'haru.cafe',
      seal('tok', KEY),
      Date.now() + 30 * 86400_000,
      NOW,
      NOW,
      'instagram_business_basic,instagram_business_content_publish'
    );
  autopostOf(s).save(
    a.id,
    c.id,
    { enabled: true, igUserId: '1784', time: '19:00', allowLive },
    NOW
  );
  const plan = autopostAfterApproval(s, a.id, r.id, NOW, ENV);
  if (!plan.scheduled || !plan.queueId) throw new Error('예약 실패');
  return { s, a, queueId: plan.queueId, live: plan.live };
}
const claim = (userId: string, refId: string) => ({
  id: 'job',
  userId,
  kind: 'publication_tick' as const,
  refId,
  token: 't',
  aiAllowed: false,
  payload: {},
  attempts: 0,
});

test('전송: 카드 JPEG를 공개 주소로 올리고 컨테이너를 만든 뒤, FINISHED면 게시하고 게시물 주소를 받는다', async () => {
  const f = setup(),
    ig = fakeInstagram(),
    media = f.s.module('public-media', db => new PublicMedia(db));
  const provider = instagramQueueProvider({
    userId: f.a.id,
    igUserId: '1784',
    origin: ENV.CORA_ORIGIN,
    media,
    adapter: new InstagramAdapter('tok', ig.transport),
    render: async () => [JPEG, JPEG],
    caption: p => p.caption,
  });
  const sent = await provider.submit({ caption: '가을 신메뉴 #카페' } as never);
  assert.deepEqual(sent, { state: 'submitted', submissionId: '1784_111' });
  const first = new URLSearchParams(ig.calls[0].body);
  assert.match(
    first.get('image_url')!,
    /^https:\/\/cora-demo\.onrender\.com\/api\/cora\/public-media\/[A-Za-z0-9_-]{43}\.jpg$/
  );
  assert.equal(
    ig.calls.filter(c => c.url.endsWith('/1784/media')).length,
    3,
    '카드 2장 + 캐러셀 1'
  );
  const token = /public-media\/([A-Za-z0-9_-]{43})\.jpg/.exec(first.get('image_url')!)![1];
  assert.deepEqual(media.get(token), JPEG);
  assert.deepEqual(await provider.status('1784_111'), {
    state: 'published',
    submissionId: '1784_111',
    publicUrl: 'https://www.instagram.com/p/AbC123/',
  });
});

test('전송 직전 다시 확인: 실제 게시 조건이 바뀌었으면 보내지 않고 실패로 둔다', async () => {
  const f = setup(),
    ig = fakeInstagram(),
    media = f.s.module('public-media', db => new PublicMedia(db));
  const provider = instagramQueueProvider({
    userId: f.a.id,
    igUserId: '1784',
    origin: ENV.CORA_ORIGIN,
    media,
    adapter: new InstagramAdapter('tok', ig.transport),
    render: async () => [JPEG],
    caption: p => p.caption,
    recheck: () => ({
      live: false,
      reasons: ['서버에서 실제 게시가 꺼져 있어요(CORA_LIVE_PUBLISH).'],
    }),
  });
  const r = await provider.submit({ caption: 'x' } as never);
  assert.equal(r.state, 'failed');
  assert.match(r.reason!, /서버/);
  assert.equal(ig.calls.length, 0);
});

test('게시 틱: 실제 게시로 기록된 대기열은 Instagram으로 끝까지, focused 모드에서도 자동 게시가 켜져 있을 때만', async () => {
  const f = setup(),
    ig = fakeInstagram();
  assert.equal(f.live, true);
  const off = schedulerHandlers(f.s, { mode: 'focused' });
  const skipped = await off.publication_tick(claim(f.a.id, f.queueId), NOW);
  assert.equal(
    typeof skipped === 'string' ? skipped : skipped.outcome,
    'skipped',
    '자동 게시 꺼짐'
  );
  const providerFor = autopostProviderFor(f.s, {
    env: ENV,
    transport: ig.transport,
    render: async () => [JPEG],
  });
  const on = schedulerHandlers(f.s, { mode: 'focused', autopost: true, providerFor });
  await on.publication_tick(claim(f.a.id, f.queueId), NOW);
  assert.equal(f.s.publicationQueue.get(f.a.id, f.queueId)!.state, 'submitted');
  await on.publication_tick(claim(f.a.id, f.queueId), NOW + 20_000);
  const done = f.s.publicationQueue.get(f.a.id, f.queueId)!;
  assert.equal(done.state, 'published');
  assert.equal(done.public_url, 'https://www.instagram.com/p/AbC123/');
});

test('게시 틱: 시험 모드 대기열은 Instagram을 부르지 않는다', async () => {
  const f = setup(false),
    ig = fakeInstagram();
  assert.equal(f.live, false);
  const on = schedulerHandlers(f.s, {
    mode: 'focused',
    autopost: true,
    providerFor: autopostProviderFor(f.s, {
      env: ENV,
      transport: ig.transport,
      render: async () => [JPEG],
    }),
  });
  await on.publication_tick(claim(f.a.id, f.queueId), NOW);
  await on.publication_tick(claim(f.a.id, f.queueId), NOW + 20_000);
  assert.equal(f.s.publicationQueue.get(f.a.id, f.queueId)!.state, 'published');
  assert.equal(ig.calls.length, 0);
});

test('전송할 때 만료된 공개 이미지는 지운다', async () => {
  const f = setup(),
    ig = fakeInstagram(),
    media = f.s.module('public-media', db => new PublicMedia(db));
  const old = media.put(f.a.id, JPEG, Date.now() - 49 * 3600_000);
  const provider = instagramQueueProvider({
    userId: f.a.id,
    igUserId: '1784',
    origin: ENV.CORA_ORIGIN,
    media,
    adapter: new InstagramAdapter('tok', ig.transport),
    render: async () => [JPEG],
    caption: p => p.caption,
  });
  await provider.submit({ caption: 'x' } as never);
  assert.equal(
    (
      f.s
        .module('raw-db', d => d)
        .prepare('SELECT count(*) n FROM public_media WHERE token=?')
        .get(old) as { n: number }
    ).n,
    0
  );
});
