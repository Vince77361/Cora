// 매거진 카드: 첫 장은 꽉 찬 표지, 나머지는 검은 본문 카드. 줄은 띄어쓰기에서만 나눈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artwork } from '@/features/card-editor/services/artwork';
import { validateDesign } from '@/features/card-editor/services/library';

const draft = (slides: { headline: string; body: string; image?: string }[]): any => ({
  brief: { brand: 'Cafe Haru', accent: '#205b4a' },
  design: { ratio: '4:5', template: 'magazine', font: 'sans', textScale: 1 },
  slides,
});

test('매거진 표지는 브랜드 글자와 라벨을 그리고, 본문 카드는 검은 바탕에 쪽 번호를 단다', () => {
  const d = draft([
    { headline: '평일 점심', body: '원두 이야기' },
    { headline: '산미 대신 고소함', body: '중배전' },
  ]);
  const cover = artwork(d.slides[0], d, 0).svg,
    body = artwork(d.slides[1], d, 1).svg;
  assert.match(cover, /CAFE HARU/);
  assert.match(cover, /CARD NEWS/);
  assert.match(cover, /Pretendard/, '기본 고딕이면 프리텐다드로 그린다');
  assert.match(body, /fill="#0b0b0d"/);
  assert.match(body, /02 \/ 02/);
});

test('매거진 카드는 단어 중간에서 줄을 나누지 않고, 클릭 영역을 돌려준다', () => {
  const text = '12시부터 2시까지 라떼와 크루아상을 함께 주문하면 1,500원을 덜어 드려요.';
  const d = draft([
    { headline: '표지', body: '' },
    { headline: '점심시간 한정 세트', body: text },
  ]);
  const a = artwork(d.slides[1], d, 1);
  const rows = [...a.svg.matchAll(/fill="#a9a9b2"[^>]*>([^<]*)</g)].map(m => m[1]);
  assert(rows.length > 1);
  assert.equal(rows.join(' '), text);
  assert(a.regions.headline.h > 0 && a.regions.body.y > a.regions.headline.y);
  assert.equal(a.overflow, false);
});

test('매거진 서식은 기본 서식 목록에 있고 저장 검사를 통과한다', () => {
  assert.equal(
    validateDesign({ ratio: '4:5', template: 'magazine', font: 'sans', textScale: 1 }).template,
    'magazine'
  );
});

test('사진이 꽉 찬 매거진 표지도 저장 카드 영상의 장면 한도 안에 들고, 브라우저 장면 한도(800KB)는 그대로다', async () => {
  const sharp = (await import('sharp')).default;
  const { SAVED_FRAME_MAX } = await import('@/features/video/services/production-video');
  const { renderCardVideo } = await import('@/features/video/server');
  // 잡음 많은 사진: 실제 사진보다 압축이 안 되는 나쁜 경우
  const noise = Buffer.alloc(1024 * 1024 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = ((i * 2654435761) >>> 24) & 255;
  const img =
    'data:image/jpeg;base64,' +
    (
      await sharp(noise, { raw: { width: 1024, height: 1024, channels: 3 } })
        .blur(1.2)
        .jpeg({ quality: 85 })
        .toBuffer()
    ).toString('base64');
  const d = draft([{ headline: '평일 점심', body: '라떼', image: img }]);
  const frame =
    'data:image/png;base64,' +
    (
      await sharp(Buffer.from(artwork(d.slides[0], d, 0).svg), { density: 72 })
        .png()
        .toBuffer()
    ).toString('base64');
  assert(frame.length > 800000, '시험 사진이 충분히 무겁다');
  assert(frame.length < SAVED_FRAME_MAX, `표지 ${frame.length}자`);
  await assert.rejects(renderCardVideo('u', 'x', [frame, frame], 1), /PNG 장면 형식/);
});
