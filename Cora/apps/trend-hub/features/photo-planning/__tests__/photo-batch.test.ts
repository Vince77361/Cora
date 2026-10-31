// 사진 계획 → 묶음 예약 → 생성 → 글자 검사 → 카드 적용을 교수님 store·호출 예약 규칙으로 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { CoraStore } from '@/lib/db/store';
import {
  prepareBatch,
  preparationAction,
  preparationState,
  preparationModules,
} from '@/features/planning/services/preparation-service';
import { defaults } from '@/features/planning/services/preparation-model';
import { usageSettlement } from '@/lib/ai/usage-settlement';
import { moneyBudgetFailure } from '@/lib/ai/money-budget';
import { releaseDenial } from '@/lib/http/release';
import {
  photoState,
  photoAction,
  enqueueBatch,
  enqueueImage,
  enqueueMissing,
  runImage,
  runAll,
  changeImage,
  applyImage,
  imageCapabilities,
  falImageGenerator,
  fitSlideImage,
  type ImageDeps,
  type ImageJob,
} from '../services/prepared-images';
import { planPhotos, syntheticPlanner } from '../services/photo-plan-service';

type Env = Record<string, string | undefined>;
// 운영자가 fal 비용 상한을 확인해 켠 설정(시험에서는 생성 함수를 주입하므로 실제 호출은 없다).
const live: Env = {
  CORA_IMAGE_ENABLED: '1',
  FAL_KEY: 'k',
  CORA_IMAGE_COST_VERIFIED: '1',
  CORA_IMAGE_QUOTE_REFERENCE: '운영자 견적 2026-10',
  CORA_IMAGE_DAILY_CAP_KRW: '1000',
  CORA_IMAGE_UNIT_CAP_KRW: '100',
};
// 개발 환경의 기본(합성). 프로세스의 NODE_ENV 에 기대지 않도록 명시한다.
const synthetic: Env = { NODE_ENV: 'development' };
const png = async (width = 100, height = 80) =>
  sharp({ create: { width, height, channels: 3, background: '#c184a5' } })
    .png()
    .toBuffer();
// 글자 검사 결과를 장마다 정해 주는 가짜 OCR.
const ocr =
  (text: string[]): ImageDeps['ocr'] =>
  async () =>
    text;
const deps = (over: Partial<ImageDeps> = {}): ImageDeps => ({
  env: synthetic,
  generate: () => png(),
  ocr: ocr([]),
  ...over,
});
const planJson = (cards: number[]) =>
  JSON.stringify({
    style: 'ink-watercolor',
    characters: '',
    slots: cards.map(card => ({
      card,
      scene: `별을 보는 장면 카드 ${['일', '이', '삼', '사', '오'][card - 1]}`,
    })),
  });
const plan = (cards: number[], scene = '밤하늘 아래 망원경') => ({
  style: 'ink-watercolor',
  characters: '',
  slots: cards.map(card => ({ card, scene })),
});
const reply = (text: string) => async () => ({
  text,
  provider: 'synthetic',
  model: 'test',
  cost: null,
});

async function setup(policy: unknown = null, slideCount = 5) {
  const s = new CoraStore(':memory:', { moneyBudgetPolicy: policy }),
    u = s.signup('batch-owner@images.test', 'synthetic-password'),
    editor = s.signup('batch-editor@images.test', 'synthetic-password'),
    stranger = s.signup('batch-stranger@images.test', 'synthetic-password');
  const c = s.clients.save(u.id, {
    name: '합성 천문 교실',
    audience: '초등 학부모',
    goal: '관측 교실 소개',
    voice: '차분한 존댓말',
    visualRules: '밤하늘 남색과 따뜻한 노랑',
    pillars: '별',
    avoid: '관측 보장',
    accent: '#1f4e79',
  });
  const invite = s.team.invite(u.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, invite.id, true, invite.version);
  preparationModules(s);
  preparationAction(s, u.id, {
    action: 'settings',
    clientId: c.id,
    version: 0,
    settings: {
      ...defaults,
      count: 1,
      slideCount,
      material: '합성 천문 교실은 별자리와 관측 도구를 소개합니다.',
    },
  });
  const slides = Array.from({ length: slideCount }, (_, i) => ({
    headline: `카드 ${i + 1}`,
    body: `합성 안내 ${i + 1}`,
  }));
  await prepareBatch(s, u.id, c.id, 'generation', {
    generate: reply(
      JSON.stringify({
        candidates: [
          {
            title: '별 관측 안내',
            reason: '합성',
            sourceIds: ['brief'],
            slides,
            caption: '별 관측 안내',
          },
        ],
      })
    ),
  });
  const item = preparationState(s, u.id, c.id).items[0];
  return { s, u, editor, stranger, c, item, version: item.project!.version };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
const batch = (f: Fixture, cards = [1, 3, 5], env = synthetic) =>
  enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, f.version, plan(cards), { env }).jobs;
const run = async (f: Fixture, j: ImageJob, over: Partial<ImageDeps> = {}) =>
  (await runImage(f.s, f.u.id, f.c.id, j.id, true, deps(over))).job;

