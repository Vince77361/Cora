// 결과 3열 카드의 그림: 영상은 렌더가 없으면 첫 장면을 겹쳐 그리고, 카드뉴스는 첫 장을 그린다. 다른 사용자는 볼 수 없다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { CoraStore } from '@/lib/db/store';
import { editorAction, videoThumbnail, videoLibrary } from '../services/editor-service';
import { syntheticTts } from '../render/tts';
import { cardThumbnail } from '@/features/card-editor/services/card-thumbnail';
import { validateDraft } from '@/features/card-editor/utils/model';

test('렌더 전 영상 그림은 480px JPEG, 다른 사용자는 볼 수 없고 요약에 MP4 없음', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-thumb-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('thumb@synthetic.test', 'synthetic-password'),
    other = s.signup('other-thumb@synthetic.test', 'synthetic-password');
  try {
    for (const templateId of ['narrated-scenes', 'tutorial-carousel']) {
      const { doc } = (await editorAction(
        s,
        u.id,
        {
          action: 'create',
          templateId,
          title: '그림 시험',
          values: { brand: '샘플카페', title: '가을 신메뉴', cta: '오늘 들러 주세요' },
          groups: {
            beats: [
              { headline: '가을 라떼', narration: '가을 라떼가 나왔어요.' },
              { headline: '원두', narration: '이틀 안에 볶았어요.' },
            ],
            steps: [
              { heading: '원두', description: '이틀 안에 볶은 원두' },
              { heading: '라떼', description: '우유와 함께' },
            ],
          },
        },
        { tts: syntheticTts() }
      )) as { doc: { meta: { id: string } } };
      const jpg = await videoThumbnail(s, u.id, doc.meta.id),
        meta = await sharp(jpg).metadata();
      assert.equal(meta.format, 'jpeg');
      assert.equal(meta.width, 480);
      await assert.rejects(videoThumbnail(s, other.id, doc.meta.id), /찾을 수 없/);
    }
    assert.ok(videoLibrary(s, u.id).every(v => v.final === null && v.scenes > 0));
  } finally {
    s.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('카드뉴스 그림은 첫 장 480px JPEG', async () => {
  const d = validateDraft({
    brief: {
      brand: '합성',
      audience: '',
      goal: '',
      material: '합성 자료 문장입니다.',
      sourceUrl: '',
      accent: '#205b4a',
    },
    idea: '',
    caption: '',
    slides: [
      { id: 'a', headline: '목요일 저녁 모임', body: '7시' },
      { id: 'b', headline: '둘', body: '' },
    ],
  });
  const meta = await sharp(await cardThumbnail('t:1', d)).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 480);
});
