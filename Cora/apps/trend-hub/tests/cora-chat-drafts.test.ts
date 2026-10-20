// D114 답변 속 초안 문장 뽑기와 빠른 질문 세 개(입력칸만 채움).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {draftsIn,QUICK_QUESTIONS} from '../lib/cora/chat-drafts';
test('따옴표로 묶인 초안 문장만 순서대로, 짧은 말과 중복은 뺀다',()=>{
 assert.deepEqual(draftsIn('이렇게 써 보세요. “목요일 저녁, 책 한 권과 함께 쉬어 가요.” 또는 "퇴근길에 들르는 작은 책방 모임" 그리고 "짧음" “목요일 저녁, 책 한 권과 함께 쉬어 가요.”'),['목요일 저녁, 책 한 권과 함께 쉬어 가요.','퇴근길에 들르는 작은 책방 모임']);
});
test('빠른 질문은 맞춤법 교정·게시 전 위험 점검·사실 확인 세 개로 고정',()=>{
 assert.deepEqual(QUICK_QUESTIONS.map(q=>q.label),['맞춤법 교정','게시 전 위험 점검','사실 확인']);
 assert.match(QUICK_QUESTIONS[2].text('답변'),/사실 자료에 있는지/);
});
