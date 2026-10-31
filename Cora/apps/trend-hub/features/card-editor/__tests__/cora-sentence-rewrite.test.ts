// D56·D61 문장 하나만 다시 쓰기: 선택을 문장 경계로 넓히고, 그 문장만 바꾸며, 다른 문장·카드는 그대로 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sentenceAt,
  parseSentence,
  applySentence,
  sentencePrompt,
} from '@/features/card-editor/utils/sentence-rewrite';

const body = '첫 문장입니다. 둘째 문장은 길어요! 셋째\n넷째 줄';
test('선택한 글자를 문장 경계(마침표·느낌표·줄바꿈)까지 넓힌다', () => {
  const i = body.indexOf('문장은');
  assert.equal(sentenceAt(body, i, i + 2).sentence, '둘째 문장은 길어요!');
  assert.equal(sentenceAt(body, 0, 2).sentence, '첫 문장입니다.');
  assert.equal(sentenceAt(body, body.indexOf('넷째'), body.length).sentence, '넷째 줄');
  assert.equal(sentenceAt(body, body.indexOf('셋째'), body.indexOf('셋째') + 1).sentence, '셋째');
});
test('바꾸기는 그 문장 자리만, 아래에 추가는 문장 뒤 새 줄 — 나머지 글자는 그대로', () => {
  const r = sentenceAt(body, body.indexOf('둘째'), body.indexOf('둘째') + 1);
  const replaced = applySentence(body, r.start, r.end, '바뀐 문장!', 'replace');
  assert.equal(replaced, '첫 문장입니다. 바뀐 문장! 셋째\n넷째 줄');
  assert.equal(
    applySentence(body, r.start, r.end, '더한 문장.', 'append'),
    '첫 문장입니다. 둘째 문장은 길어요!\n더한 문장. 셋째\n넷째 줄'
  );
});
test('응답은 한 문장만: 따옴표 제거, 첫 줄만, 비었거나 너무 길면 거절', () => {
  assert.equal(parseSentence('“새 문장이에요.”\n설명', '' + '둘째 문장'), '새 문장이에요.');
  assert.throws(() => parseSentence('   ', '원문'), /돌려주지 않았습니다/);
  assert.throws(() => parseSentence('가'.repeat(200), '원문'), /너무 깁니다/);
});
test('지시문에 다시 쓸 문장과 카드 전체를 자료로 넣는다', () => {
  const d = {
    brief: { brand: '시험 카페' },
    slides: [{ id: 'a', headline: '제목', body }],
    caption: '',
  } as never;
  const p = sentencePrompt(d, 0, 'body', '둘째 문장은 길어요!', '');
  assert.match(p, /<sentence>둘째 문장은 길어요!<\/sentence>/);
  assert.match(p, /시험 카페/);
  assert.match(p, /다른 문장은 쓰지 않는다/);
});
