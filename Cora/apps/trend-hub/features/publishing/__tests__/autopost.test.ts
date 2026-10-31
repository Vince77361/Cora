// 자동 게시(유비 10/30): 승인한 콘텐츠만 예약 시각에 올린다. 실제 게시는 네 조건이 모두 맞을 때만, 아니면 시험 모드.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import {
  validateSettings,
  liveGate,
  postTimeFor,
  DEFAULT_TIME,
} from '@/features/publishing/utils/rules';
import { AutopostStore } from '@/features/publishing/services/store';

const NOW = Date.parse('2026-10-30T01:00:00Z'); // 서울 10:00
// 예약 검사 일부(store 캘린더)는 실제 시계로 '미래'를 본다. 날짜가 지나도 시험이 같게 돌도록 이 파일의 시계를 NOW에 고정한다.
mock.timers.enable({ apis: ['Date'], now: NOW });
const PUBLISH = 'instagram_business_content_publish';
const ENV = { CORA_LIVE_PUBLISH: '1', CORA_ORIGIN: 'https://cora-demo.onrender.com' };

test('설정 검사: 켜기·계정·시각(HH:MM)·실제 게시 허용', () => {
  assert.deepEqual(
    validateSettings({ enabled: true, igUserId: '1784', time: '19:30', allowLive: false }),
    { enabled: true, igUserId: '1784', time: '19:30', allowLive: false }
  );
  assert.equal(validateSettings({ enabled: false }).time, DEFAULT_TIME);
  assert.throws(() => validateSettings({ enabled: true, igUserId: 'abc', time: '19:30' }), /계정/);
  assert.throws(() => validateSettings({ enabled: true, igUserId: '1784', time: '25:00' }), /시각/);
  assert.throws(
    () => validateSettings({ enabled: true, time: '19:00' }),
    /계정/,
    '켜려면 계정이 필요'
  );
});

test('실제 게시 조건: 서버 허용·게시 권한·고객사 허용·HTTPS 주소가 모두 맞아야 한다', () => {
  assert.deepEqual(liveGate({ env: ENV, scopes: [PUBLISH], allowLive: true }), {
    live: true,
    reasons: [],
  });
  assert.match(
    liveGate({
      env: { ...ENV, CORA_LIVE_PUBLISH: '' },
      scopes: [PUBLISH],
      allowLive: true,
    }).reasons.join(),
    /서버/
  );
  assert.match(
    liveGate({ env: ENV, scopes: ['instagram_business_basic'], allowLive: true }).reasons.join(),
    /게시 권한/
  );
  assert.match(liveGate({ env: ENV, scopes: [PUBLISH], allowLive: false }).reasons.join(), /허용/);
  assert.match(
    liveGate({
      env: { ...ENV, CORA_ORIGIN: 'http://127.0.0.1:3412' },
      scopes: [PUBLISH],
      allowLive: true,
    }).reasons.join(),
    /HTTPS/
  );
  assert.equal(liveGate({ env: {}, scopes: [], allowLive: false }).reasons.length, 4);
});

test('게시 시각: 주간 계획 마감일이 있으면 그날, 없으면 다음 날, 이미 지났으면 다음으로 가능한 날(서울 시각)', () => {
  assert.equal(postTimeFor('2026-11-02', '19:00', NOW), '2026-11-02T19:00');
  assert.equal(postTimeFor(null, '19:00', NOW), '2026-10-31T19:00');
  assert.equal(
    postTimeFor('2026-10-30', '19:00', NOW),
    '2026-10-30T19:00',
    '오늘 저녁은 아직 미래'
  );
  assert.equal(postTimeFor('2026-10-30', '09:00', NOW), '2026-10-31T09:00', '오늘 아침은 지남');
  assert.equal(
    postTimeFor('2026-10-01', '19:00', NOW),
    '2026-10-30T19:00',
    '오래전 마감일은 오늘부터'
  );
  assert.equal(
    postTimeFor('2026-10-30', '10:05', NOW),
    '2026-10-31T10:05',
    '10분 안쪽은 너무 촉박해 다음 날'
  );
});

