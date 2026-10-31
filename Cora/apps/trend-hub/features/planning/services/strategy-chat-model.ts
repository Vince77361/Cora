import { questions, type Answers, type StrategyDraft } from './strategy-model';
export type AnswerKey = keyof Answers;
export type ChatChange = { key: AnswerKey; value: string; reason: string };
export type ChatReply = { reply: string; questions: string[]; changes: ChatChange[] };
export type ChatChoice = { key: AnswerKey; value: string; selected: boolean };
export type ChatTurn = {
  id: string;
  requestKey: string;
  message: string;
  profileVersion: number;
  brandVersion: number;
  revision: number;
  status: 'running' | 'succeeded' | 'failed' | 'stale';
  decision: 'pending' | 'applied' | 'dismissed';
  reply: ChatReply | null;
  errorCode: string | null;
  appliedVersion: number | null;
  appliedChanges: { key: AnswerKey; before: string; after: string }[];
  createdAt: string;
};
export type ChatState = { version: number; turns: ChatTurn[] };
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const keys = new Set(questions.map(q => q.key));
function text(v: unknown, max: number, required = false) {
  if (typeof v !== 'string' || v.length > max || (required && !v.trim()))
    throw new Error('대화 입력의 길이와 필수 내용을 확인해 주세요.');
  return v.trim();
}
function exact(v: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(v).some(k => !allowed.includes(k)))
    throw new Error('지원하지 않는 대화 변경 항목입니다.');
}
export function chatMessage(v: unknown) {
  return text(v, 3000, true);
}
export function validateChatReply(v: unknown): ChatReply {
  if (!obj(v)) throw new Error('대화 응답 형식을 확인해 주세요.');
  exact(v, ['reply', 'questions', 'changes']);
  if (
    !Array.isArray(v.questions) ||
    v.questions.length > 3 ||
    !Array.isArray(v.changes) ||
    v.changes.length > 6
  )
    throw new Error('대화 제안 한도를 확인해 주세요.');
  const changes = v.changes.map(c => {
    if (!obj(c) || !keys.has(c.key as AnswerKey))
      throw new Error('지원하지 않는 대화 변경 항목입니다.');
    exact(c, ['key', 'value', 'reason']);
    return {
      key: c.key as AnswerKey,
      value: text(c.value, 2000, true),
      reason: text(c.reason, 1000, true),
    };
  });
  if (new Set(changes.map(c => c.key)).size !== changes.length)
    throw new Error('대화 변경 항목이 중복됐습니다.');
  return {
    reply: text(v.reply, 4000, true),
    questions: v.questions.map(q => text(q, 500, true)),
    changes,
  };
}
/** Explicit human selection only; no knowledge, brand rule, media, or publish actions. */
export function selectedChatChanges(input: unknown, reply: ChatReply) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 6)
    throw new Error('반영할 항목을 선택해 주세요.');
  const values = input.map(c => {
    if (!obj(c) || !reply.changes.some(x => x.key === c.key))
      throw new Error('AI가 제안하지 않은 항목은 여기서 변경할 수 없습니다.');
    exact(c, ['key', 'value']);
    return { key: c.key as AnswerKey, value: text(c.value, 2000) };
  });
  if (new Set(values.map(c => c.key)).size !== values.length)
    throw new Error('선택한 항목이 중복됐습니다.');
  return values;
}
export function changedAnswers(draft: StrategyDraft, values: { key: AnswerKey; value: string }[]) {
  return {
    ...draft,
    answers: { ...draft.answers, ...Object.fromEntries(values.map(c => [c.key, c.value])) },
  };
}
export function validateChatLocal(input: unknown): {
  input: string;
  choices: Record<string, ChatChoice[]>;
} {
  if (!obj(input) || !obj(input.choices) || Object.keys(input.choices).length > 50)
    throw new Error('이 탭의 대화 복구 기록을 확인해 주세요.');
  const choices: Record<string, ChatChoice[]> = {};
  for (const [id, rows] of Object.entries(input.choices)) {
    if (id.length > 80 || !Array.isArray(rows) || rows.length > 6)
      throw new Error('대화 복구 한도를 확인해 주세요.');
    choices[id] = rows.map(c => {
      if (
        !obj(c) ||
        !keys.has(c.key as AnswerKey) ||
        typeof c.selected !== 'boolean' ||
        typeof c.value !== 'string' ||
        c.value.length > 2000
      )
        throw new Error('대화 복구 형식을 확인해 주세요.');
      return { key: c.key as AnswerKey, value: c.value, selected: c.selected };
    });
    if (new Set(choices[id].map(c => c.key)).size !== choices[id].length)
      throw new Error('복구 선택 항목이 중복됐습니다.');
  }
  if (typeof input.input !== 'string' || input.input.length > 3000)
    throw new Error('대화 입력 길이를 확인해 주세요.');
  return { input: input.input, choices };
}
