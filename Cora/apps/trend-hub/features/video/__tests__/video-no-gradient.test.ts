// 11/2 사용자: 모양-디자인의 그라데이션은 싹 뺀다(디자인은 그대로 두고). 그라데이션은 썸네일에만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVideoDoc, type VideoDoc, type VideoScene } from '../utils/scene-doc';
import { sceneFrameSvg } from '../render/scene-frame';
import { sceneLayers } from '../services/layers';
import { coverLayers } from '../services/shorts-ai';

const PHOTO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const scene = (o: Partial<VideoScene> = {}): VideoScene => ({
  id: 's' + Math.random().toString(36).slice(2, 8),
  headline: '가을 롱슬리브',
  body: '흔하지 않은 네 가지',
  captions: [{ start: 0, end: 2, text: '자막' }],
  narration: '',
  motion: 'none',
  seconds: 3,
  ...o,
});
const doc = (look: VideoDoc['look'], scenes: VideoScene[]): VideoDoc =>
  validateVideoDoc({
    ratio: '9:16',
    font: 'pretendard',
    brand: '무드웨어',
    accent: '#205b4a',
    captionStyle: 'basic',
    transition: 'cut',
    ...(look ? { look } : {}),
    scenes,
  });
const GRADIENT = /Gradient/;

for (const look of [undefined, 'magazine', 'reel', 'board', 'plain'] as const)
  test(`'${look ?? 'classic'}' 디자인 장면에는 그라데이션이 없다(사진 있음·없음, 표지·본문)`, () => {
    const d = doc(look, [
      scene({ image: PHOTO }),
      scene({ image: PHOTO }),
      scene(),
      scene({ image: PHOTO, layers: coverLayers('말머리', '제목 / 둘째 줄', 3) }),
    ]);
    d.scenes.forEach((sc, i) => {
      for (const overlay of [true, false])
        assert.doesNotMatch(
          sceneFrameSvg(sc, d, { overlay, photo: PHOTO }),
          GRADIENT,
          `${i} ${overlay}`
        );
      const lay = sceneLayers(d, i);
      assert.doesNotMatch(lay.background ?? '', GRADIENT, `${i} background`);
      assert.doesNotMatch(lay.overlay ?? '', GRADIENT, `${i} overlay`);
    });
  });