test('개발 환경에서 설정이 없으면 합성 이미지로 동작하고 유료 공급사를 부르지 않는다', () => {
  const cap = imageCapabilities(synthetic);
  assert.equal(cap.enabled, true);
  assert.equal(cap.simulation, true);
  assert.equal(cap.provider, 'synthetic');
  assert.equal(cap.unitCapKRW, 0);
});

test('모델 선택: 기본 FLUX, 허용 목록 밖은 꺼짐, 모델별 상한이 있어야 fal 이 켜진다', () => {
  assert.equal(imageCapabilities(live).model, 'fal-ai/flux/dev');
  assert.equal(imageCapabilities(live).provider, 'fal');
  assert.equal(
    imageCapabilities({ ...live, CORA_IMAGE_UNIT_CAP_KRW__FLUX_DEV: '40' }).unitCapKRW,
    40
  );
  const gpt = { ...live, CORA_IMAGE_MODEL: 'openai/gpt-image-2.5' };
  const common = imageCapabilities(gpt);
  assert.equal(common.enabled, false, '공통 상한만으로는 gpt 를 켜지 않는다');
  assert.match(common.reason, /CORA_IMAGE_UNIT_CAP_KRW__GPT_IMAGE/);
  const on = imageCapabilities({ ...gpt, CORA_IMAGE_UNIT_CAP_KRW__GPT_IMAGE: '120' });
  assert.equal(on.provider, 'fal');
  assert.equal(on.model, 'openai/gpt-image-2.5');
  assert.equal(on.unitCapKRW, 120);
  const bad = imageCapabilities({ ...live, CORA_IMAGE_MODEL: 'some/other' });
  assert.equal(bad.enabled, false);
  assert.match(bad.reason, /허용/);
});

test('fal 을 켜려는 설정이 있는데 상한·견적 근거가 빠지면 합성으로 넘어가지 않고 빠진 설정을 알려 준다', () => {
  const noCap = imageCapabilities({
    ...live,
    CORA_IMAGE_UNIT_CAP_KRW: undefined,
    NODE_ENV: 'development',
  });
  assert.equal(noCap.enabled, false);
  assert.equal(noCap.simulation, false);
  assert.match(noCap.reason, /CORA_IMAGE_UNIT_CAP_KRW/);
  const unverified = imageCapabilities({
    ...live,
    CORA_IMAGE_COST_VERIFIED: undefined,
    CORA_IMAGE_QUOTE_REFERENCE: undefined,
  });
  assert.equal(unverified.enabled, false);
  assert.match(unverified.reason, /CORA_IMAGE_COST_VERIFIED/);
  assert.match(unverified.reason, /CORA_IMAGE_QUOTE_REFERENCE/);
  const keyOnly = imageCapabilities({ FAL_KEY: 'k', NODE_ENV: 'development' });
  assert.equal(keyOnly.enabled, false);
  assert.match(keyOnly.reason, /CORA_IMAGE_ENABLED/);
  const lowDaily = imageCapabilities({ ...live, CORA_IMAGE_DAILY_CAP_KRW: '50' });
  assert.equal(lowDaily.enabled, false);
  assert.match(lowDaily.reason, /CORA_IMAGE_DAILY_CAP_KRW/);
});

test('운영 환경에서는 fal 설정이 없으면 꺼지고, CORA_IMAGE_TEST_ONLY=1 을 명시할 때만 합성을 쓴다', () => {
  const prod = imageCapabilities({ NODE_ENV: 'production' });
  assert.equal(prod.enabled, false);
  assert.equal(prod.simulation, false);
  assert.match(prod.reason, /설정되지 않았습니다/);
  const test = imageCapabilities({ NODE_ENV: 'production', CORA_IMAGE_TEST_ONLY: '1' });
  assert.equal(test.enabled, true);
  assert.equal(test.simulation, true);
  assert.equal(test.provider, 'synthetic');
  assert.equal(imageCapabilities({ ...live, NODE_ENV: 'production' }).provider, 'fal');
});

test('실제 모드 하루 장 수는 설정할 수 있고 기본값은 4장 묶음과 재시도를 담는다', () => {
  assert.ok(imageCapabilities(live).dailyImages >= 8);
  assert.equal(imageCapabilities({ ...live, CORA_IMAGE_DAILY_IMAGES: '12' }).dailyImages, 12);
  assert.ok(imageCapabilities({ ...live, CORA_IMAGE_DAILY_IMAGES: 'x' }).dailyImages >= 8);
});

