import type { CoraStore } from '@/lib/db/store';
import { generateText } from '@/lib/ai/gateway';
import { dailyGenerationLimit } from '@/lib/ai/generation-limit';
import { recordRunFailureUsage, recordRunUsage, usageBoundCall } from '@/lib/ai/usage-settlement';
import { ApiError } from '@/lib/http/errors';
import { memoryPrompt, preparationModules } from '@/features/planning/server';
import { generateCards } from './content-generation';
import { validateDraft } from '../utils/model';
import { parseSentence, sentencePrompt } from '../utils/sentence-rewrite';

/** 카드 생성 요청 본문. 문장 하나 다시 쓰기(scope: 'sentence')도 같은 경로로 들어온다. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

/** D56: 문장 하나만 다시 쓰기. 하루 한도를 먼저 잡고 사용을 기록하며, 다른 문장·카드는 건드리지 않는다. */
async function rewriteSentence(
  s: CoraStore,
  userId: string,
  b: Body,
  base: ReturnType<typeof validateDraft>
) {
  const slide = Number(b.slide),
    field = b.field as 'headline' | 'body';
  if (!Number.isInteger(slide) || !base.slides[slide] || (field !== 'headline' && field !== 'body'))
    throw new Error('다시 쓸 문장을 확인해 주세요.');
  if (field === 'body' && base.slides[slide].locked)
    throw new Error('잠긴 문장이에요. 잠금을 푼 뒤 다시 써 주세요.');
  const sentence = typeof b.sentence === 'string' ? b.sentence.trim() : '';
  if (!sentence || sentence.length > 300 || !base.slides[slide][field].includes(sentence))
    throw new Error('다시 쓸 문장이 카드에 없습니다. 문장을 다시 골라 주세요.');
  const run = s.reserveGeneration(userId, null, 'AI 문장 다시 쓰기', { scope: 'sentence' }).id;
  let out: Awaited<ReturnType<typeof generateText>>;
  try {
    out = await generateText(
      userId,
      sentencePrompt(
        base,
        slide,
        field,
        sentence,
        typeof b.instructions === 'string' ? b.instructions : ''
      ),
      'text',
      { fresh: true }
    );
  } catch (e) {
    recordRunFailureUsage(s, userId, run, e);
    throw e;
  }
  recordRunUsage(s, userId, run, out);
  return { suggestion: parseSentence(out.text, sentence), model: out.model };
}

/** AI로 카드 초안을 만들거나 문장 하나를 다시 쓴다. */
export async function generateRun(s: CoraStore, userId: string, b: Body) {
  const base = validateDraft(b.draft);
  if (b.scope === 'sentence') return rewriteSentence(s, userId, b, base);
  if (base.clientId) preparationModules(s);
  const rules = s.withClientAccess(userId, base.clientId ?? null, owner =>
    base.clientId ? s.clients.rules(owner, base.clientId) : undefined
  );
  if (
    b.instructions !== undefined &&
    (typeof b.instructions !== 'string' || b.instructions.length > 2000)
  )
    throw new Error('브랜드 지시는 2000자 이내입니다.');
  if (s.generationCount(userId) >= dailyGenerationLimit())
    throw new ApiError('RATE_LIMITED', `하루 ${dailyGenerationLimit()}회 생성 한도입니다.`, 429);
  const run = s.addItem(userId, 'run', 'AI 카드 생성', {});
  let generation: Awaited<ReturnType<typeof generateText>> | undefined;
  const draft = await generateCards(
    base,
    b.instructions ?? '',
    rules,
    base.clientId
      ? s.withClientAccess(
          userId,
          base.clientId,
          owner => '브랜드 전체 피드백(현재 규칙 우선):' + memoryPrompt(s, owner, base.clientId!)
        )
      : '',
    async prompt => {
      generation = await usageBoundCall(s, userId, run.id, generateText)(userId, prompt, 'json', {
        fresh: true,
      });
      return generation.text;
    }
  );
  // Usage was recorded on this call's own run as soon as the adapter answered (usageBoundCall), before card validation.
  return s.withClientAccess(userId, base.clientId ?? null, owner => ({
    draft,
    provider: generation!.provider,
    model: generation!.model,
    cost: generation!.cost,
    brandRulesChanged: !!rules && s.clients.get(owner, rules.clientId)!.version !== rules.version,
  }));
}
