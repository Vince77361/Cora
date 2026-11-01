// 11/2 사용자: 썸네일과 영상 내용은 별개. 썸네일 사진을 따로 만들고, 아래 그라데이션은 썸네일에만.
// 썸네일은 영상 맨 앞에 넣지 않는다(인스타는 cover_url로 표지를 따로 붙인다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { validateShortsScript, shortsPrompt, validateShortsRequest } from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';
import { validateVideoDoc } from '../utils/scene-doc';
import { thumbnailImage } from '../services/thumbnail';
import { validateInstagramInput } from '@/features/publishing/services/instagram';

const reel = (extra: Record<string, unknown> = {}) =>
  validateShortsScript(
    JSON.stringify({
      type: 'reel',
      kicker: '저장하고 봐야 하는',
      title: '흔하지 않은 / 롱슬리브 / 4개',
      visual_style: 'street fashion photo',
      cover_image_prompt: 'woman in a striped long sleeve, full body, autumn street',
      scenes: [
        '무지 롱슬리브, 아직도 입어?',
        '크롭 기장은 허리를 살린다.',
        '저장해 두고 꺼내 봐.',
      ].map(narration => ({ narration, image_prompt: 'outfit photo', image_prompt_2: 'detail' })),
      facts: [],
      ...extra,
    }),
    { count: 3, type: 'reel' }
  );

test('지시문: 사진 릴스는 썸네일 전용 사진 프롬프트(cover_image_prompt)를 따로 쓴다', () => {
  const p = shortsPrompt(validateShortsRequest({ topic: '가을 롱슬리브', count: 5, type: 'reel' }));
  assert.match(p, /cover_image_prompt/);
  assert.match(p, /썸네일/);
});

test('대본은 썸네일 사진 프롬프트를 받아 두고, 영상 문서 썸네일에 넘긴다', () => {
  const s = reel();
  assert.equal(s.coverImagePrompt, 'woman in a striped long sleeve, full body, autumn street');
  const d = shortsDoc(s, { brand: '', accent: '#205b4a' });
  assert.deepEqual(d.thumbnail, {
    kicker: '저장하고 봐야 하는',
    title: '흔하지 않은 / 롱슬리브 / 4개',
    prompt: 'woman in a striped long sleeve, full body, autumn street',
  });
});

test('썸네일 검사: 말머리 18자·제목 60자·사진 형식', () => {
  const d = shortsDoc(reel(), { brand: '', accent: '#205b4a' });
  assert.equal(validateVideoDoc(d).thumbnail?.title, '흔하지 않은 / 롱슬리브 / 4개');
  assert.throws(
    () => validateVideoDoc({ ...d, thumbnail: { ...d.thumbnail!, kicker: '가'.repeat(19) } }),
    /썸네일 말머리/
  );
  assert.throws(
    () => validateVideoDoc({ ...d, thumbnail: { ...d.thumbnail!, image: 'http://x/a.jpg' } }),
    /썸네일 사진/
  );
  assert.throws(() => validateVideoDoc({ ...d, thumbnail: { title: '' } }), /썸네일 제목/);
});

test('썸네일 그림: 사진 꽉 채움, 위는 사진색 그대로, 아래는 그라데이션으로 어둡게, 영상 크기', async () => {
  const red = await sharp({
    create: { width: 400, height: 700, channels: 3, background: { r: 220, g: 40, b: 40 } },
  })
    .jpeg()
    .toBuffer();
  const d = shortsDoc(reel(), { brand: '', accent: '#205b4a' });
  d.thumbnail!.image = 'data:image/jpeg;base64,' + red.toString('base64');
  const jpg = await thumbnailImage(d);
  const meta = await sharp(jpg).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
  const px = async (x: number, y: number) => [
    ...(await sharp(jpg).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer()),
  ];
  const top = await px(540, 100),
    bottom = await px(1000, 1900);
  assert.ok(top[0] > 190 && top[1] < 80, String(top));
  assert.ok(bottom[0] < 90, String(bottom));
  const small = await sharp(await thumbnailImage(d, 480)).metadata();
  assert.equal(small.width, 480);
});

test('썸네일이 없으면 만들 수 없다고 알린다', async () => {
  const d = shortsDoc(reel(), { brand: '', accent: '#205b4a' });
  delete d.thumbnail;
  await assert.rejects(() => thumbnailImage(d), /썸네일/);
});

test('인스타 릴스 표지: cover_url은 공개 HTTPS 이미지 주소만', () => {
  const base = {
    igUserId: '123',
    caption: '',
    imageUrls: [],
    videoUrl: 'https://cdn.example.com/a.mp4',
  };
  assert.equal(
    validateInstagramInput({ ...base, coverUrl: 'https://cdn.example.com/a.jpg' }).coverUrl,
    'https://cdn.example.com/a.jpg'
  );
  assert.throws(
    () => validateInstagramInput({ ...base, coverUrl: 'http://127.0.0.1/a.jpg' }),
    /표지/
  );
});
