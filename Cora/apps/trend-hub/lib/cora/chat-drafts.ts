import { validateDraft, type Draft } from './model';
// D114 대화 답변 속 초안 문장과 빠른 질문 세 개. 빠른 질문은 입력칸만 채운다(D29).
export const QUICK_QUESTIONS = [
  {
    id: 'spelling',
    label: '맞춤법 교정',
    text: (r: string) =>
      `위 답변의 초안 문장을 맞춤법·띄어쓰기만 고쳐 주세요. 뜻은 바꾸지 마세요.\n---\n${r.slice(0, 600)}`,
  },
  {
    id: 'risk',
    label: '게시 전 위험 점검',
    text: (r: string) =>
      `위 답변의 초안을 게시하기 전에 과장·단정·비교 광고·개인정보 같은 위험 표현이 있는지 점검해 주세요.\n---\n${r.slice(0, 600)}`,
  },
  {
    id: 'fact',
    label: '사실 확인',
    text: (r: string) =>
      `위 답변의 초안에 나온 숫자·날짜·주장이 저장한 사실 자료에 있는지 하나씩 확인해 주세요.\n---\n${r.slice(0, 600)}`,
  },
] as const;
/** 답변에서 따옴표로 묶인 초안 문장(8~200자)을 순서대로 뽑는다. */
export function draftsIn(reply: string) {
  const out: string[] = [];
  for (const m of reply.matchAll(
    /“([^“”"\n]{8,200})”|"([^“”"\n]{8,200})"|「([^「」\n]{8,200})」/g
  )) {
    const t = (m[1] ?? m[2] ?? m[3]).trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 5);
}
export const CHAT_DRAFT_KEY = 'cora-chat-draft';
/** D114 대화 초안 문장을 1번 카드 본문에 잠근 새 초안. 문장은 자료 칸에도 원문으로 남긴다(숫자 대조의 근거). */
export function chatSentenceDraft(
  text: string,
  client: { id: string; name: string; accent: string } | null
): Draft {
  const accent = client && /^#[\da-f]{6}$/i.test(client.accent) ? client.accent : '#205b4a';
  return validateDraft({
    ...(client ? { clientId: client.id } : {}),
    brief: {
      brand: client?.name || '대화 초안',
      audience: '',
      goal: '',
      material: text,
      sourceUrl: '',
      accent,
    },
    idea: text.slice(0, 60),
    caption: '',
    origin: 'source-outline',
    slides: [
      { id: crypto.randomUUID(), headline: '', body: text, locked: true },
      { id: crypto.randomUUID(), headline: '', body: '' },
    ],
  });
}