test('fal 생성기는 선택한 모델 경로로 부르고 공급사 주소의 이미지만 받는다', async () => {
  const prior = process.env.FAL_KEY;
  process.env.FAL_KEY = 'synthetic-key';
  try {
    const seen: string[] = [],
      bytes = await png(10, 10);
    const transport: typeof fetch = async url => {
      seen.push(String(url));
      if (String(url).startsWith('https://fal.run/'))
        return Response.json({
          images: [{ url: 'https://v3.fal.media/x.png' }],
          has_nsfw_concepts: [false],
        });
      return new Response(bytes, { headers: { 'content-type': 'image/png' } });
    };
    const out = await falImageGenerator(
      '합성',
      new AbortController().signal,
      transport,
      'openai/gpt-image-2.5'
    );
    assert.ok(seen[0].includes('openai/gpt-image-2.5'), seen[0]);
    assert.equal(out.model, 'openai/gpt-image-2.5');
    assert.equal(out.bytes.length, bytes.length);
    const evil: typeof fetch = async url =>
      String(url).startsWith('https://fal.run/')
        ? Response.json({
            images: [{ url: 'https://example.com/x.png' }],
            has_nsfw_concepts: [false],
          })
        : new Response(bytes);
    await assert.rejects(
      falImageGenerator('합성', new AbortController().signal, evil),
      /허용된 이미지 주소/
    );
  } finally {
    if (prior === undefined) delete process.env.FAL_KEY;
    else process.env.FAL_KEY = prior;
  }
});

test('계획: 소유자만, 교수님 호출 예약 1회, 정상 계획을 돌려준다', async () => {
  const f = await setup();
  try {
    const before = f.s.generationCount(f.u.id);
    const r = await planPhotos(
      f.s,
      f.u.id,
      f.c.id,
      f.item.id,
      f.version,
      reply(planJson([1, 3, 5]))
    );
    assert.deepEqual(
      r.plan?.slots.map(s => s.card),
      [1, 3, 5]
    );
    assert.equal(f.s.generationCount(f.u.id), before + 1);
    await assert.rejects(
      planPhotos(f.s, f.editor.id, f.c.id, f.item.id, f.version, reply(planJson([1, 3, 5]))),
      /소유자/
    );
    await assert.rejects(
      planPhotos(f.s, f.stranger.id, f.c.id, f.item.id, f.version, reply(planJson([1, 3, 5]))),
      /NOT_FOUND/
    );
    assert.equal(f.s.generationCount(f.u.id), before + 1);
  } finally {
    f.s.close();
  }
});

test('계획: 깨진 답은 계획 없음과 이유, 실패한 호출은 예약을 남기고 실패 사용량을 기록, 버전이 다르면 CONFLICT', async () => {
  const f = await setup();
  try {
    const bad = await planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.version, reply('못 짰습니다'));
    assert.equal(bad.plan, null);
    assert.match(bad.reason, /JSON/);
    const before = f.s.generationCount(f.u.id);
    await assert.rejects(
      planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.version, async () => {
        throw new Error('공급사 응답 없음');
      }),
      /공급사/
    );
    // 교수님 규칙: 보낸 호출의 예약은 실패해도 돌려주지 않는다.
    assert.equal(f.s.generationCount(f.u.id), before + 1);
    const runs = f.s.items(f.u.id).filter(x => x.kind === 'run' && x.title === '카드 사진 계획');
    assert.equal(runs.length, 2);
    assert.ok(
      usageSettlement(f.s).detail(f.u.id, runs[0].id).layers.usage,
      '실패한 호출도 사용량(보고 없음)이 기록된다'
    );
    await assert.rejects(
      planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.version + 1, reply(planJson([1, 2, 3]))),
      /CONFLICT/
    );
    assert.equal(f.s.generationCount(f.u.id), before + 1);
  } finally {
    f.s.close();
  }
});

test('계획: 월 원화 예약 한도에 닿으면 AI 를 부르지 않고 moneyBudgetFailure 로 429 를 준다', async () => {
  // 초안 묶음 1회(200원)를 쓴 뒤 남은 예약 100원 < 1회 200원.
  const f = await setup({
    version: 1,
    currency: 'KRW',
    monthlyLimitWon: 300,
    perCallReserveWon: 200,
  });
  try {
    let called = 0;
    const e = await planPhotos(f.s, f.u.id, f.c.id, f.item.id, f.version, async () => {
      called++;
      return { text: planJson([1, 3, 5]), provider: 's', model: 't', cost: null };
    }).catch(x => x);
    assert.match(String(e), /BUDGET_LIMIT/);
    assert.equal(called, 0);
    assert.equal(moneyBudgetFailure(e)?.status, 429);
  } finally {
    f.s.close();
  }
});

test('합성 계획기는 표지 포함 3장, 숫자 없는 장면을 만든다', async () => {
  const r = await syntheticPlanner(5)('owner', 'prompt');
  const p = JSON.parse(r.text);
  assert.equal(p.slots.length, 3);
  assert.equal(p.slots[0].card, 1);
  assert.ok(p.slots.every((s: { scene: string }) => !/[0-9]/.test(s.scene)));
  assert.equal(r.provider, 'synthetic');
});

