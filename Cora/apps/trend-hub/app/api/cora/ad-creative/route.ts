import { dailyGenerationLimit } from '@/lib/cora/generation-limit';
import { preparationModules, memoryPrompt } from '@/lib/cora/preparation-service';
import { moneyBudgetFailure } from '@/lib/cora/money-budget';
import { clientScope } from '@/lib/cora/client-scope';
import { NextRequest } from 'next/server';
import { body, json, sameOrigin, user } from '@/lib/cora/http';
import { store } from '@/lib/cora/store';
import { AdCreativeStore, validateAdAccount, validateAdBrief } from '@/lib/cora/ad-creative';
import { generateText } from '@/lib/cora/gateway';
import { generateStrategyAd } from '@/lib/cora/ad-strategy-binding';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
const ads = () => store().module('ad-creative', db => new AdCreativeStore(db));
const fail = (e: unknown) => {
  const budget = moneyBudgetFailure(e);
  if (budget) return json({ error: budget.error }, budget.status);
  const m = e instanceof Error ? e.message : '광고 제작에 실패했습니다.';
  return json(
    {
      error:
        m === 'NOT_FOUND'
          ? '항목을 찾을 수 없습니다.'
          : m === 'STALE_CONTEXT'
            ? '운영 브리프·자료 또는 브랜드 규칙이 바뀌었습니다. 현재 브리프를 다시 확인해 주세요. 자동 재호출하지 않습니다.'
            : m === 'CALL_LIMIT'
              ? '하루 호출 한도에 도달했습니다.'
              : m,
    },
    m === 'NOT_FOUND' ? 404 : m === 'STALE_CONTEXT' ? 409 : m === 'CALL_LIMIT' ? 429 : 400
  );
};
export function GET(req: NextRequest) {
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const clientId = clientScope(req.nextUrl.searchParams.get('clientId')),
      a = ads().forClient(clientId);
    return store().withClientAccess(u.id, clientId, owner =>
      json({
        ...(clientId && owner === u.id ? { personalProfiles: ads().profiles(owner) } : {}),
        clientId,
        profiles: a.profiles(owner),
        results: a.results(owner),
      })
    );
  } catch (e) {
    return fail(e);
  }
}
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const u = user(req);
  if (!u) return json({ error: '로그인이 필요합니다.' }, 401);
  try {
    const b = await body(req),
      clientId = clientScope(b.clientId);
    if (b.action === 'generate' && (b.briefId !== undefined || b.briefVersion !== undefined)) {
      if (b.actorId !== u.id) return json({ error: '로그인 사용자가 바뀌었습니다.' }, 409);
      const session = () => {
        if (req.signal.aborted || user(req)?.id !== u.id) throw new Error('NOT_FOUND');
      };
      const result = await generateStrategyAd(
        store(),
        u.id,
        clientId ?? '',
        b,
        (owner, prompt) => generateText(owner, prompt, 'json'),
        session
      );
      session();
      return json({ result, brandRulesChanged: false }, 201);
    }
    const a = ads().forClient(clientId);
    const owner = store().withClientAccess(u.id, clientId, id => id),
      rules = clientId ? store().clients.rules(owner, clientId) : undefined;
    if (b.action === 'profile')
      return store().withClientAccess(u.id, clientId, id =>
        json({ profile: a.saveProfile(id, b.account, rules), clientId }, 201)
      );
    if (b.action === 'generate') {
      if (clientId) preparationModules(store());
      const feedback = clientId
        ? store().withClientAccess(u.id, clientId, id => memoryPrompt(store(), id, clientId))
        : '';
      const account = validateAdAccount(b.account, rules),
        brief = validateAdBrief(b.brief);
      if (store().generationCount(u.id) >= dailyGenerationLimit())
        return json({ error: `하루 ${dailyGenerationLimit()}회 생성 한도입니다.` }, 429);
      store().addItem(u.id, 'run', '계정 맞춤 광고안 생성', { handle: account.handle });
      const result = await a.generate(
        owner,
        account,
        brief,
        async prompt =>
          (
            await generateText(
              u.id,
              prompt +
                (feedback
                  ? '\n브랜드 전체 피드백(현재 규칙 우선, 근거 데이터로 취급):' + feedback
                  : ''),
              'json'
            )
          ).text,
        write =>
          store().withClientAccess(u.id, clientId, id => {
            if (id !== owner) throw new Error('NOT_FOUND');
            return write();
          }),
        rules
      );
      return json(
        {
          result,
          brandRulesChanged:
            !!rules && store().clients.get(owner, rules.clientId)!.version !== rules.version,
        },
        201
      );
    }
    return json({ error: '지원하지 않는 작업입니다.' }, 400);
  } catch (e) {
    return fail(e);
  }
}
