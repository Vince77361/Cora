// 숏폼 2~3초 컷(교수님 plan_shots): 컷 수·자리(구절 시작, 양 끝 1.2초 안쪽), 두 사진 번갈아·움직임 바꾸기, 두 번째 사진 문서 검사, 렌더 컷.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';
import { planShots, sceneShots, shotAt, SHOT_TARGET } from '../utils/playback';
import { validateVideoDoc } from '../utils/scene-doc';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { shortsDoc } from '../services/shorts-ai';
import { validateShortsScript } from '../utils/shorts-script';

test('컷: 약 2.6초마다, 구절 시작에 맞추고, 양 끝 1.2초 안쪽, 최대 6개', () => {
  assert.equal(planShots(2, [], 1).length, 1);
  const s = planShots(8.2, [1.28, 2.14, 3.28, 4.85, 6.1, 7.2], 1);
  assert.equal(s.length, Math.round(8.2 / SHOT_TARGET));
  assert.deepEqual(
    s.map(x => x.start),
    [0, 3.28, 4.85]
  );
  assert.equal(s.at(-1)!.end, 8.2);
  // 구절이 없으면 똑같이 나눈다
  assert.deepEqual(
    planShots(6, [], 1).map(x => x.start),
    [0, 3]
  );
  assert.equal(planShots(40, [], 1).length, 6);
  // 양 끝 1.2초 안쪽 구절만 쓴다
  assert.deepEqual(
    planShots(5.2, [0.5, 4.5], 1).map(x => x.start),
    [0, 2.6]
  );
});

test('사진 둘이면 번갈아 쓰고, 같은 사진을 다시 쓸 때는 움직임을 바꾼다', () => {
  const two = planShots(10.4, [], 2);
  assert.deepEqual(
    two.map(x => x.image),
    [0, 1, 0, 1]
  );
  assert.notDeepEqual([two[0].z0, two[0].f0], [two[2].z0, two[2].f0]);
  const one = planShots(7.8, [], 1);
  assert.ok(one.every(x => x.image === 0));
  assert.notEqual(one[0].z0, one[1].z0);
  const a = shotAt(two, 0),
    b = shotAt(two, two[0].end - 0.001);
  assert.equal(a.z, two[0].z0);
  assert.ok(Math.abs(b.z - two[0].z1) < 0.01);
  assert.equal(shotAt(two, 99).shot, two.at(-1), '겹침 구간은 마지막 컷');
});

test('숏폼 사진 장면만 컷을 쓴다(롱폼·영상·카드·사진 없음은 그대로)', () => {
  const s = { seconds: 6, image: 'x', captions: [] };
  assert.ok(sceneShots({ format: 'short' }, s, []));
  assert.equal(sceneShots({}, s, []), null);
  assert.equal(
    sceneShots({ format: 'short' }, { ...s, video: { source: 'v', start: 0, end: 3 } }, []),
    null
  );
  assert.equal(sceneShots({ format: 'short' }, { ...s, image: undefined }, []), null);
  assert.equal(sceneShots({ format: 'short' }, { ...s, card: true }, []), null);
});

test('두 번째 사진: 사진 형식 검사, 카드 장면에는 못 넣는다', () => {
  const base = {
    ratio: '9:16',
    font: 'pretendard',
    brand: 'b',
    accent: '#205b4a',
    captionStyle: 'basic',
    transition: 'cut',
    scenes: [
      {
        id: 'a',
        headline: '',
        body: '',
        captions: [],
        narration: '',
        motion: 'zoom',
        seconds: 3,
        image: 'data:image/png;base64,AA==',
        image2: 'data:image/png;base64,AA==',
      },
      { id: 'b', headline: '', body: '', captions: [], narration: '', motion: 'zoom', seconds: 3 },
    ],
  };
  assert.equal(validateVideoDoc(base).scenes[0].image2, 'data:image/png;base64,AA==');
  assert.throws(
    () =>
      validateVideoDoc({
        ...base,
        scenes: [{ ...base.scenes[0], image2: 'https://x' }, base.scenes[1]],
      }),
    /두 번째 사진/
  );
  assert.throws(
    () =>
      validateVideoDoc({ ...base, scenes: [{ ...base.scenes[0], card: true }, base.scenes[1]] }),
    /카드 그림만/
  );
});

test('렌더: 숏폼 긴 장면은 컷마다 두 사진이 번갈아 나온다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-shots-'));
  try {
    const img = async (c: string) =>
      'data:image/jpeg;base64,' +
      (
        await sharp({ create: { width: 304, height: 540, channels: 3, background: c } })
          .jpeg()
          .toBuffer()
      ).toString('base64');
    const script = validateShortsScript(
      {
        title: '가을 / 라떼',
        visual_style: 'w',
        scenes: [
          {
            narration:
              '오늘은 우리 가게에서 새로 나온 가을 한정 단호박 라떼를 소개해 드리려고 합니다. 평일 오후 2시까지 예약하면 4,500원이에요.',
            image_prompt: 'a',
            image_prompt_2: 'b',
          },
          { narration: '지금 예약해 보세요.', image_prompt: 'a', image_prompt_2: 'b' },
          { narration: '감사합니다.', image_prompt: 'a', image_prompt_2: 'b' },
        ],
        facts: [],
      },
      { count: 3 }
    );
    const doc = shortsDoc(script, { brand: 'b', accent: '#205b4a' });
    doc.scenes[0] = { ...doc.scenes[0], image: await img('#ff0000'), image2: await img('#0000ff') };
    const r = await renderSceneVideo(doc, { dir: root, tts: syntheticTts(), preview: true });
    assert.ok(r.scenes[0].seconds > 5.2, '긴 장면');
    const shots = sceneShots(
      doc,
      r.scenes[0],
      r.scenes[0].captions.map(c => c.start)
    )!;
    assert.ok(shots.length >= 2);
    // 각 컷 가운데 프레임의 가운데 색: 첫 컷 빨강, 둘째 컷 파랑
    const color = (t: number) => {
      const o = spawnSync('ffmpeg', [
        '-loglevel',
        'error',
        '-ss',
        String(t),
        '-i',
        r.file,
        '-frames:v',
        '1',
        '-vf',
        'crop=8:8:iw/2-4:ih/2-4,scale=1:1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ]);
      return [...o.stdout];
    };
    const [r0, , b0] = color((shots[0].start + shots[0].end) / 2),
      [r1, , b1] = color((shots[1].start + shots[1].end) / 2);
    assert.ok(r0 > b0, `첫 컷 빨강 ${r0},${b0}`);
    assert.ok(b1 > r1, `둘째 컷 파랑 ${r1},${b1}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