test('묶음 예약: 카드마다 작업, 지시문에 계획 장면, 같은 저장본 재요청은 재사용', async () => {
  const f = await setup();
  try {
    const jobs = batch(f);
    assert.equal(jobs.length, 3);
    assert.equal(new Set(jobs.map(j => j.batchId)).size, 1);
    assert.deepEqual(
      jobs.map(j => j.slideId),
      [0, 2, 4].map(i => f.item.project!.slides[i].id)
    );
    assert.ok(
      jobs.every(j => j.prompt.includes('밤하늘 아래 망원경') && j.plan?.style === 'ink-watercolor')
    );
    assert.equal(
      enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, f.version, plan([1, 2, 3]), { env: synthetic })
        .reused,
      true
    );
  } finally {
    f.s.close();
  }
});

test('묶음 예약: 고친 계획도 다시 검증하고(숫자 장면 제거, 표지 제외 거절), 버전이 다르면 CONFLICT', async () => {
  const f = await setup();
  try {
    const mixed = {
      ...plan([1, 3, 5]),
      slots: [
        { card: 1, scene: '밤하늘' },
        { card: 3, scene: '달력 25일' },
        { card: 5, scene: '공원' },
      ],
    };
    const r = enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, f.version, mixed, { env: synthetic });
    assert.equal(r.jobs.length, 2);
    assert.deepEqual(
      r.dropped.map(d => d.card),
      [3]
    );
    const g = await setup();
    try {
      assert.throws(
        () =>
          enqueueBatch(g.s, g.u.id, g.c.id, g.item.id, g.version, plan([2, 3, 4]), {
            env: synthetic,
          }),
        /표지/
      );
      assert.throws(
        () =>
          enqueueBatch(g.s, g.u.id, g.c.id, g.item.id, g.version + 1, plan([1, 2, 3]), {
            env: synthetic,
          }),
        /CONFLICT/
      );
      assert.throws(
        () =>
          enqueueBatch(g.s, g.editor.id, g.c.id, g.item.id, g.version, plan([1, 2, 3]), {
            env: synthetic,
          }),
        /소유자/
      );
      assert.throws(
        () =>
          enqueueBatch(g.s, g.stranger.id, g.c.id, g.item.id, g.version, plan([1, 2, 3]), {
            env: synthetic,
          }),
        /NOT_FOUND/
      );
    } finally {
      g.s.close();
    }
  } finally {
    f.s.close();
  }
});

test('묶음 예약: 하루 이미지 비용 한도를 넘으면 한 장도 예약하지 않는다', async () => {
  const f = await setup();
  try {
    assert.throws(
      () => batch(f, [1, 3, 5], { ...live, CORA_IMAGE_DAILY_CAP_KRW: '250' }),
      /IMAGE_BUDGET/
    );
    assert.equal(photoState(f.s, f.u.id, f.c.id, { env: live }).jobs.length, 0);
  } finally {
    f.s.close();
  }
});

test('묶음 예약: 소유자가 2장으로 줄인 계획(표지 포함)은 받고 1장은 거절한다', async () => {
  const f = await setup();
  try {
    assert.equal(batch(f, [1, 4]).length, 2);
    const g = await setup();
    try {
      assert.throws(() => batch(g, [1]), /2/);
    } finally {
      g.s.close();
    }
  } finally {
    f.s.close();
  }
});

test('사진 생성: 실행 동의가 있어야 하고, 합성 모드는 호출 예약을 쓰지 않으며 결과는 카드에 맞게 줄어든다', async () => {
  const f = await setup();
  try {
    const [j] = batch(f);
    await assert.rejects(runImage(f.s, f.u.id, f.c.id, j.id, false, deps()), /동의/);
    const before = f.s.generationCount(f.u.id);
    const done = await run(f, j, { generate: () => png(2400, 1600) });
    assert.equal(done.state, 'ready');
    assert.equal(done.provider, 'synthetic');
    assert.equal(f.s.generationCount(f.u.id), before);
    const ready = photoState(f.s, f.u.id, f.c.id, { env: synthetic }).jobs.find(
      x => x.id === j.id
    )!;
    assert.match(ready.image!, /^data:image\/jpeg;base64,/);
    assert.ok(ready.image!.length <= 400000);
    const meta = await sharp(Buffer.from(ready.image!.split(',')[1], 'base64')).metadata();
    assert.equal(Math.max(meta.width!, meta.height!), 1080);
  } finally {
    f.s.close();
  }
});

test('잡음이 많은 큰 사진도 화질을 낮춰 카드 사진 한도(400000자) 안으로 줄인다', async () => {
  const noisy = await sharp({
    create: {
      width: 2400,
      height: 2400,
      channels: 3,
      background: '#808080',
      noise: { type: 'gaussian', mean: 128, sigma: 90 },
    },
  })
    .png()
    .toBuffer();
  const uri = await fitSlideImage(noisy);
  assert.match(uri, /^data:image\/jpeg;base64,/);
  assert.ok(uri.length <= 400000, String(uri.length));
  await assert.rejects(fitSlideImage(Buffer.from('not-an-image')));
});

