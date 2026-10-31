// 사진 계획 화면 조각과 실제 API 경로(계획 → 묶음 요청 → 동의 1번으로 모두 실행 → 카드별 글자 검사 → 적용)를 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { CoraStore } from '@/lib/cora/store';
import {
  prepareBatch,
  preparationAction,
  preparationState,
  preparationModules,
} from '@/lib/cora/preparation-service';
import { defaults } from '@/lib/cora/preparation-model';
import { GET, POST } from '@/app/api/cora/preparation-images/route';
import { PreparationPhotos } from '../index';
import type { ImageJob } from '../index';

const origin = 'http://localhost:3257';
// 경로 시험은 외부 호출 없이: 계획은 합성 계획기, 사진은 합성 생성, OCR 은 없는 실행 파일(unchecked).
const env = {
  CORA_GATEWAY: 'offline',
  CORA_OCR_BIN: '/nonexistent/cora-ocr',
  CORA_IMAGE_ENABLED: undefined,
  FAL_KEY: undefined,
  CORA_IMAGE_TEST_ONLY: undefined,
  NODE_ENV: 'development',
};

async function fixture() {
  const prior = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const s = new CoraStore(':memory:');
  (globalThis as { coraStore?: CoraStore }).coraStore = s;
  const owner = s.signup('photos-owner@ui.test', 'synthetic-password'),
    other = s.signup('photos-other@ui.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '사진 화면 고객사',
    audience: '합성 독자',
    goal: '합성 확인',
    visualRules: '여백 많은 구성',
    accent: '#205b4a',
  });
  preparationModules(s);
  preparationAction(s, owner.id, {
    action: 'settings',
    clientId: client.id,
    version: 0,
    settings: {
      ...defaults,
      count: 1,
      slideCount: 4,
      material: '사진 화면 시험용 합성 사실 자료입니다.',
    },
  });
  const slides = Array.from({ length: 4 }, (_, i) => ({
    headline: '합성 카드 ' + (i + 1),
    body: '합성 본문',
  }));
  await prepareBatch(s, owner.id, client.id, 'ui', {
    generate: async () => ({
      text: JSON.stringify({
        candidates: [
          {
            title: '사진 화면 후보',
            reason: '합성',
            sourceIds: ['brief'],
            slides,
            caption: '합성 캡션',
          },
        ],
      }),
      provider: 'synthetic',
      model: 'local',
      cost: null,
    }),
  });
  const item = preparationState(s, owner.id, client.id).items[0];
  const token = s.createSession(owner.id),
    otherToken = s.createSession(other.id);
  const get = (actorId = owner.id, t = token) =>
    GET(
      new NextRequest(
        origin +
          '/api/cora/preparation-images?' +
          new URLSearchParams({ actorId, clientId: client.id }),
        { headers: { cookie: 'cora_session=' + t } }
      )
    );
  const post = (body: Record<string, unknown>, t = token) =>
    POST(
      new NextRequest(origin + '/api/cora/preparation-images', {
        method: 'POST',
        headers: {
          host: 'localhost:3257',
          origin,
          'content-type': 'application/json',
          cookie: 'cora_session=' + t,
        },
        body: JSON.stringify({ actorId: owner.id, clientId: client.id, ...body }),
      })
    );
  const close = () => {
    s.close();
    delete (globalThis as { coraStore?: CoraStore }).coraStore;
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  return { s, owner, other, client, item, token, otherToken, get, post, close };
}

test('사진 계획 화면은 계획 버튼과 비용 동의를 보여 주고 이모지를 쓰지 않는다', async () => {
  const f = await fixture();
  try {
    const html = renderToStaticMarkup(
      createElement(PreparationPhotos, {
        actorId: f.owner.id,
        clientId: f.client.id,
        owner: true,
        project: f.item.project!,
        itemId: f.item.id,
        dirty: false,
        onApplied: () => {},
      })
    );
    for (const label of ['카드 사진 계획', '사진 계획 만들기', '이 카드 사진 1장 요청'])
      assert.ok(html.includes(label), label);
    assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);
    const viewer = renderToStaticMarkup(
      createElement(PreparationPhotos, {
        actorId: f.owner.id,
        clientId: f.client.id,
        owner: false,
        project: f.item.project!,
        itemId: f.item.id,
        dirty: false,
        onApplied: () => {},
      })
    );
    assert.match(viewer, /소유자만/);
  } finally {
    f.close();
  }
});

