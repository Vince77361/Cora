// 승인하면 자동 예약(유비 10/30): 고객사 자동 게시가 켜져 있으면 승인된 버전을 게시 준비·대기열·예약 작업으로 만든다.
// 승인 자체는 이 함수와 상관없이 이미 끝난 상태다. 여기서 실패하면 부르는 쪽이 알림만 보낸다.
import type { CoraStore } from '@/lib/db/store';
import type { Project } from '@/features/card-editor/server';
import { createScheduledPlan } from '@/features/publishing/utils/ops-composer';
import { igOf } from './instagram-connect';
import { preparationModules } from '@/features/planning/server';
import { AutopostStore } from './store';
import { liveGate, postTimeFor } from '@/features/publishing/utils/rules';

export const autopostOf = (s: CoraStore) => s.module('autopost', db => new AutopostStore(db));

/** 주간 계획에서 이 콘텐츠(프로젝트)가 놓인 칸의 마감일. 없으면 null. */
function deadlineOf(s: CoraStore, owner: string, client: string, projectId: string) {
  const { w } = preparationModules(s);
  for (const plan of w.plans(owner, client)) {
    const slot = plan.selected.find(x => x.projectId === projectId);
    if (slot?.deadline) return slot.deadline;
  }
  return null;
}

export type AfterApproval =
  | { scheduled: false; reason: 'off' | 'already' | 'not-approved' | 'no-client' }
  | {
      scheduled: true;
      queueId: string | null;
      local: string;
      live: boolean;
      reasons: string[];
      accountLabel: string;
    };

export function autopostAfterApproval(
  s: CoraStore,
  owner: string,
  reviewId: string,
  now = Date.now(),
  env: Record<string, string | undefined> = process.env
): AfterApproval {
  const review = s.review(owner, reviewId);
  if (!review || review.owner_id !== owner || review.effectiveStatus !== 'approved')
    return { scheduled: false, reason: 'not-approved' };
  const raw = review.snapshot as unknown,
    snapshot = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Project,
    client = snapshot?.clientId;
  if (!client) return { scheduled: false, reason: 'no-client' };
  const auto = autopostOf(s),
    settings = auto.settings(owner, client);
  if (!settings.enabled || !settings.igUserId) return { scheduled: false, reason: 'off' };
  if (auto.byReview(owner, reviewId)) return { scheduled: false, reason: 'already' };
  const account = igOf(s)
    .accounts(owner)
    .find(a => a.igUserId === settings.igUserId && a.active);
  if (!account)
    throw new Error('자동 게시할 Instagram 계정 연결이 끊겼어요. 계정을 다시 연결해 주세요.');
  const local = postTimeFor(
    deadlineOf(s, owner, client, String(review.project_id)),
    settings.time,
    now
  );
  const gate = liveGate({ env, scopes: account.scopes, allowLive: settings.allowLive });
  const accountLabel = '@' + account.username;
  const r = createScheduledPlan(
    s,
    owner,
    {
      reviewId,
      accountLabel,
      localDateTime: local,
      note: '자동 게시(승인 후 자동 예약)',
      scheduleJob: true,
    },
    now
  );
  if (r.plan.queueId)
    auto.target(
      {
        queueId: r.plan.queueId,
        userId: owner,
        clientId: client,
        igUserId: account.igUserId,
        live: gate.live,
        reviewId,
      },
      now
    );
  return {
    scheduled: true,
    queueId: r.plan.queueId,
    local,
    live: gate.live,
    reasons: gate.reasons,
    accountLabel,
  };
}