test('합성 사진 하루 30장 상한은 고객사가 달라도 소유자 단위로 센다(31번째는 거절)', async () => {
  const f = await setup();
  try {
    const c2 = f.s.clients.save(f.u.id, {
      name: '둘째 합성 고객사',
      audience: '학부모',
      goal: '소개',
      voice: '존댓말',
      visualRules: '여백',
      pillars: '별',
      avoid: '과장',
      accent: '#553399',
    });
    preparationAction(f.s, f.u.id, {
      action: 'settings',
      clientId: c2.id,
      version: 0,
      settings: {
        ...defaults,
        count: 1,
        slideCount: 3,
        material: '둘째 고객사의 합성 사실 자료입니다.',
      },
    });
    await prepareBatch(f.s, f.u.id, c2.id, 'second', {
      generate: reply(
        JSON.stringify({
          candidates: [
            {
              title: '둘째 안내',
              reason: '합성',
              sourceIds: ['brief'],
              slides: [1, 2, 3].map(i => ({ headline: '둘째 ' + i, body: '안내 ' + i })),
              caption: '둘째',
            },
          ],
        })
      ),
    });
    const item2 = preparationState(f.s, f.u.id, c2.id).items[0];
    const a = enqueueImage(f.s, f.u.id, f.c.id, f.item.id, f.version, 1).job,
      b = enqueueImage(f.s, f.u.id, c2.id, item2.id, item2.project!.version, 1).job;
    // 실패하는 합성 생성기로 시도만 쌓는다(실패도 하루 장 수에 들어간다).
    const failing = deps({
      generate: async () => {
        throw new Error('합성 실패');
      },
    });
    const attempt = async (client: string, id: string) => {
      await runImage(f.s, f.u.id, client, id, true, failing).catch(e => {
        if (!/합성 실패/.test(String(e))) throw e;
      });
      changeImage(f.s, f.u.id, client, id, 'retry', true);
    };
    for (let i = 0; i < 15; i++) {
      await attempt(f.c.id, a.id);
      await attempt(c2.id, b.id);
    }
    await assert.rejects(runImage(f.s, f.u.id, c2.id, b.id, true, failing), /IMAGE_BUDGET/);
    await assert.rejects(runImage(f.s, f.u.id, f.c.id, a.id, true, deps()), /IMAGE_BUDGET/);
    assert.equal(imageCapabilities(synthetic).dailyImages, 30);
  } finally {
    f.s.close();
  }
});

test('유료 생성은 교수님 호출 예약을 잡고 성공·실패 모두 사용량을 정산 기록한다', async () => {
  const f = await setup();
  try {
    const jobs = batch(f, [1, 3, 5], live);
    const before = f.s.generationCount(f.u.id);
    const ok = await run(f, jobs[0], { env: live });
    assert.equal(ok.state, 'ready');
    assert.ok(ok.usageRun);
    assert.equal(f.s.generationCount(f.u.id), before + 1);
    assert.ok(usageSettlement(f.s).detail(f.u.id, ok.usageRun!).layers.usage);
    await assert.rejects(
      runImage(
        f.s,
        f.u.id,
        f.c.id,
        jobs[1].id,
        true,
        deps({
          env: live,
          generate: async () => {
            throw new Error('공급사 오류');
          },
        })
      ),
      /공급사 오류/
    );
    const failed = photoState(f.s, f.u.id, f.c.id, { env: live }).jobs.find(
      x => x.id === jobs[1].id
    )!;
    assert.equal(failed.state, 'failed');
    assert.ok(failed.usageRun);
    assert.equal(f.s.generationCount(f.u.id), before + 2, '실패한 호출의 예약도 남는다');
    assert.ok(usageSettlement(f.s).detail(f.u.id, failed.usageRun!).layers.usage);
  } finally {
    f.s.close();
  }
});

test('유료 생성: 월 원화 예약 한도면 생성 함수를 부르지 않고 작업은 실행 대기로 남는다', async () => {
  const f = await setup({
    version: 1,
    currency: 'KRW',
    monthlyLimitWon: 300,
    perCallReserveWon: 200,
  });
  try {
    const [j] = batch(f, [1, 3, 5], live);
    let called = 0;
    const e = await runImage(
      f.s,
      f.u.id,
      f.c.id,
      j.id,
      true,
      deps({
        env: live,
        generate: async () => {
          called++;
          return png();
        },
      })
    ).catch(x => x);
    assert.match(String(e), /BUDGET_LIMIT/);
    assert.equal(called, 0);
    assert.equal(moneyBudgetFailure(e)?.status, 429);
    const after = photoState(f.s, f.u.id, f.c.id, { env: live }).jobs.find(x => x.id === j.id)!;
    assert.equal(after.state, 'queued');
    assert.equal(after.attempt, 0);
  } finally {
    f.s.close();
  }
});

