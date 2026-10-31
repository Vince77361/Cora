// 자동 게시 규칙(유비 10/30): 설정 검사, 실제 게시 조건, 게시 시각. 화면·서버가 같이 쓰는 순수 함수만 둔다.
import { toSeoulLocal, seoulDate, SEOUL_OFFSET_MS } from '@/lib/cora/ops/time';

export interface AutopostSettings {
  enabled: boolean;
  igUserId: string | null;
  time: string;
  allowLive: boolean;
}
export const DEFAULT_TIME = '19:00';
export const PUBLISH_SCOPE = 'instagram_business_content_publish';
/** 너무 촉박한 예약은 하지 않는다(승인 직후 바로 올라가는 것을 막는다). */
export const MIN_LEAD_MS = 10 * 60_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateSettings(value: unknown): AutopostSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  if (typeof v.enabled !== 'boolean') throw new Error('자동 게시 켜기 값을 확인해 주세요.');
  const igUserId =
    v.igUserId === undefined || v.igUserId === null || v.igUserId === ''
      ? null
      : String(v.igUserId);
  if (igUserId !== null && !/^[0-9]{1,40}$/.test(igUserId))
    throw new Error('게시할 Instagram 계정을 확인해 주세요.');
  if (v.enabled && !igUserId)
    throw new Error('자동 게시를 켜려면 게시할 Instagram 계정을 골라 주세요.');
  const time = v.time === undefined ? DEFAULT_TIME : v.time;
  if (typeof time !== 'string' || !TIME.test(time))
    throw new Error('게시 시각은 00:00~23:59 형식이에요.');
  if (v.allowLive !== undefined && typeof v.allowLive !== 'boolean')
    throw new Error('실제 게시 허용 값을 확인해 주세요.');
  return { enabled: v.enabled, igUserId, time, allowLive: v.allowLive === true };
}

/** 실제 게시 조건. 하나라도 빠지면 시험 모드이고, 그 이유를 사람이 읽을 말로 돌려준다. */
export function liveGate(o: {
  env: Record<string, string | undefined>;
  scopes: readonly string[];
  allowLive: boolean;
}) {
  const reasons: string[] = [];
  if (o.env.CORA_LIVE_PUBLISH !== '1')
    reasons.push('서버에서 실제 게시가 꺼져 있어요(CORA_LIVE_PUBLISH).');
  if (!o.scopes.includes(PUBLISH_SCOPE))
    reasons.push('이 Instagram 계정에 게시 권한이 없어요. 게시 권한으로 다시 연결해 주세요.');
  if (!o.allowLive) reasons.push('자동 게시 설정에서 실제 게시를 허용하지 않았어요.');
  let https = false;
  try {
    const u = new URL(o.env.CORA_ORIGIN ?? '');
    https = u.protocol === 'https:' && u.hostname !== 'localhost';
  } catch {
    /* 아래 이유 */
  }
  if (!https)
    reasons.push(
      '서버 공개 주소(CORA_ORIGIN)가 HTTPS가 아니라 Instagram이 이미지를 가져갈 수 없어요.'
    );
  return { live: reasons.length === 0, reasons };
}

/** 게시 시각(서울 'YYYY-MM-DDTHH:MM'). 주간 계획 마감일이 있으면 그날, 없으면 다음 날. 지났거나 10분 안쪽이면 다음으로 가능한 날. */
export function postTimeFor(deadline: string | null, time: string, now = Date.now()) {
  const today = seoulDate(now),
    start =
      deadline && /^\d{4}-\d{2}-\d{2}$/.test(deadline) && deadline > today
        ? deadline
        : deadline
          ? today
          : seoulDate(now + 86400_000);
  let ms = Date.parse(`${start}T${time}:00Z`) - SEOUL_OFFSET_MS;
  while (ms <= now + MIN_LEAD_MS) ms += 86400_000;
  return toSeoulLocal(ms);
}
