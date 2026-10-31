// D112 공식 연결 조회 한도: 사용자별 이번 달(한국 시간) 조회 수와 한도, 다음 초기화 날짜.
import type { CoraStore } from './store';

export const igMonthlyLimit = (env: Record<string, string | undefined> = process.env) => {
  const n = Number(env.CORA_IG_MONTHLY_LOOKUPS);
  return Number.isInteger(n) && n > 0 ? n : 200;
};
const kst = (now: number) => new Date(now + 9 * 3600_000).toISOString();
export const monthKey = (now: number) => kst(now).slice(0, 7);
/** 다음 달 1일(한국 날짜). */
export function nextReset(now: number) {
  const [y, m] = monthKey(now).split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}
export interface IgQuota {
  used: number;
  limit: number;
  resetsOn: string;
}
export function igQuotaModule(s: CoraStore, limit = igMonthlyLimit()) {
  return s.module('ig-quota', db => {
    db.exec(
      'CREATE TABLE IF NOT EXISTS cora_ig_lookups(user_id TEXT NOT NULL,month TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(user_id,month))'
    );
    const usage = (user: string, now: number): IgQuota => ({
      used: Number(
        (
          db
            .prepare('SELECT count FROM cora_ig_lookups WHERE user_id=? AND month=?')
            .get(user, monthKey(now)) as { count: number } | undefined
        )?.count ?? 0
      ),
      limit,
      resetsOn: nextReset(now),
    });
    return {
      usage,
      /** 한도 안이면 1 올리고, 닿았으면 IG_QUOTA로 막는다. */
      consume(user: string, now: number) {
        const u = usage(user, now);
        if (u.used >= u.limit) throw new Error('IG_QUOTA');
        db.prepare(
          'INSERT INTO cora_ig_lookups VALUES(?,?,1) ON CONFLICT(user_id,month) DO UPDATE SET count=count+1'
        ).run(user, monthKey(now));
        return usage(user, now);
      },
    };
  });
}
export const igQuotaMessage = (q: IgQuota) =>
  `이번 달 조회 한도(${q.limit}회)에 닿았어요. ${q.resetsOn.slice(5).replace('-', '/')}에 다시 조회할 수 있어요.`;
