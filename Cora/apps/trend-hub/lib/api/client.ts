import { ApiError, codeForStatus, type ApiErrorCode } from '@/lib/http/errors';

export type ApiInit = RequestInit & {
  /** 보내면 JSON으로 직렬화하고 POST(따로 정하지 않았다면)로 보낸다. */
  json?: unknown;
};
type Deps = { fetch: typeof fetch };

const NETWORK_MESSAGE = '네트워크 연결을 확인한 뒤 다시 시도해 주세요.';

/** 응답 본문에서 오류를 꺼낸다. envelope·옛 문자열·알 수 없는 본문을 모두 받는다. */
function toApiError(status: number, body: unknown): ApiError {
  if (body && typeof body === 'object' && 'error' in body) {
    const { error, ...rest } = body as { error: unknown } & Record<string, unknown>;
    const extra = Object.keys(rest).length ? rest : undefined;
    if (error && typeof error === 'object' && 'message' in error) {
      const e = error as { code?: ApiErrorCode; message: string; fields?: Record<string, string> };
      return new ApiError(e.code ?? codeForStatus(status), e.message, status, e.fields, extra);
    }
    if (typeof error === 'string' && error)
      return new ApiError(codeForStatus(status), error, status, undefined, extra);
  }
  return new ApiError(
    codeForStatus(status),
    '요청을 처리하지 못했어요. 잠시 뒤 다시 해 주세요.',
    status
  );
}

/** 서버 JSON을 읽는다. 실패하면 ApiError(code·message·fields)를 던지고, 네트워크가 끊기면 NETWORK 코드로 던진다. */
export async function apiFetch<T>(
  url: string,
  init: ApiInit = {},
  deps: Deps = { fetch: (...a) => globalThis.fetch(...a) }
): Promise<T> {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  const request: RequestInit = { cache: 'no-store', ...rest, headers };
  if (json !== undefined) {
    headers.set('Content-Type', 'application/json');
    request.method ??= 'POST';
    request.body = JSON.stringify(json);
  }
  let res: Response;
  try {
    res = await deps.fetch(url, request);
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e;
    throw new ApiError('NETWORK', NETWORK_MESSAGE, 0);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw toApiError(res.status, body);
  return body as T;
}
