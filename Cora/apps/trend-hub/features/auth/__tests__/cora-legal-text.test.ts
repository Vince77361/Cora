// 이용약관·개인정보처리방침 초안(유비 10/30): 조항이 실제로 쓰는 외부 서비스·보관 기간과 맞는지, 화면이 목록·표를 그리는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegalPage } from '@/features/auth/components/legal-page';
import { TERMS, PRIVACY, legalMarkdown } from '@/features/auth/utils/legal-text';
import { LEGAL_VERSION } from '@/features/auth/services/consent';

const text = (doc: typeof TERMS) => JSON.stringify(doc);

test('개인정보처리방침: 코드가 보내는 외부 서비스를 모두 처리 위탁·국외 이전 표에 적는다', () => {
  for (const name of [
    'DeepSeek',
    'OpenAI',
    'fal',
    'TikHub',
    'Meta',
    'Google',
    'Resend',
    'Render',
    '토스페이먼츠',
  ])
    assert.match(text(PRIVACY), new RegExp(name), name);
});

test('개인정보처리방침: 보관 기간·비회원 크리에이터·공개 이미지 주소를 적는다', () => {
  const t = text(PRIVACY);
  for (const must of ['7일', '48시간', '30일', '크리에이터', '5년', '14세'])
    assert.ok(t.includes(must), must);
});

test('이용약관: 게시 전 승인, AI 결과 확인, 광고 표시 의무, 크레딧 환불을 적는다', () => {
  const t = text(TERMS);
  for (const must of ['승인', 'AI', '광고', '환불', '크레딧']) assert.ok(t.includes(must), must);
});

test('판이 바뀌어 다시 동의를 받는다', () => {
  assert.notEqual(LEGAL_VERSION, '2026-10-20-draft');
});

test('화면: 문단·목록·표를 그리고, 예전 문자열 조항도 그대로 그린다', () => {
  const html = renderToStaticMarkup(
    createElement(LegalPage, {
      title: 't',
      sections: [
        { heading: '옛', body: '한 줄' },
        {
          heading: '새',
          body: ['첫 문단', '둘째 문단'],
          items: ['가', '나'],
          table: { head: ['수탁자', '업무'], rows: [['A', 'B']] },
        },
      ],
    })
  );
  assert.match(html, /<p>한 줄<\/p>/);
  assert.match(html, /<p>첫 문단<\/p><p>둘째 문단<\/p>/);
  assert.match(html, /<li>가<\/li><li>나<\/li>/);
  assert.match(html, /<th[^>]*>수탁자<\/th>/);
  assert.match(html, /<td[^>]*>A<\/td>/);
});

test('검토용 마크다운에 모든 조항 제목이 들어간다', () => {
  const md = legalMarkdown(PRIVACY);
  for (const s of PRIVACY.sections) assert.ok(md.includes(s.heading), s.heading);
  assert.ok(md.startsWith('# ' + PRIVACY.title));
});
