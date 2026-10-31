// 매거진 모양(표지·본문) 장면: 배경만 움직이고 글자 층이 서서히 나타나며, 제목과 같은 자막은 두 번 그리지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { magazineLayout, magazineOverlayPng } from '../render/magazine';
import { validateVideoDoc, type VideoDoc, type VideoScene } from '../utils/scene-doc';
import { run, ffmpegBin } from '@/features/video/services/ffmpeg';

const scene = (o: Partial<VideoScene>): VideoScene => ({
  id: 's',
  headline: '',
  body: '',
  captions: [],
  narration: '',
  motion: 'zoom',
  seconds: 2,
  ...o,
});
const doc = (scenes: VideoScene[]): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: 'Cafe Haru',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  look: 'magazine',
  scenes,
});
const photo = async () =>
  'data:image/png;base64,' +
  (
    await sharp({ create: { width: 800, height: 800, channels: 3, background: '#3a6ea5' } })
      .png()
      .toBuffer()
  ).toString('base64');
/** 프레임 한 장에서 아주 밝은(글자) 픽셀 수. */
async function whiteInk(file: string, at: number, dir: string) {
  const out = path.join(dir, `w${at}.png`);
  await run(
    ffmpegBin(),
    ['-v', 'error', '-y', '-ss', String(at), '-i', file, '-frames:v', '1', out],
    { failMessage: 'frame' }
  );
  const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let i = 0; i < data.length; i += info.channels)
    if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) n++;
  return n;
}

test('매거진 모양과 표지 작은 라벨은 저장되고, 모르는 모양은 거절한다', () => {
  const v = validateVideoDoc(
    doc([
      scene({ id: 'a', tag: 'STORY | 점심', headline: '제목' }),
      scene({ id: 'b', headline: '둘' }),
    ])
  );
  assert.equal(v.look, 'magazine');
  assert.equal(v.scenes[0].tag, 'STORY | 점심');
  assert.throws(
    () => validateVideoDoc({ ...doc([scene({ id: 'a' }), scene({ id: 'b' })]), look: 'neon' }),
    /디자인 모양/
  );
  assert.equal(
    validateVideoDoc({ ...doc([scene({ id: 'a' }), scene({ id: 'b' })]), look: 'classic' }).look,
    undefined,
    '기본 모양은 따로 저장하지 않는다'
  );
});

test('첫 장면은 표지, 사진 있는 본문은 위쪽 칸, 사진 없는 본문은 칸 없이 그린다', async () => {
  const d = doc([scene({ id: 'a' }), scene({ id: 'b', image: await photo() }), scene({ id: 'c' })]);
  assert.equal(magazineLayout(d.scenes[0], d, 0).kind, 'cover');
  const body = magazineLayout(d.scenes[1], d, 1);
  assert.equal(body.kind, 'body');
  assert.equal(body.panel!.y, 0);
  assert(body.panel!.h > 900 && body.panel!.h < 1100, '세로 화면에서 위쪽 약 52%');
  assert.equal(magazineLayout(d.scenes[2], d, 2).panel, null);
  const ov = await sharp(
    await magazineOverlayPng({ ...d.scenes[0], headline: '평일 점심' }, d, 0)
  ).stats();
  assert(ov.channels[3].min === 0, '글자 층은 투명 바탕');
});

test('렌더하면 글자 층이 서서히 나타나고, 제목과 같은 자막은 그리지 않는다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-mag-'));
  try {
    const d = doc([
      scene({
        id: 'a',
        headline: '평일 점심',
        captions: [{ start: 0, end: 2, text: '평일 점심' }],
        image: await photo(),
      }),
      scene({
        id: 'b',
        headline: '라떼',
        body: '오늘의 원두',
        captions: [{ start: 0, end: 2, text: '다른 자막' }],
      }),
    ]);
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    const early = await whiteInk(r.file, 0.03, dir),
      later = await whiteInk(r.file, 1.2, dir);
    assert(later > early + 200, `글자가 나중에 더 보인다: 처음 ${early}, 1.2초 ${later}`);
    const files = await readdir(dir);
    assert(!files.some(f => f.startsWith('cap-0-')), '제목과 같은 자막은 그림을 만들지 않는다');
    assert(
      files.some(f => f.startsWith('cap-1-')),
      '다른 자막은 그린다'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
