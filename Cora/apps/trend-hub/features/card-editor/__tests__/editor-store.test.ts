import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ideasFor, outline, sampleBrief, type Draft } from '@/features/card-editor/utils/model';
import { pushHistory } from '@/features/card-editor/utils/history';
import { createEditorStore } from '@/features/card-editor/store/editor-store';

const base = () => outline(sampleBrief, ideasFor(sampleBrief)[0]);
const edit = (d: Draft, text: string): Draft => ({ ...d, caption: text });

function fixture() {
  let t = 1_000_000;
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const store = createEditorStore(clock.now);
  return { store, clock };
}

test('pushHistory는 600ms 안의 연속 입력을 한 기록으로 묶고, 처음 입력이나 오래 쉰 뒤에는 새 기록을 만든다', () => {
  const d0 = base(),
    d1 = edit(d0, 'a');
  const first = pushHistory({ past: [], future: [d1] }, d0, 1000, 0);
  assert.deepEqual(first.past, [d0]);
  assert.deepEqual(first.future, []);
  const grouped = pushHistory(first, d1, 1300, 1000);
  assert.deepEqual(grouped.past, [d0]);
  const split = pushHistory(first, d1, 1700, 1000);
  assert.deepEqual(split.past, [d0, d1]);
});

test('기록은 최대 50개만 남긴다', () => {
  let h = { past: [] as Draft[], future: [] as Draft[] };
  const d = base();
  for (let i = 0; i < 60; i++) h = pushHistory(h, edit(d, String(i)), i * 1000, -1000);
  assert.equal(h.past.length, 50);
  assert.equal(h.past[0].caption, '10');
});

test('연속 입력은 한 번의 실행 취소로 되돌아간다', () => {
  const { store, clock } = fixture();
  const d0 = base();
  store.getState().open('p1', d0, JSON.stringify(d0));
  for (const text of ['a', 'ab', 'abc']) {
    store.getState().setDraft(edit(d0, text));
    clock.advance(200);
  }
  assert.equal(store.getState().history.past.length, 1);
  store.getState().undo();
  assert.equal(store.getState().draft, d0);
  assert.equal(store.getState().history.past.length, 0);
  assert.equal(store.getState().history.future.length, 1);
  store.getState().redo();
  assert.equal(store.getState().draft?.caption, 'abc');
});

test('600ms 넘게 쉬고 입력하면 따로 되돌릴 수 있다', () => {
  const { store, clock } = fixture();
  const d0 = base();
  store.getState().open('p1', d0, JSON.stringify(d0));
  store.getState().setDraft(edit(d0, 'a'));
  clock.advance(1000);
  store.getState().setDraft(edit(d0, 'ab'));
  assert.equal(store.getState().history.past.length, 2);
  store.getState().undo();
  assert.equal(store.getState().draft?.caption, 'a');
});

test('다른 프로젝트를 열면 기록이 비워진다', () => {
  const { store, clock } = fixture();
  const d0 = base();
  store.getState().open('p1', d0, JSON.stringify(d0));
  store.getState().setDraft(edit(d0, 'a'));
  clock.advance(1000);
  store.getState().setDraft(edit(d0, 'ab'));
  assert.ok(store.getState().history.past.length > 0);
  const other = edit(d0, 'other');
  store.getState().open('p2', other, JSON.stringify(other));
  assert.deepEqual(store.getState().history, { past: [], future: [] });
  assert.equal(store.getState().draft, other);
  assert.equal(store.getState().dirty, false);
});

test('실행 취소 뒤 새 입력은 다시 실행을 지운다', () => {
  const { store, clock } = fixture();
  const d0 = base();
  store.getState().open('p1', d0, JSON.stringify(d0));
  store.getState().setDraft(edit(d0, 'a'));
  clock.advance(1000);
  store.getState().undo();
  assert.equal(store.getState().history.future.length, 1);
  clock.advance(1000);
  store.getState().setDraft(edit(d0, 'z'));
  assert.equal(store.getState().history.future.length, 0);
});

test('카드를 삭제해도 선택 번호가 범위를 넘지 않는다', () => {
  const { store, clock } = fixture();
  const d0 = base();
  store.getState().open('p1', d0, JSON.stringify(d0));
  const last = d0.slides.length - 1;
  store.getState().select(last);
  clock.advance(1000);
  store.getState().setDraft({ ...d0, slides: d0.slides.slice(0, 2) });
  assert.equal(store.getState().selected, 1);
  store.getState().undo();
  assert.equal(store.getState().selected, 1);
  store.getState().select(99);
  assert.equal(store.getState().selected, d0.slides.length - 1);
  store.getState().select(-3);
  assert.equal(store.getState().selected, 0);
});

test('patchSlide는 한 카드만 바꾸고, 저장한 값과 같아지면 dirty가 꺼진다', () => {
  const { store } = fixture();
  const d0 = base();
  store.getState().open('p1', d0, JSON.stringify(d0));
  store.getState().patchSlide(1, { headline: '새 제목' });
  assert.equal(store.getState().draft?.slides[1].headline, '새 제목');
  assert.equal(store.getState().draft?.slides[0], d0.slides[0]);
  assert.equal(store.getState().dirty, true);
  store.getState().markSaved(JSON.stringify(store.getState().draft));
  assert.equal(store.getState().dirty, false);
});
