import { organizationLabel } from './result-organization';
import type { CoraStore } from '@/lib/db/store';
import { preparationModules } from '@/features/planning/server';
import { campaignModule } from '@/features/planning/server';
const statuses = ['pending', 'selected', 'held', 'excluded', 'archived'] as const;
export interface ResultQuery {
  q?: string;
  status?: string;
  availability?: string;
  folder?: string;
  tag?: string;
  before?: string;
}
export function resultLibrary(
  s: CoraStore,
  actor: string,
  client: string,
  input: ResultQuery = {}
) {
  const q = input.q?.trim() ?? '',
    status = input.status ?? 'all',
    availability = input.availability ?? 'all';
  if (
    q.length > 160 ||
    !['all', ...statuses].includes(status) ||
    !['all', 'available', 'unavailable'].includes(availability)
  )
    throw new Error('INVALID_QUERY');
  const folder = input.folder === undefined ? undefined : organizationLabel(input.folder, 80),
    tag = input.tag === undefined ? undefined : organizationLabel(input.tag, 32);
  if (tag === '') throw new Error('INVALID_QUERY');
  let before: number | undefined;
  if (input.before !== undefined) {
    before = Number(input.before);
    if (!/^[1-9]\d*$/.test(input.before) || !Number.isSafeInteger(before))
      throw new Error('INVALID_QUERY');
  }
  const { p } = preparationModules(s),
    campaign = campaignModule(s);
  return s.withClientAccess(actor, client, owner => {
    const page = p.resultPage(owner, client, { q, status, availability, folder, tag, before });
    const items = page.rows.map(row => {
      const item = p.item(owner, client, String(row.id))!,
        project = item.projectId ? s.get(owner, item.projectId) : null,
        run = p.runById(owner, client, item.runId);
      const planId = typeof run?.data.campaignId === 'string' ? run.data.campaignId : null,
        planVersion = run?.data.campaignVersion;
      const past =
        planId &&
        Number.isSafeInteger(planVersion) &&
        Number(planVersion) > 0 &&
        campaign.get(owner, client, planId)
          ? campaign.history(owner, client, planId).find(v => v.version === planVersion)
          : null;
      return {
        ...item,
        project: project?.clientId === client ? project : null,
        run: run
          ? {
              id: run.id,
              state: run.state,
              campaign: past ? { id: past.id, version: past.version } : null,
            }
          : null,
      };
    });
    return {
      items,
      next: page.next,
      counts: page.counts,
      query: {
        q,
        status,
        availability,
        ...(folder !== undefined ? { folder } : {}),
        ...(tag !== undefined ? { tag } : {}),
      },
      notice:
        '저장된 후보를 최신 등록 순으로 찾습니다. 검색은 제목·카드 문구·캡션·추천 이유의 문자열 검색이며 품질 순위가 아닙니다. 선택은 게시 승인이 아닙니다.',
    };
  });
}
export type ResultLibrary = ReturnType<typeof resultLibrary>;
