import { z } from 'zod';

// 검사 문구 기본값을 한국어로 둔다. 스키마가 직접 정한 문구가 있으면 그 문구가 먼저다.
z.config({
  customError: issue => {
    if (issue.code === 'invalid_type' && issue.input === undefined) return '꼭 채워 주세요.';
    if (issue.code === 'too_small' && issue.origin === 'string') return '너무 짧아요.';
    if (issue.code === 'too_big' && issue.origin === 'string') return '너무 길어요.';
    return '값을 확인해 주세요.';
  },
});

export const uuid = z.string().regex(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i, {
  error: 'ID 형식을 확인해 주세요.',
});
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, { error: '이메일 형식을 확인해 주세요.' });
/** 쿼리 문자열의 "1"/"true"를 불리언으로. */
export const flag = z.enum(['1', 'true', '0', 'false']).transform(v => v === '1' || v === 'true');
/** 본문이 객체이기만 하면 통과시키고, 세부 검사는 기능 코드가 한다(아직 스키마로 옮기지 않은 요청용). */
export const looseBody = z.looseObject({});
/** 화면이 들고 있는 로그인 사용자 ID. 세션과 다르면 라우트가 막는다. */
export const actorId = z.string().optional();
/** 브랜드(clientId) 하나를 정해 읽는 GET 쿼리. */
export const scopedQuery = z.object({ clientId: z.string().optional() });
/** 브랜드를 정해 보내는 작업 요청. action별 세부 검사는 기능 코드가 한다. */
export const scopedAction = z.looseObject({
  clientId: z.string().optional().catch(undefined),
  action: z.string().optional(),
  postId: z.string().optional().catch(undefined),
});
