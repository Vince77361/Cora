// 다른 비율로 다시 만들기: 요소는 픽셀 크기·중심을 지키고 안 들어가면 줄인다. 복사본은 새 문서, 원본은 그대로, 새 비율로 렌더된다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CoraStore } from '@/lib/cora/store';
import { editorAction, editorState } from '../services/editor-service';
import { syntheticTts } from '../render/tts';
import { reframeLayer, reframeDoc, FRAME_SIZES } from '../utils/reframe';
import type { SceneLayer } from '../utils/scene-doc';

const text = (o: Partial<SceneLayer> = {}): SceneLayer =>
  ({
    id: 't',
    kind: 'text',
    text: '오늘만 20% 할인',
    size: 60,
    weight: 700,
    color: '#ffffff',
    align: 'center',
    lineHeight: 1.2,
    letterSpacing: 0,
    start: 0,
    end: 2,
    x: 0.1,
    y: 0.1,
    w: 0.8,
    anim: 'none',
    ...o,
  }) as SceneLayer;
test('9:16 → 1:1: 글자 상자 픽셀 폭과 중심을 지킨다', () => {
  const l = reframeLayer(text(), '9:16', '1:1') as Extract<SceneLayer, { kind: 'text' }>;
  assert.equal(l.w, 0.8);
  assert.equal(l.x, 0.1);
  assert.equal(l.size, 60);
  const a = FRAME_SIZES['9:16'],
    b = FRAME_SIZES['1:1'],
    h = 60 * 1.2 * 1.2,
    cy0 = (0.1 * a.height + h / 2) / a.height,
    cy1 = (l.y * b.height + h / 2) / b.height;
  assert.ok(Math.abs(cy0 - cy1) < 0.001);
});
test('9:16 → 16:9: 높은 사진은 화면 높이에 맞춰 줄이고 화면 안에 둔다', () => {
  const img = {
    id: 'p',
    kind: 'image',
    src: 'x',
    h: 0.8,
    radius: 0,
    start: 0,
    end: 2,
    x: 0.2,
    y: 0.1,
    w: 0.6,
    anim: 'fade',
  } as SceneLayer;
  const l = reframeLayer(img, '9:16', '16:9') as Extract<SceneLayer, { kind: 'image' }>,
    b = FRAME_SIZES['16:9'];
  assert.ok(l.h * b.height <= b.height * 0.96 + 1);
  assert.ok(l.y >= 0 && l.y + l.h <= 1.0001);
  assert.ok(l.x >= 0 && l.x + l.w <= 1.0001);
  // 가로세로 비율(픽셀)은 그대로
  const a = FRAME_SIZES['9:16'];
  assert.ok(
    Math.abs(
      (img.w * a.width) / ((img as { h: number }).h * a.height) - (l.w * b.width) / (l.h * b.height)
    ) < 0.01
  );
});
test('같은 비율은 거절', () => {
  assert.throws(() => reframeDoc({ ratio: '9:16', scenes: [] } as never, '9:16'), /같은 비율/);
});

test('복사본은 새 문서·새 비율, 원본은 그대로, 저장본 기준, 새 비율로 렌더된다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-reframe-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('reframe@synthetic.test', 'synthetic-password'),
    deps = { tts: syntheticTts() };
  try {
    const { doc } = (await editorAction(
      s,
      u.id,
      {
        action: 'create',
        templateId: 'narrated-scenes',
        title: '가을 쇼츠',
        values: { brand: '샘플카페' },
        groups: {
          beats: [
            { headline: '가을 라떼', narration: '가을 라떼가 나왔어요.' },
            { headline: '원두', narration: '이틀 안에 볶았어요.' },
          ],
        },
      },
      deps
    )) as { doc: { meta: { id: string; version: number }; doc: { ratio: string } } };
    await assert.rejects(
      editorAction(
        s,
        u.id,
        { action: 'copy-ratio', id: doc.meta.id, version: doc.meta.version + 1, ratio: '1:1' },
        deps
      ),
      /저장본 v1 기준/
    );
    const r = (await editorAction(
      s,
      u.id,
      { action: 'copy-ratio', id: doc.meta.id, version: doc.meta.version, ratio: '1:1' },
      deps
    )) as {
      doc: { meta: { id: string; title: string }; doc: { ratio: string; scenes: unknown[] } };
    };
    assert.notEqual(r.doc.meta.id, doc.meta.id);
    assert.equal(r.doc.doc.ratio, '1:1');
    assert.equal(r.doc.meta.title, '가을 쇼츠 · 1:1');
    assert.equal(editorState(s, u.id, { id: doc.meta.id }).doc!.doc.ratio, doc.doc.ratio);
    assert.equal(editorState(s, u.id, {}).docs.length, 2);
    const out = (await editorAction(
      s,
      u.id,
      { action: 'render', id: r.doc.meta.id, version: 1, kind: 'final', confirm: true },
      deps
    )) as { render: { id: string } };
    const st = editorState(s, u.id, { id: r.doc.meta.id }).doc!,
      dir = (st.renders as unknown as { id: string }[]).find(x => x.id === out.render.id);
    assert.ok(dir);
    const files = spawnSync('find', [root, '-name', 'video.mp4'], { encoding: 'utf8' })
      .stdout.trim()
      .split('\n')
      .filter(Boolean);
    const dims = files.map(f =>
      spawnSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height',
          '-of',
          'csv=p=0',
          f,
        ],
        { encoding: 'utf8' }
      ).stdout.trim()
    );
    assert.ok(dims.includes('1080,1080'), dims.join(' '));
  } finally {
    s.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('가로 화면 본문: 사진은 오른쪽 절반 전체 높이, 자막은 사진 칸 가운데, 세로 화면은 예전 그대로', async () => {
  const { magazineLayout, landscapeTextWidth } = await import('../render/magazine');
  const scene = {
    id: 's',
    headline: '제목',
    body: '본문',
    image: 'data:image/png;base64,AAAA',
    captions: [],
    narration: '',
    motion: 'none',
    seconds: 3,
  } as never;
  const wide = magazineLayout(scene, { ratio: '16:9' } as never, 1);
  assert.deepEqual(wide.panel, { x: 960, y: 0, w: 960, h: 1080 });
  assert.equal(wide.captionX, 1440);
  assert.equal(landscapeTextWidth(1920, 115, wide.panel), 960 - 230);
  const tall = magazineLayout(scene, { ratio: '9:16' } as never, 1);
  assert.equal(tall.panel!.x, 0);
  assert.equal(tall.panel!.w, 1080);
  assert.equal(tall.captionX, undefined);
  assert.equal(magazineLayout(scene, { ratio: '1:1' } as never, 1).panel!.w, 1080);
});
