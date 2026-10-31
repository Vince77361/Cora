import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { createElement, isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ChatPromptTemplates,
  CHAT_PROMPT_TEMPLATES,
} from '../components/cora/chat-prompt-templates';
import { StrategyChat } from '../components/cora/strategy-chat';
import { validateChatLocal } from '../lib/cora/strategy-chat-model';
function buttons(
  node: React.ReactNode
): ReactElement<{ disabled: boolean; type: string; onClick: () => void }>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: React.ReactNode }>(node)) return [];
  return node.type === 'button'
    ? [node as ReactElement<{ disabled: boolean; type: string; onClick: () => void }>]
    : buttons(node.props.children);
}
test('all three actual template button handlers fill only exact local text and make no request', () => {
  const before = JSON.stringify(CHAT_PROMPT_TEMPLATES),
    original = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    throw new Error('unexpected request');
  }) as typeof fetch;
  try {
    for (let i = 0; i < 3; i++) {
      const selected: string[] = [];
      const bs = buttons(
        ChatPromptTemplates({ input: '', disabled: false, onSelect: m => selected.push(m) })
      );
      assert.equal(bs.length, 3);
      assert.ok(bs.every(b => b.props.type === 'button' && !b.props.disabled));
      bs[i].props.onClick();
      assert.deepEqual(selected, [CHAT_PROMPT_TEMPLATES[i].message]);
      const cached = validateChatLocal({ input: selected[0], choices: {} });
      assert.equal(cached.input, selected[0]);
    }
    assert.equal(requests, 0);
    assert.equal(JSON.stringify(CHAT_PROMPT_TEMPLATES), before);
    assert.ok(Object.isFrozen(CHAT_PROMPT_TEMPLATES));
    assert.ok(CHAT_PROMPT_TEMPLATES.every(Object.isFrozen));
  } finally {
    globalThis.fetch = original;
  }
});
test('nonempty including whitespace and markup input is preserved even if disabled handlers are invoked', () => {
  for (const input of ['작성 중인 원문', ' ', '\n', '<script>원문</script>']) {
    let value = input;
    const bs = buttons(
      ChatPromptTemplates({
        input,
        disabled: false,
        onSelect: m => {
          value = m;
        },
      })
    );
    assert.ok(bs.every(b => b.props.disabled));
    bs.forEach(b => b.props.onClick());
    assert.equal(value, input);
  }
});
test('busy blocked pending or unready parent flag prevents local selection without assuming DOM disabled enforcement', () => {
  const chosen: string[] = [];
  const bs = buttons(
    ChatPromptTemplates({ input: '', disabled: true, onSelect: m => chosen.push(m) })
  );
  assert.ok(bs.every(b => b.props.disabled));
  bs.forEach(b => b.props.onClick());
  assert.deepEqual(chosen, []);
});
test('a person can edit a starter and then explicitly clear it before selecting another without mutating templates', () => {
  let input = '';
  buttons(
    ChatPromptTemplates({
      input,
      disabled: false,
      onSelect: m => {
        input = m;
      },
    })
  )[0].props.onClick();
  input += '\n내 추가 질문';
  const edited = input;
  buttons(
    ChatPromptTemplates({
      input,
      disabled: false,
      onSelect: m => {
        input = m;
      },
    })
  )[1].props.onClick();
  assert.equal(input, edited);
  input = '';
  buttons(
    ChatPromptTemplates({
      input,
      disabled: false,
      onSelect: m => {
        input = m;
      },
    })
  )[2].props.onClick();
  assert.equal(input, CHAT_PROMPT_TEMPLATES[2].message);
});
test('static owner screen connects local starters and separate disabled send; shared editor sees no starters', () => {
  const props = {
    actorId: 'actor',
    clientId: 'client',
    brandVersion: 1,
    profile: { version: 1, draft: { answers: {} } } as never,
    blocked: false,
    onApplied: async () => {},
  };
  const owner = renderToStaticMarkup(createElement(StrategyChat, { ...props, owner: true }));
  assert.match(owner, /대화 빠른 질문/);
  assert.match(owner, /입력칸만 채워집니다/);
  assert.match(owner, /컨셉 자유 대화 입력/);
  assert.match(owner, /disabled=""[^>]*>대화 보내기/);
  const editor = renderToStaticMarkup(createElement(StrategyChat, { ...props, owner: false }));
  assert.doesNotMatch(editor, /대화 빠른 질문|운영 방향 정리/);
});

test('D29: 카드마다 한 줄 설명과 예상 사용량이 보이고, 눌러도 요청이 없다', () => {
  const html = renderToStaticMarkup(
    createElement(ChatPromptTemplates, { input: '', disabled: false, onSelect: () => {} })
  );
  for (const t of CHAT_PROMPT_TEMPLATES) {
    assert.ok(t.desc.length > 0 && t.desc.length <= 30);
    assert.ok(html.includes(t.desc));
  }
  assert.equal(html.split('보내면 AI 1회').length - 1, 3);
});
