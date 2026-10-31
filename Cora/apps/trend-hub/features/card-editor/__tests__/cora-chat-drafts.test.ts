// D114 답변 속 초안 문장 뽑기와 빠른 질문 세 개(입력칸만 채움).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftsIn, QUICK_QUESTIONS } from '@/features/card-editor/utils/chat-drafts';
test('따옴표로 묶인 초안 문장만 순서대로, 짧은 말과 중복은 뺀다', () => {
  assert.deepEqual(
    draftsIn(
      '이렇게 써 보세요. “목요일 저녁, 책 한 권과 함께 쉬어 가요.” 또는 "퇴근길에 들르는 작은 책방 모임" 그리고 "짧음" “목요일 저녁, 책 한 권과 함께 쉬어 가요.”'
    ),
    ['목요일 저녁, 책 한 권과 함께 쉬어 가요.', '퇴근길에 들르는 작은 책방 모임']
  );
});
test('빠른 질문은 맞춤법 교정·게시 전 위험 점검·사실 확인 세 개로 고정', () => {
  assert.deepEqual(
    QUICK_QUESTIONS.map(q => q.label),
    ['맞춤법 교정', '게시 전 위험 점검', '사실 확인']
  );
  assert.match(QUICK_QUESTIONS[2].text('답변'), /사실 자료에 있는지/);
});
test('대화 문장은 1번 카드 본문에 잠기고, AI 다시 쓰기에도 글자 그대로 남는다', async () => {
  const { chatSentenceDraft } = await import('@/features/card-editor/utils/chat-drafts');
  const { generateCards } = await import('@/features/card-editor/services/content-generation');
  const { validateDraft } = await import('@/features/card-editor/utils/model');
  const s = '목요일 저녁, 책 한 권과 함께 쉬어 가요.';
  const d = chatSentenceDraft(s, {
    id: 'fdd5257d-2ce7-4058-87a8-5a3aa9dde06a',
    name: '시험 카페',
    accent: '#205b4a',
  });
  assert.equal(d.slides[0].body, s);
  assert.equal(d.slides[0].locked, true);
  assert.equal(d.brief.brand, '시험 카페');
  assert.equal(d.brief.material, s);
  let prompt = '';
  const out = await generateCards(d, '', undefined, '', async p => {
    prompt = p;
    return JSON.stringify({
      slides: [
        { headline: '표지', body: 'AI가 바꾼 문장' },
        { headline: '둘', body: '본문' },
      ],
      caption: '캡션',
    });
  });
  assert.equal(out.slides[0].body, s);
  assert.equal(out.slides[0].locked, true);
  assert.equal(out.slides[0].headline, '표지');
  assert.equal(out.slides[1].body, '본문');
  assert.match(prompt, /잠긴 본문\(1번 카드\)/);
  assert.throws(
    () => validateDraft({ ...d, slides: [{ ...d.slides[0], locked: 'yes' }, d.slides[1]] }),
    /잠금 표시/
  );
});
