// 영상 편집기 서버 서비스 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/db/store';
import { editorState, editorAction, editorFile, ttsAllowance } from '../services/editor-service';
import { syntheticTts } from '../render/tts';
import { releaseDenial } from '@/lib/http/release';

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-editor-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('editor@synthetic.test', 'synthetic-password'),
    other = s.signup('other@synthetic.test', 'synthetic-password');
  return {
    s,
    u,
    other,
    root,
    deps: { tts: syntheticTts() },
    done: async () => {
      s.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
const create = (over: Record<string, unknown> = {}) => ({
  action: 'create',
  templateId: 'narrated-scenes',
  title: '평일 점심',
  values: { brand: '샘플카페 하루' },
  groups: {
    beats: [
      { narration: '평일 점심은 짧죠. 5분이면 받아 가요.' },
      { narration: '라떼는 4,500원입니다.' },
    ],
  },
  ...over,
});

test('편집기는 본인 문서만 보여 준다(템플릿 목록은 10/27에 없앰, 템플릿 틀은 안에서만 씀)', async () => {
  const f = await setup();
  try {
    assert.equal('templates' in editorState(f.s, f.u.id, {}), false);
    const { doc } = (await editorAction(f.s, f.u.id, create(), f.deps)) as {
      doc: { meta: { id: string } };
    };
    assert.equal(editorState(f.s, f.u.id, {}).docs.length, 1);
    assert.equal(editorState(f.s, f.other.id, {}).docs.length, 0);
    assert.throws(() => editorState(f.s, f.other.id, { id: doc.meta.id }), /찾을 수 없/);
  } finally {
    await f.done();
  }
});

test('저장·복원·이름 바꾸기는 버전 확인을 거친다', async () => {
  const f = await setup();
  try {
    const { doc } = (await editorAction(f.s, f.u.id, create(), f.deps)) as {
      doc: { meta: { id: string }; doc: { scenes: { headline: string }[] } };
    };
    const id = doc.meta.id,
      changed = structuredClone(doc.doc);
    changed.scenes[0].headline = '5분 픽업';
    const saved = (await editorAction(
      f.s,
      f.u.id,
      { action: 'save', id, expectedVersion: 1, doc: changed, note: '편집' },
      f.deps
    )) as { doc: { meta: { version: number } } };
    assert.equal(saved.doc.meta.version, 2);
    await assert.rejects(
      () =>
        editorAction(f.s, f.u.id, { action: 'save', id, expectedVersion: 1, doc: changed }, f.deps),
      /먼저 수정/
    );
    const restored = (await editorAction(
      f.s,
      f.u.id,
      { action: 'restore', id, version: 1, expectedVersion: 2 },
      f.deps
    )) as { doc: { meta: { version: number }; doc: { scenes: { headline: string }[] } } };
    assert.equal(restored.doc.meta.version, 3);
    assert.equal(restored.doc.doc.scenes[0].headline, '');
    await editorAction(f.s, f.u.id, { action: 'rename', id, title: '점심 영상 v2' }, f.deps);
    assert.equal(editorState(f.s, f.u.id, { id }).doc!.meta.title, '점심 영상 v2');
  } finally {
    await f.done();
  }
});

test('사실 확인은 받은 브랜드 자료를 쓰고 장면과 값을 알려 준다', async () => {
  const f = await setup();
  try {
    const { doc } = (await editorAction(f.s, f.u.id, create(), f.deps)) as {
      doc: { meta: { id: string } };
    };
    const r = (await editorAction(
      f.s,
      f.u.id,
      { action: 'fact-check', id: doc.meta.id, material: '라떼 4,000원. 주문 후 5분 안에 픽업.' },
      f.deps
    )) as { findings: { scene: number; value: string }[] };
    assert(r.findings.some(x => x.scene === 1 && x.value === '4,500원'));
  } finally {
    await f.done();
  }
});

test('렌더는 확인과 현재 저장 버전이 있어야 하고, 내려받을 수 있는 파일을 기록한다 (D48, D70)', async () => {
  const f = await setup();
  try {
    const { doc } = (await editorAction(f.s, f.u.id, create(), f.deps)) as {
      doc: { meta: { id: string } };
    };
    const id = doc.meta.id;
    await assert.rejects(
      () =>
        editorAction(f.s, f.u.id, { action: 'render', id, version: 1, kind: 'preview' }, f.deps),
      /확인/
    );
    await assert.rejects(
      () =>
        editorAction(
          f.s,
          f.u.id,
          { action: 'render', id, version: 2, kind: 'preview', confirm: true },
          f.deps
        ),
      /저장본/
    );
    const r = (await editorAction(
      f.s,
      f.u.id,
      { action: 'render', id, version: 1, kind: 'preview', confirm: true },
      f.deps
    )) as { render: { id: string; version: number; kind: string; stale: boolean } };
    assert.equal(r.render.version, 1);
    assert.equal(r.render.kind, 'preview');
    assert.equal(r.render.stale, false);
    const file = editorFile(f.s, f.u.id, id, r.render.id, 'mp4');
    assert((await stat(file.path)).size > 0);
    assert.equal(file.type, 'video/mp4');
    assert.throws(() => editorFile(f.s, f.other.id, id, r.render.id, 'mp4'), /찾을 수 없/);
    assert.throws(() => editorFile(f.s, f.u.id, id, r.render.id, '../../etc' as never), /형식/);
    assert.equal(editorState(f.s, f.u.id, { id }).doc!.renders.length, 1);
  } finally {
    await f.done();
  }
});

test('유료 음성은 사용자별 하루 한도가 있고 합성 음성은 세지 않는다', async () => {
  const f = await setup();
  try {
    assert.equal(
      ttsAllowance(f.s, f.u.id, 'synthetic', 100000, { CORA_TTS_DAILY_CHARS: '10' }),
      true
    );
    assert.equal(ttsAllowance(f.s, f.u.id, 'openai', 8, { CORA_TTS_DAILY_CHARS: '10' }), true);
    assert.equal(
      ttsAllowance(f.s, f.u.id, 'openai', 5, { CORA_TTS_DAILY_CHARS: '10' }),
      false,
      '8 + 5 is over the 10-character day limit'
    );
  } finally {
    await f.done();
  }
});

test('첫 출시는 편집기 페이지와 목록의 동작만 연다', () => {
  assert.equal(releaseDenial('/video', 'GET', undefined, 'focused'), null);
  assert.equal(releaseDenial('/api/cora/video-editor', 'GET', undefined, 'focused'), null);
  for (const action of ['create', 'save', 'restore', 'rename', 'fact-check', 'render'])
    assert.equal(
      releaseDenial('/api/cora/video-editor', 'POST', { action }, 'focused'),
      null,
      action
    );
  assert.notEqual(
    releaseDenial('/api/cora/video-editor', 'POST', { action: 'delete-everything' }, 'focused'),
    null
  );
});

test('편집기 페이지는 예전 운영자 작업공간이 아니라 Cora 페이지다', async () => {
  const { isCoraPublicPath } = await import('@/lib/http/legacy-access');
  assert.equal(isCoraPublicPath('/video'), true);
});

test('새 영상은 가장 최근에 올린 음악을 음성 아래로 낮춰 깔고 시작하며, 음악을 끄면 깔지 않는다 (F043)', async () => {
  const f = await setup();
  try {
    const none = (await editorAction(f.s, f.u.id, create(), f.deps)) as {
      doc: { doc: { bgm?: unknown } };
    };
    assert.equal(none.doc.doc.bgm, undefined, 'no music uploaded yet');
    const { videoStore } = await import('@/features/video/services/db');
    videoStore().addAudio(f.u.id, {
      name: 'Old Loop',
      ext: 'wav',
      bytes: 10,
      license: 'CC0',
      source: 'test',
      duration: 20,
    });
    const latest = videoStore().addAudio(f.u.id, {
      name: 'New Loop',
      ext: 'mp3',
      bytes: 10,
      license: 'CC0',
      source: 'test',
      duration: 30,
    });
    const v = (await editorAction(f.s, f.u.id, create(), f.deps)) as {
      doc: { doc: { bgm?: { file: string; title: string; duck: boolean; volume: number } } };
    };
    assert.equal(v.doc.doc.bgm?.file, `${latest.id}.mp3`);
    assert.equal(v.doc.doc.bgm?.title, 'New Loop');
    assert.equal(v.doc.doc.bgm?.duck, true);
    assert(v.doc.doc.bgm!.volume < 0.5);
    const off = (await editorAction(f.s, f.u.id, create({ music: false }), f.deps)) as {
      doc: { doc: { bgm?: unknown } };
    };
    assert.equal(off.doc.doc.bgm, undefined);
    assert.equal(
      (
        (await editorAction(f.s, f.other.id, create(), f.deps)) as {
          doc: { doc: { bgm?: unknown } };
        }
      ).doc.doc.bgm,
      undefined,
      'another user never gets my music'
    );
  } finally {
    await f.done();
  }
});

test('렌더 전에 목소리를 골라 들어 볼 수 있고 미리 듣기는 하루 음성 한도에 포함된다 (F041)', async () => {
  const f = await setup();
  try {
    const { validateVideoDoc } = await import('../utils/scene-doc');
    const { doc } = (await editorAction(f.s, f.u.id, create(), f.deps)) as unknown as {
      doc: { meta: { id: string }; doc: Record<string, unknown> };
    };
    assert.deepEqual(validateVideoDoc({ ...doc.doc, voice: { name: 'nova', speed: 1.1 } }).voice, {
      name: 'nova',
      speed: 1.1,
    });
    for (const bad of [
      { name: 'robot', speed: 1 },
      { name: 'nova', speed: 2 },
    ])
      assert.throws(() => validateVideoDoc({ ...doc.doc, voice: bad }), /목소리|빠르기/);
    const calls: { text: string; voice?: string; speed?: number }[] = [];
    const paid = {
      id: 'openai' as const,
      synthesize: async (text: string, out: string, o: { voice?: string; speed?: number } = {}) => {
        calls.push({ text, ...o });
        return syntheticTts().synthesize(text, out);
      },
    };
    const r = (await editorAction(
      f.s,
      f.u.id,
      { action: 'voice-sample', id: doc.meta.id, voice: { name: 'coral', speed: 0.9 } },
      { tts: paid }
    )) as { sample: { text: string; voice: string; audio: string } };
    assert.equal(r.sample.text, '평일 점심은 짧죠.', 'the first narration sentence is read');
    assert.equal(r.sample.voice, 'coral');
    assert.match(r.sample.audio, /^data:audio\/wav;base64,UklGR/);
    assert.deepEqual(calls[0], { text: '평일 점심은 짧죠.', voice: 'coral', speed: 0.9 });
    // 음성 트랙(11/2): 장면 음성 패널은 그 장면 낭독 첫 문장을 보내 들어 본다(저장 전 글도).
    const one = (await editorAction(
      f.s,
      f.u.id,
      {
        action: 'voice-sample',
        id: doc.meta.id,
        voice: { name: 'nova', speed: 1.2 },
        text: '이 장면만 다른 목소리. 둘째 문장',
      },
      { tts: paid }
    )) as { sample: { text: string } };
    assert.equal(one.sample.text, '이 장면만 다른 목소리.');
    process.env.CORA_TTS_DAILY_CHARS = '12';
    try {
      await assert.rejects(
        () =>
          editorAction(
            f.s,
            f.u.id,
            { action: 'voice-sample', voice: { name: 'coral', speed: 1 } },
            { tts: paid }
          ),
        /글자 수/
      );
    } finally {
      delete process.env.CORA_TTS_DAILY_CHARS;
    }
    assert.equal(
      releaseDenial('/api/cora/video-editor', 'POST', { action: 'voice-sample' }, 'focused'),
      null
    );
    await assert.rejects(
      () =>
        editorAction(
          f.s,
          f.other.id,
          { action: 'voice-sample', id: doc.meta.id, voice: { name: 'coral', speed: 1 } },
          { tts: paid }
        ),
      /찾을 수 없/,
      '남의 문서 id로는 미리 듣기를 할 수 없다'
    );
  } finally {
    await f.done();
  }
});

test('렌더는 문서의 목소리와 속도로 내레이션을 읽는다 (F041)', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-voice-render-'));
  try {
    const { renderSceneVideo } = await import('../render/scene-video');
    const seen: { voice?: string; speed?: number }[] = [];
    const tts = {
      id: 'synthetic' as const,
      synthesize: async (t: string, out: string, o: { voice?: string; speed?: number } = {}) => {
        seen.push(o);
        return syntheticTts().synthesize(t, out);
      },
    };
    await renderSceneVideo(
      {
        ratio: '9:16',
        font: 'pretendard',
        brand: '샘플카페 하루',
        accent: '#205b4a',
        captionStyle: 'basic',
        transition: 'cut',
        voice: { name: 'sage', speed: 1.2 },
        scenes: [
          {
            id: 'a',
            headline: '점심',
            body: '',
            captions: [],
            narration: '평일 점심은 짧죠.',
            motion: 'none',
            seconds: 2,
          },
          {
            id: 'b',
            headline: '라떼',
            body: '',
            captions: [{ start: 0, end: 1, text: '라떼' }],
            narration: '',
            motion: 'none',
            seconds: 1,
          },
        ],
      },
      { dir, tts, preview: true }
    );
    assert.deepEqual(seen[0], { voice: 'sage', speed: 1.2 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('썸네일(11/2): 편집 중인 썸네일을 그려 주고, 결과 카드도 썸네일을 쓴다', async () => {
  const f = await setup();
  try {
    const sharp = (await import('sharp')).default;
    const { videoThumbnail } = await import('../services/editor-service');
    const { doc } = (await editorAction(f.s, f.u.id, create(), f.deps)) as unknown as {
      doc: { meta: { id: string; version: number }; doc: Record<string, unknown> };
    };
    const thumb = { kicker: '저장하고 봐야 하는', title: '평일 점심 / 5분 컷' };
    const r = (await editorAction(
      f.s,
      f.u.id,
      { action: 'thumbnail', id: doc.meta.id, thumbnail: thumb, width: 360 },
      f.deps
    )) as { image: string };
    assert.match(r.image, /^data:image\/jpeg;base64,/);
    const meta = await sharp(Buffer.from(r.image.split(',')[1], 'base64')).metadata();
    assert.equal(meta.width, 360);
    await assert.rejects(
      () =>
        editorAction(
          f.s,
          f.u.id,
          { action: 'thumbnail', id: doc.meta.id, thumbnail: { title: '' } },
          f.deps
        ),
      /썸네일 제목/
    );
    await editorAction(
      f.s,
      f.u.id,
      {
        action: 'save',
        id: doc.meta.id,
        expectedVersion: doc.meta.version,
        doc: { ...doc.doc, thumbnail: thumb },
      },
      f.deps
    );
    const card = await videoThumbnail(f.s, f.u.id, doc.meta.id);
    const px = await sharp(card)
      .extract({ left: 5, top: (await sharp(card).metadata()).height! - 5, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert.ok(px[0] < 40 && px[1] < 40, '썸네일의 어두운 아래(그라데이션)가 카드에 보인다');
  } finally {
    await f.done();
  }
});
