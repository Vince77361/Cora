// 긴 영상 자르기 편집(교수님 10/26): 롱폼 제한 없음(숏폼은 그대로), 앞·뒤 자르기, 원본 영상으로 시작(전에 올린 영상·Cora에서 만든 영상), 원본 소리, '영상만' 모양.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CoraStore } from '@/lib/db/store';
import { releaseDenial } from '@/lib/http/release';
import { importFileAsSource } from '@/features/video/services/clips';
import { validateVideoDoc, docLimits, type VideoDoc } from '../utils/scene-doc';
import { cutAtPlayhead, splitScene } from '../utils/editing';
import { removeScene, resizeScene } from '../utils/timeline';
import { videoDocFromSource, ratioFor } from '../utils/source-edit';
import { sceneFrameSvg } from '../render/scene-frame';
import { editorAction } from '../services/editor-service';
import { syntheticTts } from '../render/tts';

const SRC = '11111111-2222-4333-8444-555555555555';
const longDoc = (seconds = 600): VideoDoc => ({
  ratio: '16:9',
  font: 'pretendard',
  brand: 'b',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  look: 'plain',
  scenes: [
    {
      id: 'c1',
      headline: '',
      body: '',
      narration: '',
      captions: Array.from({ length: 30 }, (_, k) => ({
        start: k * 10,
        end: k * 10 + 5,
        text: `자막 ${k + 1}`,
      })),
      motion: 'none',
      seconds,
      video: { source: SRC, start: 0, end: seconds },
    },
  ],
});

test('롱폼은 제한 없음(장면·클립 몇 분, 장면 1개, 자막 수십 개), 숏폼은 그대로', () => {
  const d = validateVideoDoc(longDoc());
  assert.equal(d.scenes[0].seconds, 600);
  assert.equal(d.scenes[0].captions.length, 30);
  assert.deepEqual(docLimits({ format: 'short' }), {
    sceneSeconds: 30,
    scenes: 20,
    clipSeconds: 60,
    captions: 20,
  });
  assert.throws(
    () => validateVideoDoc({ ...longDoc(40), format: 'short' }),
    /장면은 2~20개|길이는 1~30초/
  );
  assert.equal(
    resizeScene(longDoc(), 0, 1200).doc.scenes[0].seconds,
    1200,
    '롱폼은 30초에 막히지 않는다'
  );
  const short = {
    ...longDoc(20),
    format: 'short' as const,
    scenes: [
      { ...longDoc(20).scenes[0], captions: [] },
      { ...longDoc(20).scenes[0], id: 'c2', captions: [] },
    ],
  };
  assert.equal(resizeScene(short, 0, 50).doc.scenes[0].seconds, 30, '숏폼은 30초까지');
  assert.equal(removeScene(longDoc(), 0), null, '마지막 한 장면은 남긴다');
  assert.equal(
    removeScene(splitScene(longDoc(), 0, 100, 'c2'), 0)!.scenes.length,
    1,
    '롱폼은 1장까지 지울 수 있다'
  );
});

test('앞·뒤 자르기(Q·W): 재생 위치 앞/뒤를 지우고 붙이며, 클립 구간·자막도 같이', () => {
  const before = cutAtPlayhead(longDoc(), 0, 120, 'before', 'c2');
  assert.equal(before.scenes.length, 1);
  assert.equal(before.scenes[0].seconds, 480);
  assert.deepEqual(before.scenes[0].video, { source: SRC, start: 120, end: 600 });
  assert.equal(before.scenes[0].captions[0].start, 0);
  assert.equal(before.scenes[0].captions[0].text, '자막 13');
  const after = cutAtPlayhead(longDoc(), 0, 120, 'after', 'c2');
  assert.equal(after.scenes[0].seconds, 120);
  assert.deepEqual(after.scenes[0].video, { source: SRC, start: 0, end: 120 });
  // 가운데 구간 지우기: 나누기 두 번 + 가운데 지우기 → 남은 두 구간이 붙는다
  const a = splitScene(splitScene(longDoc(), 0, 100, 'c2'), 1, 50, 'c3');
  const b = removeScene(a, 1)!;
  assert.deepEqual(
    b.scenes.map(x => [x.video!.start, x.video!.end]),
    [
      [0, 100],
      [150, 600],
    ]
  );
  assert.throws(() => cutAtPlayhead(longDoc(), 0, 0.5, 'before', 'c2'), /나눌 위치/);
});

