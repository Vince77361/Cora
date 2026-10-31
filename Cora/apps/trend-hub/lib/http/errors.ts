/** 서버가 돌려주는 오류의 공용 모양: { error: { code, message, fields? } }. */
export type ApiErrorCode =
  | 'VALIDATION_FAILED'
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'NETWORK'
  | 'INTERNAL';

export type ApiErrorBody = {
  error: { code: ApiErrorCode; message: string; fields?: Record<string, string> };
};

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly status: number,
    readonly fields?: Record<string, string>,
    /** 오류 본문 맨 위에 함께 실을 값(예: 다음 행동 링크 next). */
    readonly extra?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const byStatus: Record<number, ApiErrorCode> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  429: 'RATE_LIMITED',
  503: 'UNAVAILABLE',
};
/** 상태 코드에 대응하는 오류 코드. 표에 없으면 4xx는 BAD_REQUEST, 그 밖은 INTERNAL. */
export function codeForStatus(status: number): ApiErrorCode {
  return byStatus[status] ?? (status >= 400 && status < 500 ? 'BAD_REQUEST' : 'INTERNAL');
}

export function errorBody(
  code: ApiErrorCode,
  message: string,
  fields?: Record<string, string>
): ApiErrorBody {
  return { error: fields ? { code, message, fields } : { code, message } };
}

export const DEFAULT_ERROR_MESSAGE = '요청을 처리하지 못했어요. 잠시 뒤 다시 해 주세요.';

/** 화면에 보여 줄 문구. envelope·옛 문자열 모양·Error·문자열을 모두 받는다. */
export function toErrorMessage(e: unknown, fallback: string = DEFAULT_ERROR_MESSAGE): string {
  if (typeof e === 'string' && e) return e;
  if (e instanceof Error && e.message) return e.message;
  if (e && typeof e === 'object' && 'error' in e) {
    const inner = (e as { error: unknown }).error;
    if (typeof inner === 'string' && inner) return inner;
    if (inner && typeof inner === 'object' && 'message' in inner) {
      const m = (inner as { message: unknown }).message;
      if (typeof m === 'string' && m) return m;
    }
  }
  return fallback;
}

/** 기능 코드가 던지는 옛 방식 오류를 ApiError로 바꾼다.
 * table에 있는 코드 문자열(NOT_FOUND 등)은 정한 상태·문구로, 그 밖의 Error는 문구 그대로 400으로 보낸다. */
export function legacyErrors(
  table: Record<string, { status: number; message: string }> = {},
  /** 표에 없는 오류를 문구 그대로 내보내지 않고 이 안내로 바꾼다. */
  unknownMessage?: string
) {
  return (e: unknown): ApiError | null => {
    if (!(e instanceof Error) || !e.message) return null;
    const hit = Object.hasOwn(table, e.message) ? table[e.message] : undefined;
    if (hit) return new ApiError(codeForStatus(hit.status), hit.message, hit.status);
    return new ApiError('BAD_REQUEST', unknownMessage ?? e.message, 400);
  };
}
