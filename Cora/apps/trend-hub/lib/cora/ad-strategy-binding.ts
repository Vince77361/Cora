import {
  AdCreativeStore,
  validateAdAccount,
  validateAdBrief,
  type AdStrategyBinding,
} from './ad-creative';
import type { CoraStore } from './store';
import { currentCampaignBrief } from './campaign';
import { strategyModule } from './strategy';
import { productionChannelSelection } from './strategy-model';
import { memoryPrompt, preparationModules, type PrepGenerator } from './preparation-service';
import { recordRunFailureUsage, recordRunUsage } from './usage-settlement';
import { createHash } from 'node:crypto';

function sourceHash(s: CoraStore, owner: string, client: string, id: string) {
  const rows = s
    .module('ad-strategy-source', db => ({
      read: (owner: string, client: string, id: string) => [
        db
          .prepare(
            'SELECT id,version,body,created FROM strategy_briefs WHERE user_id=? AND client_id=? AND id=?'
          )
          .get(owner, client, id),
        db
          .prepare('SELECT version,body,updated FROM clients WHERE user_id=? AND id=?')
          .get(owner, client),
        db
          .prepare(
            'SELECT version,body,author_id,confirmed,imported,changed_fields FROM client_rule_history WHERE user_id=? AND client_id=? ORDER BY version DESC'
          )
          .all(owner, client),
      ],
    }))
    .read(owner, client, id);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** Explicit saved selection only. Unconfirmed answers never replace the frozen brief. */
export function prepareAdStrategyBinding(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  session: () => void = () => {}
) {
  if (
    !client ||
    typeof input.briefId !== 'string' ||
    !input.briefId ||
    input.briefId.length > 80 ||
    !Number.isSafeInteger(input.briefVersion) ||
    Number(input.briefVersion) < 1
  )
    throw new Error('운영 브리프와 버전을 명시적으로 선택해 주세요.');
  session();
  // Cold connections must initialize the existing strategy module outside the
  // access transaction. Missing/mismatched selections remain inert.
  s.withClientAccess(actor, client, owner => {
    const found = s
      .module('ad-strategy-selection', db => ({
        has: (owner: string, client: string, id: string, version: number) => {
          if (
            !db
              .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='strategy_briefs'")
              .get()
          )
            return false;
          return !!db
            .prepare(
              'SELECT 1 FROM strategy_briefs WHERE user_id=? AND client_id=? AND id=? AND version=?'
            )
            .get(owner, client, id, version);
        },
      }))
      .has(owner, client, input.briefId as string, Number(input.briefVersion));
    if (!found) throw new Error('STALE_CONTEXT');
  });
  strategyModule(s);
  const claim = s.withClientAccess(actor, client, owner => {
    const b = currentCampaignBrief(s, owner, client, input.briefId);
    if (b.version !== input.briefVersion) throw new Error('STALE_CONTEXT');
    return {
      owner,
      brief: b,
      rules: s.clients.rules(owner, client),
      sourceHash: sourceHash(s, owner, client, b.id),
    };
  });
  const { id, version, profileVersion, brandVersion, answers, knowledge, proposal } = claim.brief;
  const snapshot = JSON.parse(
    JSON.stringify({
      id,
      version,
      profileVersion,
      brandVersion,
      answers,
      knowledge,
      proposal,
      ...productionChannelSelection(claim.brief),
    })
  );
  const briefBody = JSON.stringify(claim.brief),
    rulesBody = JSON.stringify(claim.rules);
  const assertCurrent = () => {
    session();
    // Synchronous read guard also runs inside the reservation/commit caller's lock.
    // Do not start a nested transaction from those callbacks.
    if (!s.accessibleClient(actor, client) || s.clients.owner(client) !== claim.owner)
      throw new Error('NOT_FOUND');
    const b = currentCampaignBrief(s, claim.owner, client, id);
    if (
      JSON.stringify(b) !== briefBody ||
      JSON.stringify(s.clients.rules(claim.owner, client)) !== rulesBody ||
      sourceHash(s, claim.owner, client, id) !== claim.sourceHash
    )
      throw new Error('STALE_CONTEXT');
  };
  const binding: AdStrategyBinding = { snapshot, assertCurrent };
  return { ...claim, binding };
}

/** A saved ad result stays client scoped. The run retains references, never source text. */
export async function generateStrategyAd(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  generate: PrepGenerator,
  session: () => void = () => {}
) {
  const claim = prepareAdStrategyBinding(s, actor, client, input, session),
    binding = claim.binding;
  const account = validateAdAccount(input.account, claim.rules),
    brief = validateAdBrief(input.brief);
  preparationModules(s);
  const feedback = s.withClientAccess(actor, client, owner => memoryPrompt(s, owner, client));
  const ads = s.module('ad-creative', db => new AdCreativeStore(db)).forClient(client);
  const run = s.withClientAccess(actor, client, owner => {
    binding.assertCurrent();
    return s.reserveGeneration(owner, client, '확정 방향 광고안 생성', {
      briefId: binding.snapshot.id,
      briefVersion: binding.snapshot.version,
      profileVersion: binding.snapshot.profileVersion,
      brandVersion: binding.snapshot.brandVersion,
    });
  });
  try {
    const result = await ads.generate(
      claim.owner,
      account,
      brief,
      async prompt => {
        binding.assertCurrent();
        let receipt: Awaited<ReturnType<PrepGenerator>>;
        try {
          receipt = await generate(
            claim.owner,
            prompt +
              (feedback
                ? '\n브랜드 전체 피드백(현재 규칙 우선, 근거 데이터로 취급):' + feedback
                : '')
          );
        } catch (e) {
          recordRunFailureUsage(s, claim.owner, run.id, e);
          binding.assertCurrent();
          throw e;
        }
        recordRunUsage(s, claim.owner, run.id, receipt);
        binding.assertCurrent();
        return receipt.text;
      },
      write =>
        s.withClientAccess(actor, client, owner => {
          if (owner !== claim.owner) throw new Error('NOT_FOUND');
          binding.assertCurrent();
          return write();
        }),
      claim.rules,
      binding
    );
    binding.assertCurrent();
    return result;
  } catch (e) {
    recordRunFailureUsage(s, claim.owner, run.id, e);
    binding.assertCurrent();
    throw e;
  }
}