test('설정 저장소: 고객사별 한 줄, 다른 사용자와 섞이지 않는다', () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('auto@synthetic.test', 'synthetic-password'),
    o = s.signup('other@synthetic.test', 'synthetic-password');
  const c = s.clients.save(u.id, {
    name: '하루카페',
    audience: '',
    goal: '',
    voice: '',
    visualRules: '',
    pillars: '',
    avoid: '',
    accent: '#205b4a',
  });
  const a = s.module('autopost', db => new AutopostStore(db));
  assert.equal(a.settings(u.id, c.id).enabled, false);
  a.save(u.id, c.id, { enabled: true, igUserId: '1784', time: '19:00', allowLive: true }, NOW);
  assert.deepEqual(a.settings(u.id, c.id), {
    enabled: true,
    igUserId: '1784',
    time: '19:00',
    allowLive: true,
  });
  assert.equal(a.settings(o.id, c.id).enabled, false);
  a.target({ queueId: 'q1', userId: u.id, clientId: c.id, igUserId: '1784', live: false }, NOW);
  assert.deepEqual(a.targetOf(u.id, 'q1'), {
    queueId: 'q1',
    clientId: c.id,
    igUserId: '1784',
    live: false,
  });
  assert.equal(a.targetOf(o.id, 'q1'), null);
});

import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { igOf } from '@/features/publishing/services/instagram-connect';
import { seal } from '@/features/publishing/services/instagram-connect';
import { preparationModules } from '@/features/planning/services/preparation-service';
import { autopostAfterApproval } from '@/features/publishing/services/after-approval';

const KEY = 'k'.repeat(40);
/** 승인된 검토 하나와 연결된 Instagram 계정(게시 권한 있음/없음)을 만든다. */
function approved(scopes = 'instagram_business_basic,instagram_business_content_publish') {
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
  const db = s.module('raw-db', d => d);
  db.prepare(
    'INSERT INTO ig_accounts(user_id,ig_user_id,username,token,expires_at,connected,refreshed,scopes) VALUES(?,?,?,?,?,?,?,?)'
  ).run(a.id, '1784', 'haru.cafe', seal('tok', KEY), NOW + 30 * 86400_000, NOW, NOW, scopes);
  const auto = s.module('autopost', d => new AutopostStore(d));
  return { s, a, b, c, p, r, auto, db };
}
const env = { ...ENV, CORA_SECRET_KEY: KEY };

test('승인하면 자동 예약: 꺼져 있으면 아무것도 안 하고, 켜져 있으면 다음 날 19시 예약(시험 모드 기본)', () => {
  const f = approved();
  assert.deepEqual(autopostAfterApproval(f.s, f.a.id, f.r.id, NOW, env), {
    scheduled: false,
    reason: 'off',
  });
  f.auto.save(
    f.a.id,
    f.c.id,
    { enabled: true, igUserId: '1784', time: '19:00', allowLive: false },
    NOW
  );
  const r = autopostAfterApproval(f.s, f.a.id, f.r.id, NOW, env);
  assert.equal(r.scheduled, true);
  if (!r.scheduled) return;
  assert.equal(r.local, '2026-10-31T19:00');
  assert.equal(r.live, false);
  assert.match(r.reasons.join(), /허용/);
  const t = f.auto.targetOf(f.a.id, r.queueId!);
  assert.deepEqual(t, { queueId: r.queueId, clientId: f.c.id, igUserId: '1784', live: false });
  assert.deepEqual(
    autopostAfterApproval(f.s, f.a.id, f.r.id, NOW + 60_000, env),
    { scheduled: false, reason: 'already' },
    '같은 승인은 한 번만'
  );
});

