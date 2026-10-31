/** Shared, value-free configuration validation. No database or external requests. */
type Env = Record<string, string | undefined>;
export const IG_OAUTH_ENV = [
  'CORA_IG_APP_ID',
  'CORA_IG_APP_SECRET',
  'CORA_IG_REDIRECT_URI',
  'CORA_SECRET_KEY',
  'CORA_ORIGIN',
] as const;
export function instagramOAuthConfig(env: Env = process.env) {
  const missing = IG_OAUTH_ENV.filter(key => !env[key]?.trim());
  const app = /^\d{1,40}$/.test(env.CORA_IG_APP_ID ?? '') && !!env.CORA_IG_APP_SECRET?.trim();
  const encryption = !!env.CORA_SECRET_KEY?.trim();
  let callback = false,
    origin = false;
  try {
    const url = new URL(env.CORA_IG_REDIRECT_URI ?? '');
    callback =
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === '/api/cora/connect/instagram/callback' &&
      url.href === env.CORA_IG_REDIRECT_URI;
    const address = new URL(env.CORA_ORIGIN ?? '');
    // CORA_ORIGIN is an origin, not a page URL. Keep the literal equal to browser Origin headers.
    origin =
      address.protocol === 'https:' &&
      address.origin === env.CORA_ORIGIN &&
      address.origin === url.origin;
  } catch {
    /* absent or malformed; never return the supplied values */
  }
  const invalid = [
    !/^\d{1,40}$/.test(env.CORA_IG_APP_ID ?? '') ? 'CORA_IG_APP_ID' : null,
    !callback ? 'CORA_IG_REDIRECT_URI' : null,
    !origin ? 'CORA_ORIGIN' : null,
  ].filter(
    (key): key is string => !!key && !missing.includes(key as (typeof IG_OAUTH_ENV)[number])
  );
  return {
    configured: app && encryption && callback && origin,
    missing,
    invalid,
    app,
    encryption,
    callback,
    origin,
  };
}
export type InstagramRequestAddress = {
  url: string;
  host: string | null;
  origin: string | null;
  referer: string | null;
};
/** Host is the actual Next target; Origin/Referer are used only to detect a wrong entry address, never as authentication. Forwarded headers cannot override it. */
export function instagramRequestMatches(env: Env, request: InstagramRequestAddress) {
  if (!instagramOAuthConfig(env).configured) return false;
  try {
    const expected = new URL(env.CORA_ORIGIN!);
    if (request.host !== expected.host) return false;
    if (request.origin !== null && request.origin !== expected.origin) return false;
    const referer = request.referer === null ? null : new URL(request.referer);
    if (referer && referer.origin !== expected.origin) return false;
    // Same-origin browser fetch/navigation supplies Referer; direct requests must have the actual HTTPS origin.
    return (request.origin ?? referer?.origin ?? new URL(request.url).origin) === expected.origin;
  } catch {
    return false;
  }
}
export function requireInstagramRequest(env: Env, request: InstagramRequestAddress) {
  const config = instagramOAuthConfig(env);
  if (!config.configured)
    throw Object.assign(
      new Error(
        `Instagram 연결 설정을 확인해 주세요: ${[...config.missing, ...config.invalid].join(', ')}`
      ),
      { status: 503 }
    );
  if (!instagramRequestMatches(env, request))
    throw Object.assign(
      new Error(
        '설정된 HTTPS Cora 주소에서 로그인한 뒤 연결해 주세요. 현재 접속 주소로는 Instagram 승인 후 로그인 세션을 이어갈 수 없습니다.'
      ),
      { status: 403 }
    );
}
