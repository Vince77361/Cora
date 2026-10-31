import { NextResponse } from 'next/server';
import { store } from '@/lib/db/store';
import { legacyErrors } from '@/lib/http/errors';
import { user as sessionUser } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { brandPhotos } from '@/features/brands/server';
import { projectsQuery, validateDraft } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = defineRoute({
  auth: 'required',
  input: projectsQuery,
  handler: async ({ input, user }) => {
    // D121: 이 브랜드 저장 콘텐츠의 사진 목록(위치·해시만). 내가 열 수 있는 콘텐츠만 본다.
    if (input.photos === '1') {
      const clientId = input.clientId ?? '';
      const s = store();
      const ids = [...s.list(user.id), ...s.sharedProjects(user.id)]
        .filter(p => (p.clientId ?? '') === clientId)
        .slice(0, 60)
        .map(p => p.id);
      return {
        photos: brandPhotos(
          ids
            .map(id => s.getAccessible(user.id, id))
            .filter((p): p is NonNullable<typeof p> => !!p),
          clientId
        ),
      };
    }
    return { projects: [...store().list(user.id), ...store().sharedProjects(user.id)] };
  },
});
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: legacyErrors({
    UNAUTHORIZED: { status: 401, message: '현재 로그인으로 다시 확인해 주세요.' },
    NOT_FOUND: { status: 404, message: '고객사를 찾을 수 없습니다.' },
  }),
  handler: async ({ input, user, req }) => {
    const project = store().saveNewAccessible(
      user.id,
      validateDraft(input),
      () => sessionUser(req)?.id === user.id
    );
    return NextResponse.json({ project }, { status: 201 });
  },
});