test('승인하면 자동 예약: 주간 계획 마감일을 따르고, 네 조건이 맞으면 실제 게시로 기록', () => {
  const f = approved();
  f.auto.save(
    f.a.id,
    f.c.id,
    { enabled: true, igUserId: '1784', time: '18:30', allowLive: true },
    NOW
  );
  const { w } = preparationModules(f.s);
  f.db
    .prepare(
      'INSERT INTO weekly_plans(id,user_id,client_id,week_start,body,version,created,updated) VALUES(?,?,?,?,?,?,?,?)'
    )
    .run(
      'wp1',
      f.a.id,
      f.c.id,
      '2026-10-26',
      JSON.stringify({
        id: 'wp1',
        clientId: f.c.id,
        weekStart: '2026-10-26',
        goal: '',
        pool: [],
        selected: [
          {
            candidateId: 'x',
            reason: '',
            assigneeId: f.a.id,
            deadline: '2026-11-01',
            projectId: f.p.id,
          },
        ],
        version: 1,
        createdAt: '',
        updatedAt: '',
      }),
      1,
      '',
      ''
    );
  void w;
  const r = autopostAfterApproval(f.s, f.a.id, f.r.id, NOW, env);
  assert.equal(r.scheduled, true);
  if (!r.scheduled) return;
  assert.equal(r.local, '2026-11-01T18:30');
  assert.equal(r.live, true);
  assert.deepEqual(r.reasons, []);
});

test('승인하면 자동 예약: 게시 권한 없는 계정·끊긴 계정', () => {
  const f = approved('instagram_business_basic');
  f.auto.save(
    f.a.id,
    f.c.id,
    { enabled: true, igUserId: '1784', time: '19:00', allowLive: true },
    NOW
  );
  const r = autopostAfterApproval(f.s, f.a.id, f.r.id, NOW, env);
  assert.equal(r.scheduled, true);
  if (r.scheduled) {
    assert.equal(r.live, false);
    assert.match(r.reasons.join(), /게시 권한/);
  }
  const g = approved();
  g.auto.save(
    g.a.id,
    g.c.id,
    { enabled: true, igUserId: '9999', time: '19:00', allowLive: false },
    NOW
  );
  assert.throws(() => autopostAfterApproval(g.s, g.a.id, g.r.id, NOW, env), /연결/);
});

import { autopostState, autopostAction } from '@/features/publishing/services/api';

test('화면 상태와 동작: 설정 저장(내 계정만), 예약 목록·시험/실제 표시, 대기 중 예약 취소, 소유자만', () => {
  const f = approved();
  assert.throws(
    () =>
      autopostAction(
        f.s,
        f.a.id,
        f.c.id,
        { action: 'save-settings', settings: { enabled: true, igUserId: '5555', time: '19:00' } },
        NOW
      ),
    /계정/
  );
  autopostAction(
    f.s,
    f.a.id,
    f.c.id,
    {
      action: 'save-settings',
      settings: { enabled: true, igUserId: '1784', time: '19:00', allowLive: false },
    },
    NOW
  );
  const sched = autopostAfterApproval(f.s, f.a.id, f.r.id, NOW, env);
  assert.equal(sched.scheduled, true);
  const st = autopostState(f.s, f.a.id, f.c.id, env);
  assert.equal(st.owner, true);
  assert.equal(st.settings.enabled, true);
  assert.deepEqual(
    st.accounts.map(a => [a.username, a.canPublish]),
    [['haru.cafe', true]]
  );
  assert.equal(st.plans.length, 1);
  const plan = st.plans[0];
  assert.equal(plan.state, 'queued');
  assert.equal(plan.live, false);
  assert.equal(plan.scheduledLocal, '2026-10-31 19:00');
  assert.equal(plan.accountLabel, '@haru.cafe');
  assert.match(st.gate.reasons.join(), /허용/);
  assert.equal(typeof st.running, 'boolean');
  autopostAction(f.s, f.a.id, f.c.id, { action: 'cancel', queueId: plan.queueId }, NOW);
  assert.equal(autopostState(f.s, f.a.id, f.c.id, env).plans[0].state, 'cancelled');
  assert.throws(
    () =>
      autopostAction(
        f.s,
        f.b.id,
        f.c.id,
        { action: 'save-settings', settings: { enabled: false } },
        NOW
      ),
    /소유자|NOT_FOUND|브랜드/
  );
});