test('원본 영상으로 시작: 화면 비율, 원본 자막(SRT)을 자막으로, 영상만 모양·바로 넘어가기', () => {
  assert.equal(ratioFor(1920, 1080), '16:9');
  assert.equal(ratioFor(1080, 1920), '9:16');
  assert.equal(ratioFor(1080, 1080), '1:1');
  const d = videoDocFromSource(
    {
      id: SRC,
      duration: 754.32,
      width: 1920,
      height: 1080,
      srt: [
        { start: 1, end: 3, text: ' 안녕하세요 ' },
        { start: 2, end: 4, text: '겹침' },
        { start: 800, end: 801, text: '밖' },
      ],
    },
    { brand: '', accent: '#205b4a' }
  );
  assert.equal(d.ratio, '16:9');
  assert.equal(d.look, 'plain');
  assert.equal(d.transition, 'cut');
  assert.equal(d.format, undefined);
  assert.equal(d.scenes[0].seconds, 754.32);
  assert.deepEqual(d.scenes[0].video, { source: SRC, start: 0, end: 754.32 });
  assert.deepEqual(d.scenes[0].captions, [{ start: 1, end: 3, text: '안녕하세요' }]);
});

test("'영상만' 모양은 영상 위에 브랜드·그늘을 그리지 않는다", () => {
  const d = validateVideoDoc({
    ...longDoc(10),
    brand: '브랜드이름',
    scenes: [{ ...longDoc(10).scenes[0], captions: [] }],
  });
  const plain = sceneFrameSvg(d.scenes[0], d, { overlay: true }),
    classic = sceneFrameSvg(d.scenes[0], { ...d, look: undefined }, { overlay: true });
  assert.ok(!plain.includes('url(#shade)'));
  // 11/2: 기본 디자인도 그늘(그라데이션)은 그리지 않고 브랜드 글자만 남는다.
  assert.ok(!classic.includes('url(#shade)'));
  assert.ok(plain.length < classic.length);
});

test('편집기: 올린 영상으로 시작해 앞을 자르고 40초 장면을 원본 소리와 함께 렌더하고, 만든 영상을 다시 원본으로 들인다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-long-'));
  const prev = process.env.CORA_DATA_DIR;
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('long@synthetic.test', 'synthetic-password');
  try {
    const file = path.join(root, 'talk.mp4');
    spawnSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x180:rate=15:duration=45',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=45',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      file,
    ]);
    const src = await importFileAsSource(u.id, file, 'talk.mp4');
    assert.ok(src.duration > 44 && src.hasAudio);
    const deps = { tts: syntheticTts() };
    const c = (await editorAction(
      s,
      u.id,
      { action: 'video-create', sourceId: src.id },
      deps
    )) as unknown as {
      doc: { meta: { id: string; version: number; title: string }; doc: VideoDoc };
    };
    assert.equal(c.doc.meta.title, 'talk');
    assert.equal(c.doc.doc.scenes.length, 1);
    assert.ok(c.doc.doc.scenes[0].seconds > 44);
    const cut = cutAtPlayhead(c.doc.doc, 0, 5, 'before', 'c2');
    const saved = (await editorAction(
      s,
      u.id,
      { action: 'save', id: c.doc.meta.id, expectedVersion: 1, doc: cut, note: '앞 자르기' },
      deps
    )) as unknown as { doc: { meta: { version: number } } };
    const r = (await editorAction(
      s,
      u.id,
      {
        action: 'render',
        id: c.doc.meta.id,
        version: saved.doc.meta.version,
        kind: 'final',
        confirm: true,
      },
      deps
    )) as unknown as { render: { id: string; seconds: number } };
    assert.ok(r.render.seconds > 39, '40초 장면이 렌더된다');
    const mp4 = path.join(root, 'out-check.wav');
    const files = spawnSync('find', [root, '-name', 'video.mp4'])
      .stdout.toString()
      .trim()
      .split('\n')
      .filter(Boolean);
    assert.ok(files.length);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', files[0], '-t', '5', '-vn', mp4]);
    const vol = spawnSync('ffmpeg', [
      '-i',
      mp4,
      '-af',
      'volumedetect',
      '-f',
      'null',
      '-',
    ]).stderr.toString();
    const mean = Number(/mean_volume: (-?[\d.]+) dB/.exec(vol)?.[1]);
    assert.ok(mean > -40, `원본 소리가 들어 있다(평균 ${mean}dB)`);
    const back = (await editorAction(
      s,
      u.id,
      { action: 'render-to-source', id: c.doc.meta.id, renderId: r.render.id },
      deps
    )) as unknown as { source: { id: string; duration: number } };
    assert.ok(back.source.duration > 39);
    assert.equal(
      releaseDenial('/api/cora/video-editor', 'POST', { action: 'video-create' }, 'focused'),
      null
    );
    assert.equal(
      releaseDenial('/api/cora/video-editor', 'POST', { action: 'render-to-source' }, 'focused'),
      null
    );
  } finally {
    s.close();
    if (prev === undefined) delete process.env.CORA_DATA_DIR;
    else process.env.CORA_DATA_DIR = prev;
    await rm(root, { recursive: true, force: true });
  }
});