test('글자 검사: 글자가 찍힌 생성 사진은 카드에 적용되지 않고, 깨끗한 장은 적용된다', async () => {
  const f = await setup();
  try {
    const jobs = batch(f);
    const text = await run(f, jobs[0], { ocr: ocr(['SALE 50%']) }),
      clean = await run(f, jobs[1], { ocr: ocr([]) });
    assert.equal(text.textCheck?.status, 'text');
    assert.equal(clean.textCheck?.status, 'clean');
    assert.throws(() => applyImage(f.s, f.u.id, f.c.id, text.id), /글자/);
    assert.throws(
      () => applyImage(f.s, f.u.id, f.c.id, text.id, true),
      /글자/,
      '확인 체크로도 글자 있는 사진은 적용되지 않는다'
    );
    const applied = applyImage(f.s, f.u.id, f.c.id, clean.id);
    assert.equal(applied.project.version, f.version + 1);
    const p = f.s.get(f.u.id, f.item.projectId!)!;
    assert.match(p.slides[2].image!, /^data:image\/jpeg;base64,/);
    assert.ok(p.slides[2].image!.length <= 400000);
    assert.equal(p.slides[0].image, undefined);
  } finally {
    f.s.close();
  }
});

test('글자 검사를 못 하면(unchecked) 소유자의 글자 없음 확인이 있어야 적용된다', async () => {
  const f = await setup();
  try {
    const [j] = batch(f);
    const done = await run(f, j, { ocr: null });
    assert.equal(done.textCheck?.status, 'unchecked');
    assert.throws(() => applyImage(f.s, f.u.id, f.c.id, done.id), /확인/);
    assert.equal(applyImage(f.s, f.u.id, f.c.id, done.id, true).job.state, 'applied');
  } finally {
    f.s.close();
  }
});

test('글자 검사에 걸린 장은 다시 시도할 수 있다', async () => {
  const f = await setup();
  try {
    const [j] = batch(f);
    await run(f, j, { ocr: ocr(['SALE']) });
    const r = changeImage(f.s, f.u.id, f.c.id, j.id, 'retry');
    assert.equal(r.job.state, 'queued');
    assert.equal(r.job.textCheck, undefined);
  } finally {
    f.s.close();
  }
});

test('남의 사진 작업은 보이지 않고 실행·적용·변경도 할 수 없다', async () => {
  const f = await setup();
  try {
    const [j] = batch(f);
    const done = await run(f, j);
    assert.throws(() => photoState(f.s, f.stranger.id, f.c.id), /NOT_FOUND/);
    const own = f.s.clients.save(f.stranger.id, { name: '다른 고객사', accent: '#553399' });
    assert.deepEqual(photoState(f.s, f.stranger.id, own.id).jobs, []);
    assert.throws(() => applyImage(f.s, f.stranger.id, f.c.id, done.id, true), /NOT_FOUND/);
    assert.throws(() => changeImage(f.s, f.stranger.id, f.c.id, done.id, 'retry'), /NOT_FOUND/);
    await assert.rejects(runImage(f.s, f.stranger.id, f.c.id, done.id, true, deps()), /NOT_FOUND/);
    // 다른 사람의 고객사 id 로 내 작업 id 를 찔러도 찾지 못한다.
    assert.throws(() => applyImage(f.s, f.stranger.id, own.id, done.id, true), /NOT_FOUND/);
    // 공유받은 편집자는 보기만 하고 비용 실행·적용은 소유자만 한다.
    assert.equal(photoState(f.s, f.editor.id, f.c.id).jobs.length, 3);
    assert.throws(() => applyImage(f.s, f.editor.id, f.c.id, done.id, true), /소유자/);
    assert.equal(f.s.get(f.u.id, f.item.projectId!)!.version, f.version);
  } finally {
    f.s.close();
  }
});

test('묶음의 모든 장을 차례로 적용할 수 있고, 적용으로 바뀐 저장본에 새 묶음을 또 만들지 않는다', async () => {
  const f = await setup();
  try {
    const done: ImageJob[] = [];
    for (const j of batch(f)) done.push(await run(f, j));
    let last = 0;
    for (const j of done) last = applyImage(f.s, f.u.id, f.c.id, j.id).project.version;
    const p = f.s.get(f.u.id, f.item.projectId!)!;
    assert.equal(p.version, last);
    assert.equal([0, 2, 4].filter(i => p.slides[i].image).length, 3);
    assert.equal(
      enqueueBatch(f.s, f.u.id, f.c.id, f.item.id, last, plan([1, 2, 3]), { env: synthetic })
        .reused,
      true
    );
  } finally {
    f.s.close();
  }
});

test('묶음 밖 저장(사용자 편집)으로 버전이 바뀌면 나머지 장은 적용되지 않는다', async () => {
  const f = await setup();
  try {
    const [j] = batch(f);
    const a = await run(f, j);
    preparationAction(f.s, f.u.id, {
      action: 'edit',
      clientId: f.c.id,
      itemId: f.item.id,
      version: f.version,
      patch: { caption: '사용자 편집' },
    });
    assert.throws(() => applyImage(f.s, f.u.id, f.c.id, a.id), /STALE/);
  } finally {
    f.s.close();
  }
});

