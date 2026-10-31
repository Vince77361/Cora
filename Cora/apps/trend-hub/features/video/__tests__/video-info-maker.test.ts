// 영상 만들기 화면 정리(유비 10/27): 템플릿 탭 없애기(상태 응답에 템플릿 없음), 만들 때 자막 자리 고르기(숏폼은 아래 35% 밖).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/cora/store';
import { editorAction, editorState } from '../services/editor-service';
import { syntheticTts } from '../render/tts';
import { sampleShortsScript, validateShortsRequest } from '../utils/shorts-script';
import type { VideoDoc } from '../utils/scene-doc';

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-maker-'));
  const prev = process.env.CORA_DATA_DIR;
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('maker@synthetic.test', 'synthetic-password');
  return {
    s,
    u,
    deps: { tts: syntheticTts() },
    done: async () => {
      s.close();
      if (prev === undefined) delete process.env.CORA_DATA_DIR;
      else process.env.CORA_DATA_DIR = prev;
      await rm(root, { recursive: true, force: true });
    },
  };
}
type Created = { doc: { doc: VideoDoc } };

test('상태 응답에 템플릿 목록이 없다(템플릿으로 만들기 탭을 없앴다)', async () => {
  const f = await setup();
  try {
    assert.equal('templates' in editorState(f.s, f.u.id, {}), false);
  } finally {
    await f.done();
  }
});

test('만들 때 고른 자막 자리가 문서에 들어가고, 숏폼은 화면 위 65% 안으로 잘린다', async () => {
  const f = await setup();
  try {
    const script = sampleShortsScript(
      validateShortsRequest({
        type: 'info',
        topic: '벤치마크를 버린 이유',
        count: 4,
        material: '그중 27.6%가 다시 검토됐습니다.',
      })
    );
    const a = (await editorAction(
      f.s,
      f.u.id,
      { action: 'shorts-create', script, captionPos: { x: 0.5, y: 0.6 } },
      f.deps
    )) as unknown as Created;
    assert.deepEqual(a.doc.doc.captionPos, { x: 0.5, y: 0.6 });
    const b = (await editorAction(
      f.s,
      f.u.id,
      { action: 'shorts-create', script, captionPos: { x: 0.5, y: 0.82 } },
      f.deps
    )) as unknown as Created;
    assert.deepEqual(b.doc.doc.captionPos, { x: 0.5, y: 0.65 });
    const c = (await editorAction(
      f.s,
      f.u.id,
      { action: 'shorts-create', script },
      f.deps
    )) as unknown as Created;
    assert.equal(c.doc.doc.captionPos, undefined, '고르지 않으면 기본 자리');
  } finally {
    await f.done();
  }
});
