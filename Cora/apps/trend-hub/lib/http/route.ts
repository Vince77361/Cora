import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { ZodType } from 'zod';
import '@/lib/schemas/common';
import { ApiError, codeForStatus, errorBody, type ApiErrorBody } from '@/lib/http/errors';
import { body as readBody, sameOrigin, user as sessionUser } from '@/lib/http/http';

type Account = NonNullable<ReturnType<typeof sessionUser>>;
type Auth = 'required' | 'none';
export type RouteContext<TIn, A extends Auth = Auth> = {
  input: TIn;
  /** auth가 'required'면 항상 있다. */
  user: A extends 'required' ? Account : Account | null;
  req: NextRequest;
  /** 주소의 [id] 같은 조각. */
  params: Record<string, string>;
};
export type RouteOptions<TIn, TOut, A extends Auth = Auth> = {
  /** 본문(POST 등) 또는 쿼리(GET)를 이 스키마로 검사한다. 없으면 검사하지 않는다. */
  input?: ZodType<TIn>;
  auth: A;
  /** 같은 출처 확인을 끄는 외부 호출용(예: 메타 콜백). 기본은 켬. */
  csrf?: boolean;
  /** 요청 본문 크기 상한(바이트). 기본 3MB. */
  maxBytes?: number;
  /** 상한을 넘었을 때 보여 줄 문구. */
  tooLarge?: string;
  /** 기능이 던지는 옛 방식 오류(문구·코드 문자열)를 ApiError로 바꾼다. 모르면 null. */
  mapError?: (e: unknown) => ApiError | null;
  handler: (ctx: RouteContext<TIn, A>) => Promise<TOut | Response>;
};
/** Next가 두 번째 인자로 넘기는 주소 조각. */
export type RouteParams = { params: Promise<Record<string, string>> };
export type RouteDeps = { user: (req: NextRequest) => Account | null | undefined };

const headers = { 'Cache-Control': 'private, no-store' };
const reply = (status: number, payload: unknown, extra?: Record<string, string>) =>
  NextResponse.json(payload, { status, headers: { ...headers, ...extra } });
const fail = (e: ApiError, extra?: Record<string, string>) =>
  reply(e.status, { ...errorBody(e.code, e.message, e.fields), ...e.extra }, extra);

/** 세션·같은 출처·입력 검사·오류 모양을 한곳에서 맡는 라우트 틀. */
export function defineRoute<TIn = undefined, TOut = unknown, A extends Auth = Auth>(
  o: RouteOptions<TIn, TOut, A>,
  deps: RouteDeps = { user: sessionUser }
): (req: NextRequest, route: RouteParams) => Promise<Response> {
  return async (req, route) => {
    const requestId = randomUUID().slice(0, 8);
    const extra = { 'X-Request-Id': requestId };
    try {
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      if (mutating && o.csrf !== false && !sameOrigin(req))
        throw new ApiError('FORBIDDEN', '같은 사이트에서 요청해 주세요.', 403);
      const u = deps.user(req) ?? null;
      if (o.auth === 'required' && !u)
        throw new ApiError('UNAUTHENTICATED', '로그인이 필요합니다.', 401);
      let input = undefined as TIn;
      if (o.input) {
        let raw: unknown;
        if (req.method === 'GET' || req.method === 'HEAD')
          raw = Object.fromEntries(req.nextUrl.searchParams);
        else
          try {
            raw = await readBody(req, o.maxBytes, o.tooLarge);
          } catch (e) {
            throw new ApiError(
              'BAD_REQUEST',
              e instanceof SyntaxError ? '요청 형식을 확인해 주세요.' : (e as Error).message,
              400
            );
          }
        const parsed = o.input.safeParse(raw);
        if (!parsed.success) {
          const fields: Record<string, string> = {};
          for (const issue of parsed.error.issues) {
            const key = issue.path.join('.') || '_';
            fields[key] ??= issue.message;
          }
          throw new ApiError(
            'VALIDATION_FAILED',
            Object.values(fields)[0] ?? '입력을 확인해 주세요.',
            400,
            fields
          );
        }
        input = parsed.data;
      }
      const out = await o.handler({
        input,
        user: u as RouteContext<TIn, A>['user'],
        req,
        params: (await route.params) ?? {},
      });
      if (out instanceof Response) {
        out.headers.set('X-Request-Id', requestId);
        return out;
      }
      return reply(200, out, extra);
    } catch (e) {
      if (e instanceof ApiError) return fail(e, extra);
      const mapped = o.mapError?.(e);
      if (mapped) return fail(mapped, extra);
      console.error('[route]', requestId, req.method, req.nextUrl.pathname, e);
      return reply(
        500,
        errorBody(
          'INTERNAL',
          `서버에서 문제가 생겼어요. 문의할 때 요청 번호 ${requestId}를 알려 주세요.`
        ),
        extra
      );
    }
  };
}

export type { ApiErrorBody };
export { codeForStatus };

/** 화면이 들고 있는 로그인 사용자와 지금 세션이 다르면 막는다(다른 계정 화면에서 온 요청 방지). */
export function assertSameActor(actorId: string | null | undefined, user: { id: string }) {
  if (actorId && actorId !== user.id)
    throw new ApiError('CONFLICT', '로그인 사용자가 바뀌었습니다. 다시 로그인해 주세요.', 409);
}

/** 새로 만들어졌음을 알리는 201 응답(결과 본문은 그대로). */
export const created = (data: unknown) =>
  NextResponse.json(data, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
