// 작업 9 오류 알림: 서버 오류가 나면 운영자 메신저(Slack·Discord 웹훅)로 바로 알린다.
// 주소는 서버 환경변수 CORA_ALERT_WEBHOOK(쉼표로 여러 개, https만)에만 둔다. 저장소에는 넣지 않는다.
// 알림에는 경로·오류 문장·시각만 담고, 키·토큰·이메일처럼 보이는 글자는 가린다. 같은 오류는 10분에 한 번만 보낸다.

export const ALERT_THROTTLE_MS = 10 * 60 * 1000;
const sent = new Map<string, number>();

export function alertTargets(env: Record<string, string | undefined> = process.env) {
  return (env.CORA_ALERT_WEBHOOK ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(u => {
      try {
        return new URL(u).protocol === 'https:';
      } catch {
        return false;
      }
    });
}
/** 비밀처럼 보이는 글자를 가린다(키·토큰·Bearer·이메일·긴 16진수). */
export function redact(text: string) {
  return text
    .replace(/\b(sk|pk|rk|key|fal|ds)[-_][A-Za-z0-9_-]{8,}/gi, '[가림]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [가림]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[이메일]')
    .replace(/\b[a-f0-9]{32,}\b/gi, '[가림]')
    .replace(/(token|secret|password|api_key)=([^&\s]+)/gi, '$1=[가림]');
}
export function formatAlert(where: string, error: unknown, at: Date, service = 'Cora') {
  const msg =
    error instanceof Error ? error.message : typeof error === 'string' ? error : '알 수 없는 오류';
  return `[${service} 서버 오류] ${redact(where).slice(0, 120)}\n${redact(msg).slice(0, 300)}\n${at.toISOString()}`;
}

export interface AlertDeps {
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  now?: () => number;
}
/** 알림 보내기. 알림이 실패해도 원래 요청 처리에는 영향을 주지 않는다. 보냈으면 true. */
export async function sendAlert(where: string, error: unknown, deps: AlertDeps = {}) {
  const env = deps.env ?? process.env,
    targets = alertTargets(env);
  if (!targets.length) return false;
  const now = (deps.now ?? Date.now)(),
    key = where + '|' + (error instanceof Error ? error.message : String(error));
  const last = sent.get(key);
  if (last !== undefined && now - last < ALERT_THROTTLE_MS) return false;
  sent.set(key, now);
  if (sent.size > 500) for (const [k, t] of sent) if (now - t > ALERT_THROTTLE_MS) sent.delete(k);
  const text = formatAlert(where, error, new Date(now), env.CORA_ALERT_NAME || 'Cora');
  const f = deps.fetch ?? fetch;
  const results = await Promise.allSettled(
    targets.map(u =>
      f(u, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, content: text }),
        signal: AbortSignal.timeout(5000),
      })
    )
  );
  return results.some(r => r.status === 'fulfilled' && r.value.ok);
}
/** 시험용: 보낸 기록 비우기. */
export function resetAlertThrottle() {
  sent.clear();
}
