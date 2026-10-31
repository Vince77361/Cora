// AI로 사진 만들기: 개발은 무료 합성(예약 없음), 유료는 비용 동의 없이는 호출하지 않고 예약 뒤 호출, 운영 미설정은 꺼짐, 하루 한도.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { CoraStore } from '@/lib/cora/store';
import { quickImage, quickImageState } from '../services/quick-image';
import { quickImagePrompt, quickImageSize } from '../utils/quick-image';

const paidEnv = {
  CORA_IMAGE_ENABLED: '1',
  FAL_KEY: 'test-key-not-real',
  CORA_IMAGE_COST_VERIFIED: '1',
  CORA_IMAGE_QUOTE_REFERENCE: 'synthetic quote',
  CORA_IMAGE_UNIT_CAP_KRW: '60',
  CORA_IMAGE_DAILY_CAP_KRW: '600',
  CORA_IMAGE_DAILY_IMAGES: '2',
};
const png = () =>
  sharp({ create: { width: 64, height: 64, channels: 3, background: '#336699' } })
    .png()
    .toBuffer();
const setup = () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('quick-image@synthetic.test', 'synthetic-password');
  return { s, u };
};

test('개발 기본: 무료 합성 사진, 예약·외부 호출 없음, 카드 사진 규칙(JPEG data URI)', async () => {
  const { s, u } = setup();
  try {
    const r = await quickImage(
      s,
      u.id,
      { target: 'card', description: '창가의 라떼', ratio: '4:5' },
      { env: {}, ocr: null }
    );
    assert.equal(r.simulation, true);
    assert.match(r.image, /^data:image\/jpeg;base64,/);
    assert.ok(r.image.length <= 400000);
    assert.equal(s.generationCount(u.id), 0);
    assert.equal(quickImageState(s, u.id, { env: {} }).used, 1);
  } finally {
    s.close();
  }
});
test('유료: 비용 동의가 없으면 공급사를 부르지 않고, 동의하면 예약 뒤 호출하고 사용을 남긴다. 하루 한도에서 멈춘다', async () => {
  const { s, u } = setup();
  let calls = 0;
  const generate = async (p: string) => {
    calls++;
    assert.match(p, /never write it/);
    return png();
  };
  try {
    await assert.rejects(
      quickImage(
        s,
        u.id,
        { target: 'video', description: '원두 클로즈업' },
        { env: paidEnv, generate, ocr: null }
      ),
      /비용에 동의/
    );
    assert.equal(calls, 0);
    assert.equal(s.generationCount(u.id), 0);
    const r = await quickImage(
      s,
      u.id,
      { target: 'video', description: '원두 클로즈업', confirm: true, ratio: '9:16' },
      { env: paidEnv, generate, ocr: null }
    );
    assert.equal(r.simulation, false);
    assert.equal(calls, 1);
    assert.equal(s.generationCount(u.id), 1);
    await quickImage(
      s,
      u.id,
      { target: 'card', description: '둘째', confirm: true },
      { env: paidEnv, generate, ocr: null }
    );
    await assert.rejects(
      quickImage(
        s,
        u.id,
        { target: 'card', description: '셋째', confirm: true },
        { env: paidEnv, generate, ocr: null }
      ),
      /한도\(2장\)/
    );
    assert.equal(calls, 2);
  } finally {
    s.close();
  }
});
test('운영 서버에 설정이 없으면 꺼져 있고 호출하지 않는다', async () => {
  const { s, u } = setup();
  try {
    assert.equal(quickImageState(s, u.id, { env: { NODE_ENV: 'production' } }).enabled, false);
    await assert.rejects(
      quickImage(
        s,
        u.id,
        { target: 'card', description: '라떼' },
        {
          env: { NODE_ENV: 'production' },
          generate: async () => {
            throw new Error('불리면 안 됨');
          },
        }
      ),
      /설정되지 않았습니다/
    );
  } finally {
    s.close();
  }
});
test('지시문: 설명이 없으면 카드 글로, 글자는 그리지 않게, 비율별 크기', () => {
  assert.match(
    quickImagePrompt({ description: '', headline: '가을 라떼', target: 'card' }),
    /가을 라떼/
  );
  assert.match(quickImagePrompt({ description: '라떼', target: 'video' }), /no text/i);
  assert.throws(() => quickImagePrompt({ description: '', target: 'card' }), /한 줄로/);
  assert.deepEqual(['9:16', '16:9', '1:1', '4:5'].map(quickImageSize), [
    'portrait_16_9',
    'landscape_16_9',
    'square_hd',
    'portrait_4_3',
  ]);
});
test('그림 지시문: 설명한 상황을 그대로(음식·음료로 바꾸지 않게), 얼굴은 알아볼 수 없게', () => {
  const p = quickImagePrompt({ description: '좌절하는 사람 sns마케팅을 못해서', target: 'card' });
  assert.match(p, /never replace it with unrelated food, drinks/);
  assert.doesNotMatch(p, /Make objects, food, drinks/);
  assert.match(p, /no face is recognisable/);
});
test('실제 그림 AI: 한글 설명은 영어 장면 한 줄로 바꿔 넣고, 번역이 실패하거나 이상하면 한글 그대로', async () => {
  const { s, u } = setup();
  try {
    const seen: string[] = [];
    const generate = async (p: string) => {
      seen.push(p);
      return (await import('sharp'))
        .default({ create: { width: 8, height: 8, channels: 3, background: '#888' } })
        .png()
        .toBuffer();
    };
    await quickImage(
      s,
      u.id,
      { target: 'card', description: '좌절하는 사람', confirm: true },
      {
        env: paidEnv,
        generate,
        ocr: null,
        translate: async () =>
          'A frustrated person slumped at a desk in front of a laptop, seen from behind',
      }
    );
    assert.match(seen[0], /slumped at a desk/);
    assert.doesNotMatch(seen[0], /좌절/);
    await quickImage(
      s,
      u.id,
      { target: 'card', description: '좌절하는 사람', confirm: true },
      {
        env: paidEnv,
        generate,
        ocr: null,
        translate: async () => {
          throw new Error('x');
        },
      }
    );
    assert.match(seen[1], /좌절하는 사람/);
  } finally {
    s.close();
  }
});