test('한 장 요청: 계획 없이 지정 카드 사진 1장을 준비 항목의 사실 자료와 브랜드 규칙으로 요청한다', async () => {
  const f = await setup();
  try {
    const r = enqueueImage(f.s, f.u.id, f.c.id, f.item.id, f.version, 2);
    assert.equal(r.job.slideId, f.item.project!.slides[1].id);
    assert.ok(
      r.job.prompt.includes('카드 2') && r.job.prompt.includes('밤하늘 남색과 따뜻한 노랑')
    );
    assert.equal(enqueueImage(f.s, f.u.id, f.c.id, f.item.id, f.version, 2).reused, true);
    assert.throws(() => enqueueImage(f.s, f.u.id, f.c.id, f.item.id, f.version, 9), /카드/);
  } finally {
    f.s.close();
  }
});

test('모두 실행은 요청 하나에 1장씩 돌리고, 한 장이 실패해도 다음 요청에서 나머지 장을 계속 실행한다', async () => {
  const f = await setup();
  try {
    const jobs = batch(f);
    let n = 0;
    const d = deps({
      generate: async () => {
        if (++n === 2) throw new Error('두 번째 실패');
        return png();
      },
    });
    const first = await runAll(f.s, f.u.id, f.c.id, jobs[0].batchId!, true, d);
    assert.deepEqual(
      [first.jobs.map(j => j.state), first.remaining, first.stopped],
      [['ready', 'queued', 'queued'], 2, false],
      '첫 요청은 1장만'
    );
    let r = first,
      failed = [...first.failed];
    for (let i = 0; i < 5 && r.remaining > 0; i++) {
      r = await runAll(f.s, f.u.id, f.c.id, jobs[0].batchId!, true, d);
      failed.push(...r.failed);
    }
    assert.deepEqual(
      r.jobs.map(j => j.state),
      ['ready', 'failed', 'ready']
    );
    assert.equal(failed.length, 1);
    assert.equal(r.remaining, 0);
    await assert.rejects(runAll(f.s, f.u.id, f.c.id, jobs[0].batchId!, false, deps()), /동의/);
  } finally {
    f.s.close();
  }
});

test('photoAction 은 화면의 작업 이름(plan·batch·run-all·apply)을 서비스로 이어 준다', async () => {
  const f = await setup();
  try {
    const base = { clientId: f.c.id, itemId: f.item.id, version: f.version };
    const planned = await photoAction(
      f.s,
      f.u.id,
      { ...base, action: 'plan' },
      { ...deps(), planner: syntheticPlanner(5) }
    );
    assert.ok('plan' in planned && planned.plan);
    const queued = await photoAction(
      f.s,
      f.u.id,
      { ...base, action: 'batch', plan: planned.plan },
      deps()
    );
    assert.ok('jobs' in queued && queued.jobs.length === 3);
    let ran = await photoAction(
      f.s,
      f.u.id,
      { clientId: f.c.id, action: 'run-all', batchId: queued.jobs[0].batchId, confirm: true },
      deps()
    );
    assert.ok('remaining' in ran && ran.remaining === 2, '요청 하나는 1장만 만든다');
    for (
      let i = 0;
      i < 5 && 'remaining' in ran && (ran as { remaining: number }).remaining > 0;
      i++
    )
      ran = await photoAction(
        f.s,
        f.u.id,
        { clientId: f.c.id, action: 'run-all', batchId: queued.jobs[0].batchId, confirm: true },
        deps()
      );
    assert.ok('jobs' in ran && ran.jobs.every(j => j.state === 'ready'));
    const applied = await photoAction(
      f.s,
      f.u.id,
      { clientId: f.c.id, action: 'apply', id: queued.jobs[0].id },
      deps()
    );
    assert.ok('jobs' in applied && applied.jobs[0].state === 'applied');
    await assert.rejects(
      photoAction(f.s, f.u.id, { clientId: f.c.id, action: 'unknown' }, deps()),
      /지원하지 않는/
    );
  } finally {
    f.s.close();
  }
});

test('첫 출시(focused) 범위에서 사진 계획 경로의 작업 7개만 허용된다', () => {
  for (const action of [
    'plan',
    'enqueue',
    'batch',
    'batch-missing',
    'run',
    'run-all',
    'change',
    'apply',
  ])
    assert.equal(
      releaseDenial('/api/cora/preparation-images', 'POST', { action }, 'focused'),
      null,
      action
    );
  assert.ok(
    releaseDenial('/api/cora/preparation-images', 'POST', { action: 'publish' }, 'focused')
  );
  assert.equal(releaseDenial('/api/cora/preparation-images', 'GET', undefined, 'focused'), null);
  assert.ok(
    releaseDenial('/api/cora/photo-assets', 'GET', undefined, 'focused'),
    '사진 보관함 경로는 두지 않는다'
  );
});

