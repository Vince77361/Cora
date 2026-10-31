// 크리에이터 연결 링크(유비 10/30): Cora 가입 없이 링크로 Instagram 읽기 권한을 연결하고, 같은 링크에서 끊는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { unseal } from '@/features/publishing/services/instagram-connect';
import { trackingOf } from '@/features/tracking/services/store';
import { trackingAction, trackingState, INVITE_TTL } from '@/features/tracking/services/api';
import {
  inviteView,
  creatorStart,
  creatorFinish,
  creatorDisconnect,
  isCreatorState,
} from '@/features/tracking/services/invite';

const NOW = Date.parse('2026-10-30T03:00:00Z'),
  KEY = 'k'.repeat(40);
const ENV = {
  CORA_IG_APP_ID: '123',
  CORA_IG_APP_SECRET: 'synthetic-secret',
  CORA_IG_REDIRECT_URI: 'https://cora-demo.onrender.com/api/cora/connect/instagram/callback',
  CORA_SECRET_KEY: KEY,
  CORA_ORIGIN: 'https://cora-demo.onrender.com',
};

function setup() {
  const s = new CoraStore(':memory:'),
    a = s.signup('brand@synthetic.test', 'synthetic-password');
  const c = s.clients.save(a.id, {
    name: '하루시계',
    audience: '',
    goal: '',
    voice: '',
    visualRules: '',
    pillars: '',
    avoid: '',
    accent: '#205b4a',
  });
  const g = trackingAction(
    s,
    a.id,
    c.id,
    { action: 'create-group', name: '10월 시계 협찬' },
    NOW,
    ENV
  ).groups[0];
  const st = trackingAction(s, a.id, c.id, { action: 'create-invite', groupId: g.id }, NOW, ENV);
  const token = st.groups[0].invites[0].path.split('/').pop()!;
  return { s, a, c, g, token };
}
const exchange = async () => ({
  token: 'creator-long-token',
  expiresIn: 60 * 86400,
  igId: '555',
  username: 'Watch.Kim',
});

test('링크 화면: 브랜드·묶음 이름과 읽는 범위만 보여 주고, 만료·없는 링크는 안내', () => {
  const f = setup();
  const v = inviteView(f.s, f.token, NOW);
  assert.deepEqual(
    [v.valid, v.brand, v.group, v.connected],
    [true, '하루시계', '10월 시계 협찬', null]
  );
  assert.equal(inviteView(f.s, f.token, NOW + INVITE_TTL + 1).valid, false);
  assert.equal(inviteView(f.s, 'x'.repeat(32), NOW).valid, false);
});

test('연결 시작: 읽기 권한만, 내 콜백 주소, 일회용 state', () => {
  const f = setup();
  const u = new URL(creatorStart(f.s, f.token, NOW, ENV));
  assert.equal(u.origin + u.pathname, 'https://www.instagram.com/oauth/authorize');
  assert.equal(
    u.searchParams.get('scope'),
    'instagram_business_basic,instagram_business_manage_insights'
  );
  assert.equal(u.searchParams.get('redirect_uri'), ENV.CORA_IG_REDIRECT_URI);
  const state = u.searchParams.get('state')!;
  assert.ok(isCreatorState(f.s, state));
  assert.equal(isCreatorState(f.s, 'someone-else'), false);
  assert.throws(() => creatorStart(f.s, f.token, NOW + INVITE_TTL + 1, ENV), /만료/);
});

test('콜백: 토큰을 암호화해 그 묶음에만 저장, 같은 state는 한 번만, 거절·끊기', async () => {
  const f = setup();
  const state = new URL(creatorStart(f.s, f.token, NOW, ENV)).searchParams.get('state')!;
  assert.equal(
    await creatorFinish(f.s, { code: 'c', state, denied: false }, NOW, ENV, exchange),
    `/creator/connect/${f.token}?result=connected`
  );
  const conn = trackingOf(f.s).connections(f.a.id, f.g.id);
  assert.equal(conn.length, 1);
  assert.equal(conn[0].username, 'watch.kim');
  assert.equal(unseal(conn[0].token, KEY), 'creator-long-token');
  assert.equal(inviteView(f.s, f.token, NOW).connected, 'watch.kim');
  assert.deepEqual(
    trackingState(f.s, f.a.id, f.c.id, ENV, NOW).groups[0].connections.map(c => [
      c.username,
      c.insights,
    ]),
    [['watch.kim', true]]
  );
  assert.equal(
    await creatorFinish(f.s, { code: 'c', state, denied: false }, NOW, ENV, exchange),
    '/?creator=expired',
    'state 재사용'
  );
  const s2 = new URL(creatorStart(f.s, f.token, NOW, ENV)).searchParams.get('state')!;
  assert.equal(
    await creatorFinish(f.s, { code: null, state: s2, denied: true }, NOW, ENV, exchange),
    `/creator/connect/${f.token}?result=denied`
  );
  assert.equal(creatorDisconnect(f.s, f.token), true);
  assert.equal(trackingOf(f.s).connections(f.a.id, f.g.id).length, 0);
});
