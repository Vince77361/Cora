import { dailyGenerationLimit } from '@/lib/cora/generation-limit';
import {
  generateSkillCards,
  CardSkillStaleError,
  CardSkillLimitError,
} from '@/lib/cora/skill-card-generation';
import { preparationModules, memoryPrompt } from '@/lib/cora/preparation-service';
import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { productMode } from '@/lib/cora/release';
import { usageBoundCall, recordRunUsage, recordRunFailureUsage } from '@/lib/cora/usage-settlement';
import { sentencePrompt, parseSentence } from '@/lib/cora/sentence-rewrite';
import { NextRequest } from 'next/server';
import { json, user, sameOrigin, body } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { generateText } from '@/lib/cora/gateway';
import { validateDraft } from '@/lib/cora/model';
import { knowledgeContext } from '@/lib/cora/platform/knowledge';
import { generateCards } from '@/lib/cora/content-generation';
export const runtime = 'nodejs';
export const maxDuration = 180;
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req),
      base = validateDraft(b.draft),
      s = store();
    // D56: 문장 하나만 다시 쓰기. 하루 한도를 먼저 잡고 사용을 기록하며, 다른 문장·카드는 건드리지 않는다.
    if (b.scope === 'sentence') {
      const slide = Number(b.slide),
        field = b.field as 'headline' | 'body';
      if (
        !Number.isInteger(slide) ||
        !base.slides[slide] ||
        (field !== 'headline' && field !== 'body')
      )
        throw new Error('다시 쓸 문장을 확인해 주세요.');
      if (field === 'body' && base.slides[slide].locked)
        throw new Error('잠긴 문장이에요. 잠금을 푼 뒤 다시 써 주세요.');
      const sentence = typeof b.sentence === 'string' ? b.sentence.trim() : '';
      if (!sentence || sentence.length > 300 || !base.slides[slide][field].includes(sentence))
        throw new Error('다시 쓸 문장이 카드에 없습니다. 문장을 다시 골라 주세요.');
      const run = s.reserveGeneration(u.id, null, 'AI 문장 다시 쓰기', { scope: 'sentence' }).id;
      let out: Awaited<ReturnType<typeof generateText>>;
      try {
        out = await generateText(
          u.id,
          sentencePrompt(
            base,
            slide,
            field,
            sentence,
            typeof b.instructions === 'string' ? b.instructions : ''
          )
        );
      } catch (e) {
        recordRunFailureUsage(s, u.id, run, e);
        throw e;
      }
      recordRunUsage(s, u.id, run, out);
      return json({ suggestion: parseSentence(out.text, sentence), model: out.model });
    }
    if (b.skillUseId !== undefined) {
      const result = await generateSkillCards(
        s,
        u.id,
        base,
        b.instructions,
        b.skillUseId,
        generateText,
        () => user(req)?.id === u.id
      );
      result.assertCurrent();
      return json({
        draft: result.draft,
        provider: result.generation.provider,
        model: result.generation.model,
        cost: result.generation.cost,
        brandRulesChanged: result.brandRulesChanged,
        skillUse: result.reference,
      });
    }
    if (base.clientId) preparationModules(s);
    const rules = s.withClientAccess(u.id, base.clientId ?? null, owner =>
      base.clientId ? s.clients.rules(owner, base.clientId) : undefined
    );
    if (
      b.instructions !== undefined &&
      (typeof b.instructions !== 'string' || b.instructions.length > 2000)
    )
      throw new Error('브랜드 지시는 2000자 이내입니다.');
    if (s.generationCount(u.id) >= dailyGenerationLimit())
      return json({ error: `하루 ${dailyGenerationLimit()}회 생성 한도입니다.` }, 429);
    const run = s.addItem(u.id, 'run', 'AI 카드 생성', {});
    let generation: Awaited<ReturnType<typeof generateText>> | undefined;
    const draft = await generateCards(
      base,
      b.instructions ?? '',
      rules,
      base.clientId
        ? s.withClientAccess(
            u.id,
            base.clientId,
            owner => '브랜드 전체 피드백(현재 규칙 우선):' + memoryPrompt(s, owner, base.clientId!)
          )
        : productMode() === 'labs' && !rules
          ? knowledgeContext(u.id, base.brief.brand, 3000)
          : '',
      async prompt => {
        generation = await usageBoundCall(s, u.id, run.id, generateText)(u.id, prompt, 'json');
        return generation.text;
      }
    );
    // Usage was recorded on this call's own run as soon as the adapter answered (usageBoundCall), before card validation.
    return s.withClientAccess(u.id, base.clientId ?? null, owner =>
      json({
        draft,
        provider: generation!.provider,
        model: generation!.model,
        cost: generation!.cost,
        brandRulesChanged:
          !!rules && s.clients.get(owner, rules.clientId)!.version !== rules.version,
      })
    );
  } catch (e) {
    if (e instanceof CardSkillLimitError) return json({ error: e.message }, 429);
    if (e instanceof CardSkillStaleError) return json({ error: e.message }, 409);
    const budget = moneyBudgetFailure(e);
    if (budget) return json({ error: budget.error }, budget.status);
    const m = e instanceof Error ? e.message : 'AI 생성 실패';
    return json(
      { error: m === 'NOT_FOUND' ? '고객사를 찾을 수 없습니다.' : m },
      m === 'NOT_FOUND' ? 404 : 400
    );
  }
}
