// D59 저장 상태 줄, D60 'v1(AI 초안)로 되돌리기'와 되돌린 저장본 = v1 저장본.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { validateDraft } from '@/features/card-editor/utils/model';
import {
  listRevisions,
  restoreRevision,
  restoreLabel,
} from '@/features/card-editor/utils/revisions';
import { saveStatus, changedParts } from '@/features/card-editor/utils/save-status';

const draft = (h: string, origin = 'llmgw') =>
  validateDraft({
    brief: {
      brand: '합성',
      audience: '',
      goal: '',
      material: '합성 자료 문장입니다.',
      sourceUrl: '',
      accent: '#205b4a',
    },
    idea: '',
    caption: '캡션',
    origin,
    slides: [
      { id: 'a', headline: h, body: '본문' },
      { id: 'b', headline: '둘', body: '본문2' },
    ],
  });

test('저장됨 시각·판은 저장본에서만, 고치면 저장 안 됨(변경 n곳)', () => {
  const d = draft('하나'),
    p = { version: 3, updatedAt: '2026-10-20T07:39:00.000Z' };
  assert.equal(saveStatus(d, JSON.stringify(d), p).text, '저장됨 16:39 · v3');
  const e = {
    ...d,
    caption: '새 캡션',
    slides: [{ ...d.slides[0], headline: '바뀜' }, d.slides[1]],
  };
  assert.equal(changedParts(d, e), 2);
  assert.equal(saveStatus(e, JSON.stringify(d), p).text, '저장 안 됨(변경 2곳)');
  assert.equal(saveStatus(d, '', null).text, '저장 안 됨(새 작업)');
});
test('v1(AI 초안)로 되돌리기: 버튼에 대상 판과 종류, 되돌려 저장하면 slides가 v1과 같다', () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('restore@synthetic.test', 'synthetic-password');
  try {
    const p1 = s.save(u.id, draft('처음'))!;
    const p2 = s.save(u.id, draft('고친 제목'), p1.id, 1)!;
    const list = listRevisions(s, u.id, p1.id),
      v1 = list.find(r => r.version === 1)!;
    assert.equal(restoreLabel(v1), 'v1(AI 초안)로 되돌리기');
    assert.equal(list.find(r => r.version === 2)!.kind, '수정본');
    const { draft: back } = restoreRevision(s, u.id, p1.id, 1, p2.version);
    const p3 = s.save(u.id, back, p1.id, p2.version)!;
    assert.equal(p3.version, 3);
    assert.deepEqual(p3.slides, p1.slides);
  } finally {
    s.close();
  }
});