test('경로: 계획 → 묶음 요청 → 동의 1번으로 모두 실행 → 카드별 글자 검사 → 확인 후 적용(합성 모드)', async () => {
  const f = await fixture();
  try {
    const base = { itemId: f.item.id, version: f.item.project!.version };
    const planned = await f.post({ ...base, action: 'plan' });
    assert.equal(planned.status, 200);
    const { plan } = await planned.json();
    assert.equal(plan.slots.length, 3);
    const queued = await f.post({ ...base, action: 'batch', plan });
    assert.equal(queued.status, 200);
    const { jobs } = (await queued.json()) as { jobs: ImageJob[] };
    assert.equal(jobs.length, 3);
    assert.equal(
      (await f.post({ action: 'run-all', batchId: jobs[0].batchId })).status,
      400,
      '동의 없이는 실행하지 않는다'
    );
    // 요청 하나는 1장만 만든다: 첫 요청 뒤 2장이 남고, 남은 장이 없을 때까지 다시 부른다.
    const first = (await (
      await f.post({ action: 'run-all', batchId: jobs[0].batchId, confirm: true })
    ).json()) as { remaining: number; stopped: boolean };
    assert.deepEqual([first.remaining, first.stopped], [2, false]);
    for (let i = 0; i < 5; i++) {
      const v = (await (
        await f.post({ action: 'run-all', batchId: jobs[0].batchId, confirm: true })
      ).json()) as { remaining: number };
      if (v.remaining === 0) break;
    }
    const state = (await (await f.get()).json()) as {
      jobs: ImageJob[];
      capabilities: { simulation: boolean };
    };
    assert.equal(state.capabilities.simulation, true);
    assert.equal(state.jobs.filter(j => j.state === 'ready').length, 3);
    assert.ok(
      state.jobs.every(
        j => j.textCheck?.status === 'unchecked' && j.image?.startsWith('data:image/jpeg')
      )
    );
    assert.equal(
      (await f.post({ action: 'apply', id: jobs[0].id })).status,
      400,
      '글자 없음 확인 없이는 적용하지 않는다'
    );
    const applied = await f.post({ action: 'apply', id: jobs[0].id, confirmNoText: true });
    assert.equal(applied.status, 200);
    assert.equal((await applied.json()).project.version, base.version + 1);
    assert.ok(f.s.get(f.owner.id, f.item.projectId!)!.slides[0].image);
  } finally {
    f.close();
  }
});

test('경로: 로그인·사용자 확인·다른 사용자 접근을 막는다', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.get(f.owner.id, 'absent')).status, 401);
    assert.equal((await f.get(f.other.id)).status, 409, '화면의 로그인 사용자와 다르면 거절');
    assert.equal(
      (await f.get(f.other.id, f.otherToken)).status,
      404,
      '남의 고객사 사진 작업은 보이지 않는다'
    );
    assert.equal(
      (
        await f.post(
          { action: 'plan', itemId: f.item.id, version: 1, actorId: f.other.id },
          f.otherToken
        )
      ).status,
      404
    );
    const cross = await POST(
      new NextRequest(origin + '/api/cora/preparation-images', {
        method: 'POST',
        headers: {
          host: 'localhost:3257',
          origin: 'https://evil.test',
          'content-type': 'application/json',
          cookie: 'cora_session=' + f.token,
        },
        body: JSON.stringify({ action: 'plan', actorId: f.owner.id, clientId: f.client.id }),
      })
    );
    assert.equal(cross.status, 403);
  } finally {
    f.close();
  }
});
