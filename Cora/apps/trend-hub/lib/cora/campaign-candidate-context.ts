import type { CampaignEntry } from './campaign-model';
import type { StrategyBrief } from './strategy-model';
/** Display the candidate's bound historical brief; never infer from the current brand. */
export function campaignCandidateContext(
  entry: Pick<CampaignEntry, 'briefId' | 'brandVersion' | 'plan'>,
  briefs: StrategyBrief[]
) {
  const matching = briefs.filter(
    b => b.id === entry.briefId && b.brandVersion === entry.brandVersion
  );
  if (matching.length !== 1) return { available: false as const };
  const brief = matching[0];
  return {
    available: true as const,
    briefVersion: brief.version,
    audience: brief.answers.audience,
    goal: brief.answers.goal,
    sources: entry.plan.sourceIds.map(id => {
      const rows = brief.knowledge.filter(k => k.id === id);
      return { id, title: rows.length === 1 ? rows[0].title : null };
    }),
  };
}