test('사진 없는 카드 모두 요청: AI 호출 없이 한 묶음으로 예약하고, 차례로 적용해도 저장본이 어긋나지 않는다', async () => {
  const f = await setup(null, 4);
  const first = enqueueMissing(f.s, f.u.id, f.c.id, f.item.id, f.version, { env: synthetic });
  assert.equal(first.jobs.length, 4);
  assert.equal(new Set(first.jobs.map(j => j.batchId)).size, 1, '한 묶음');
  assert.ok(
    first.jobs.every(
      j => /never write it/.test(j.prompt) && !/[가-힣]{2,} 카드 [0-9]에 쓸 사진/.test(j.prompt)
    ),
    '영어 사진 지시문'
  );
  assert.equal(
    enqueueMissing(f.s, f.u.id, f.c.id, f.item.id, f.version, { env: synthetic }).reused,
    true,
    '같은 저장본은 다시 예약하지 않는다'
  );
  for (
    let i = 0;
    i < 10 &&
    (await runAll(f.s, f.u.id, f.c.id, first.jobs[0].batchId!, true, deps())).remaining > 0;
    i++
  );
  for (const j of first.jobs) applyImage(f.s, f.u.id, f.c.id, j.id, true);
  const project = f.s.get(f.u.id, first.jobs[0].projectId)!;
  assert.ok(
    project.slides.every(sl => sl.image),
    '네 장 모두 사진이 들어갔다'
  );
  assert.equal(
    enqueueMissing(f.s, f.u.id, f.c.id, f.item.id, project.version, { env: synthetic }).reused,
    true,
    '적용으로 생긴 저장본에도 새 묶음을 만들지 않는다'
  );
});

test('사진 없는 카드 모두 요청: 하루 한도를 넘기면 한 장도 예약하지 않는다', async () => {
  const f = await setup(null, 4);
  assert.throws(
    () =>
      enqueueMissing(f.s, f.u.id, f.c.id, f.item.id, f.version, {
        env: { ...live, CORA_IMAGE_DAILY_CAP_KRW: '300' },
      }),
    /IMAGE_BUDGET/
  );
  assert.equal(photoState(f.s, f.u.id, f.c.id).jobs.length, 0);
});

test('사진 없는 카드 모두 요청(실제 AI 경로): 장면 AI 한 번으로 카드별 영어 장면과 자리에 맞는 비율을 예약한다', async () => {
  const f = await setup(null, 4);
  const before = f.s.generationCount(f.u.id, Date.now());
  const planner = async () => ({
    text: JSON.stringify({
      slots: [
        { card: 1, prompt: 'A sunlit cafe window seat with a latte' },
        { card: 2, prompt: 'Overhead shot of a latte beside a croissant' },
        { card: 3, prompt: 'Bag of 25 beans' },
      ],
    }),
    provider: 'synthetic',
    model: 'scene-test',
    cost: null,
  });
  const r = (await photoAction(
    f.s,
    f.u.id,
    { action: 'batch-missing', clientId: f.c.id, itemId: f.item.id, version: f.version },
    { env: synthetic, planner }
  )) as { jobs: ImageJob[]; note?: string };
  assert.equal(f.s.generationCount(f.u.id, Date.now()), before + 1, '장면 AI 예약 1회');
  const by = (n: number) =>
    r.jobs.find(j => j.slideId === f.s.get(f.u.id, j.projectId)!.slides[n - 1].id)!;
  assert.match(by(2).prompt, /Subject: Overhead shot of a latte/);
  assert.equal(by(2).size, 'landscape_16_9');
  assert.equal(by(1).size, 'portrait_4_3');
  assert.match(by(3).prompt, /Topic \(Korean/, '숫자가 든 장면은 버리고 카드 문구로');
  assert.match(r.note ?? '', /카드\(3, 4\)/);
  const again = (await photoAction(
    f.s,
    f.u.id,
    { action: 'batch-missing', clientId: f.c.id, itemId: f.item.id, version: f.version },
    { env: synthetic, planner }
  )) as { reused?: boolean };
  assert.equal(again.reused, true);
  assert.equal(
    f.s.generationCount(f.u.id, Date.now()),
    before + 1,
    '이미 묶음이 있으면 장면 AI 를 다시 부르지 않는다'
  );
});

test('사진 없는 카드 모두 요청: 장면 AI 가 실패해도 카드 문구로 예약하고 이유를 알린다, 사진 한도면 AI 를 부르지 않는다', async () => {
  const f = await setup(null, 3);
  const r = (await photoAction(
    f.s,
    f.u.id,
    { action: 'batch-missing', clientId: f.c.id, itemId: f.item.id, version: f.version },
    {
      env: synthetic,
      planner: async () => {
        throw new Error('gateway down');
      },
    }
  )) as { jobs: ImageJob[]; note?: string };
  assert.equal(r.jobs.length, 3);
  assert.match(r.note ?? '', /gateway down/);
  const g = await setup(null, 4);
  let called = 0;
  await assert.rejects(
    photoAction(
      g.s,
      g.u.id,
      { action: 'batch-missing', clientId: g.c.id, itemId: g.item.id, version: g.version },
      {
        env: { ...live, CORA_IMAGE_DAILY_CAP_KRW: '300' },
        planner: async () => {
          called++;
          return { text: '{}', provider: 'x', model: 'x', cost: null };
        },
      }
    ),
    /IMAGE_BUDGET/
  );
  assert.equal(called, 0);
});
