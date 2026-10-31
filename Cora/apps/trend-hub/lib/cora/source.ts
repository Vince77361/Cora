import { lookup } from 'node:dns/promises';
import https from 'node:https';
export function publicIPv4(ip: string) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const p = ip.split('.').map(Number);
  return (
    p.every(n => n >= 0 && n <= 255) &&
    ![0, 10, 127].includes(p[0]) &&
    !(p[0] === 169 && p[1] === 254) &&
    !(p[0] === 172 && p[1] >= 16 && p[1] <= 31) &&
    !(p[0] === 192 && (p[1] === 168 || (p[1] === 0 && (p[2] === 0 || p[2] === 2)))) &&
    !(p[0] === 198 && (p[1] === 18 || p[1] === 19 || (p[1] === 51 && p[2] === 100))) &&
    !(p[0] === 203 && p[1] === 0 && p[2] === 113) &&
    !(p[0] === 100 && p[1] >= 64 && p[1] <= 127) &&
    p[0] < 224
  );
}
class SourceReadError extends Error {}
const sourceError = (message: string) =>
  new SourceReadError(message + ' 텍스트를 직접 붙여 넣어 주세요.');
function connectionError(error: unknown) {
  if (error instanceof SourceReadError) return error;
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
  return sourceError(
    /CERT|TLS|SSL|UNABLE_TO_VERIFY|DEPTH_ZERO_SELF_SIGNED/.test(code)
      ? '원문 서버의 HTTPS 인증을 확인할 수 없습니다.'
      : '원문 서버에 연결할 수 없습니다.'
  );
}
export type PublicSourceDependencies = { lookup: typeof lookup; get: typeof https.get };
/** Injected I/O is used only by isolated tests; the default reader keeps pinned public HTTPS requests. */
export function createPublicSourceReader(
  dependencies: PublicSourceDependencies = { lookup, get: https.get }
) {
  async function read(
    url: string,
    depth = 0
  ): Promise<{ title: string; text: string; url: string; truncated?: boolean }> {
    if (depth > 3) throw sourceError('원문 리디렉션 한도를 초과했습니다.');
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw sourceError('원문 주소를 확인해 주세요.');
    }
    if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443'))
      throw new Error('공개 HTTPS 주소만 가져올 수 있습니다.');
    let resolved: { address: string; family: number }[];
    try {
      resolved = await dependencies.lookup(u.hostname, { all: true, family: 4 });
    } catch {
      throw sourceError('원문 서버 주소를 확인할 수 없습니다.');
    }
    if (!resolved.length || resolved.some(a => !publicIPv4(a.address)))
      throw new Error('내부 네트워크 주소는 가져올 수 없습니다.');
    const result = await new Promise<{
      status: number;
      location?: string;
      content: string;
      mime?: string;
    }>((resolve, reject) => {
      const req = dependencies.get(
        u,
        {
          family: 4,
          headers: { 'User-Agent': 'Cora/0.1 source reader', Accept: 'text/html,text/plain' },
          lookup: (_hostname, _options, cb) => cb(null, resolved[0].address, 4),
        },
        res => {
          res.on('error', () => reject(sourceError('본문을 읽는 동안 연결이 끊어졌습니다.')));
          if ([301, 302, 303, 307, 308].includes(res.statusCode || 0)) {
            res.resume();
            resolve({ status: res.statusCode!, location: res.headers.location, content: '' });
            return;
          }
          const status = res.statusCode ?? 0;
          if (status !== 200) {
            res.resume();
            const message =
              status === 401 || status === 403
                ? '원문 서버가 접근을 제한했습니다.'
                : status === 404 || status === 410
                  ? '원문을 찾을 수 없습니다.'
                  : status === 429
                    ? '원문 서버가 요청을 제한했습니다.'
                    : status >= 500 && status <= 599
                      ? '원문 서버에 오류가 발생했습니다.'
                      : '원문 서버가 본문을 읽을 수 없는 응답을 보냈습니다.';
            reject(sourceError(message));
            return;
          }
          const contentType = String(res.headers['content-type'] ?? ''),
            mime = contentType.split(';')[0].trim().toLowerCase();
          const charset = contentType
            .match(/;\s*charset\s*=\s*([^;]+)/i)?.[1]
            ?.trim()
            .replace(/^["']|["']$/g, '')
            .toLowerCase();
          const encoding = String(res.headers['content-encoding'] ?? 'identity')
            .trim()
            .toLowerCase();
          if (!['text/html', 'text/plain'].includes(mime)) {
            res.resume();
            reject(sourceError('지원하지 않는 응답 형식입니다.'));
            return;
          }
          if (charset && !['utf-8', 'utf8', 'us-ascii'].includes(charset)) {
            res.resume();
            reject(sourceError('지원하지 않는 문자 인코딩입니다.'));
            return;
          }
          if (encoding !== 'identity') {
            res.resume();
            reject(sourceError('지원하지 않는 압축 형식입니다.'));
            return;
          }
          let total = 0;
          const chunks: Buffer[] = [];
          res.on('data', c => {
            total += c.length;
            if (total > 2_000_000) {
              req.destroy();
              reject(sourceError('원문이 너무 큽니다.'));
            } else chunks.push(c);
          });
          res.on('end', () => {
            if (total > 2_000_000) return;
            try {
              resolve({
                status: 200,
                mime,
                content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
                  Buffer.concat(chunks)
                ),
              });
            } catch {
              reject(sourceError('원문을 UTF-8 텍스트로 읽을 수 없습니다.'));
            }
          });
          res.on('aborted', () => reject(sourceError('본문을 읽는 동안 연결이 끊어졌습니다.')));
        }
      );
      req.setTimeout(10000, () => req.destroy(sourceError('원문 가져오기 시간 초과입니다.')));
      req.on('error', error => reject(connectionError(error)));
    }).catch(error => {
      throw connectionError(error);
    });
    if ([301, 302, 303, 307, 308].includes(result.status)) {
      if (!result.location) throw sourceError('원문 리디렉션 주소가 없습니다.');
      let redirected: string;
      try {
        redirected = new URL(result.location, u).href;
      } catch {
        throw sourceError('원문 리디렉션 주소를 확인해 주세요.');
      }
      return read(redirected, depth + 1);
    }
    // Plain text has no HTML tags or entities: preserve its literal interior before the existing bound.
    if (result.mime === 'text/plain') {
      const text = result.content.trim();
      if (text.length < 30) throw new Error('추출한 본문이 부족합니다. 직접 입력해 주세요.');
      return {
        title: u.hostname,
        text: text.slice(0, 16000),
        url: u.href,
        truncated: text.length > 16000,
      };
    }
    const decode = (s: string) =>
      s
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, ' ');
    const title = decode(
      result.content.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, ' ') ||
        u.hostname
    ).trim();
    const main =
      result.content.match(/<(?:article|main)\b[^>]*>([\s\S]*?)<\/(?:article|main)>/i)?.[1] ||
      result.content;
    const text = decode(
      main
        .replace(/<(script|style|nav|footer|header)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<\/(p|div|h[1-6]|li|section)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n/g, '\n')
    ).trim();
    if (text.length < 30) throw new Error('추출한 본문이 부족합니다. 직접 입력해 주세요.');
    return { title, text: text.slice(0, 16000), url: u.href, truncated: text.length > 16000 };
  }

  return read;
}
const publicReader = createPublicSourceReader();
export async function fetchPublic(url: string, depth = 0) {
  return publicReader(url, depth);
}
