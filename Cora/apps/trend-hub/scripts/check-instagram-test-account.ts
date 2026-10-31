// Temporary owner-account read verification. Never writes Cora DB or publishes.
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { IG_API_VERSION } from '../lib/cora/publishing/instagram';
import { collectInstagramSnapshot } from '../lib/cora/instagram-snapshot';

export async function checkInstagramTestAccount(
  token: string,
  transport: typeof fetch = fetch,
  now = Date.now()
) {
  let requests = 0,
    accountVerified = false;
  const result = (ok: boolean, postCount = 0, followersAvailable = false) => ({
    ok,
    expectedAccount: 'bdm.lab',
    accountVerified,
    postCount,
    followersAvailable,
    externalRequests: requests,
    databaseWrites: 0,
    published: 0,
    oauthConnectionVerified: false,
    note: ok
      ? '테스트 토큰으로 계정·게시물 읽기를 확인했습니다. Cora OAuth 연결과 진단 저장은 별도입니다.'
      : token
        ? '테스트 계정 읽기에 실패했습니다. 토큰 권한·계정·만료를 확인해 주세요. 원문 오류와 자격증명은 출력하지 않습니다.'
        : '개인 설정 파일에 임시 테스트 토큰이 필요합니다.',
  });
  if (!token.trim() || token.length > 12000) return result(false);
  const guarded: typeof fetch = async (input, init) => {
    const u = new URL(String(input));
    if (
      u.protocol !== 'https:' ||
      u.hostname !== 'graph.instagram.com' ||
      u.username ||
      u.password ||
      u.searchParams.has('access_token') ||
      requests >= 3
    )
      throw new Error('READ_REQUEST_BLOCKED');
    requests++;
    return transport(input, {
      ...init,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
  };
  try {
    const r = await guarded(
      'https://graph.instagram.com/' + IG_API_VERSION + '/me?fields=user_id,username',
      { headers: { Authorization: 'Bearer ' + token } }
    );
    if (!r.ok) return result(false);
    const text = await r.text();
    if (text.length > 100000) return result(false);
    const me = JSON.parse(text);
    if (
      me?.username !== 'bdm.lab' ||
      typeof me.user_id !== 'string' ||
      !/^\d{1,40}$/.test(me.user_id)
    )
      return result(false);
    accountVerified = true;
    const snapshot = await collectInstagramSnapshot(
      me.user_id,
      token,
      {
        periodStart: '2000-01-01T00:00:00.000Z',
        periodEnd: new Date(now).toISOString(),
        timezone: 'Asia/Seoul',
        theme: '임시 실제 계정 읽기 검수',
        limit: 3,
      },
      guarded,
      now
    );
    if (snapshot.handle !== 'bdm.lab') return result(false);
    return result(true, snapshot.posts.length, snapshot.followers !== null);
  } catch {
    return result(false);
  }
}
export async function readInstagramTestToken(file: string) {
  const info = await stat(file);
  if (
    !info.isFile() ||
    (info.mode & 0o077) !== 0 ||
    (typeof process.getuid === 'function' && info.uid !== process.getuid())
  )
    throw new Error('PRIVATE_FILE_REQUIRED');
  let token = '';
  for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
    const m = /^\s*CORA_IG_TEST_ACCESS_TOKEN\s*=\s*(.*)\s*$/.exec(line);
    if (m) token = m[1].replace(/^(['"])(.*)\1$/, '$2');
  }
  return token;
}
if (process.argv[1] && path.basename(process.argv[1]) === 'check-instagram-test-account.ts') {
  readInstagramTestToken(path.join(homedir(), '.config/cora/secrets.env'))
    .then(token => checkInstagramTestAccount(token))
    .then(report => {
      console.log(JSON.stringify(report, null, 2));
      process.exitCode = report.ok ? 0 : 2;
    })
    .catch(() => {
      console.error(
        '개인 파일을 읽지 못했습니다. 소유자·권한600을 확인해 주세요. 비밀값은 출력하지 않았습니다.'
      );
      process.exitCode = 2;
    });
}
