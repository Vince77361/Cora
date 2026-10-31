import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import {
  validateTemplateName,
  validateTemplateSettings,
  versionOf,
  videoErrors,
  videoStore,
} from '@/features/video/server';
export const runtime = 'nodejs';
const notFound = () => new ApiError('NOT_FOUND', '템플릿을 찾을 수 없습니다.', 404);
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    const t = videoStore().getTemplate(user.id, params.id);
    if (!t) throw notFound();
    return { template: t };
  },
});
/** F052: PATCH {expectedVersion, name?, settings?}. The write only succeeds when expectedVersion equals the stored version; otherwise 409 with currentVersion. */
export const PATCH = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors(),
  handler: async ({ input: b, user, params }) => {
    const expected = versionOf(b.expectedVersion);
    if (b.name === undefined && b.settings === undefined) throw new Error('바꿀 내용이 없습니다.');
    const settings = b.settings === undefined ? undefined : validateTemplateSettings(b.settings);
    if (settings?.bgm && !videoStore().getAudio(user.id, settings.bgm.id))
      throw new Error('템플릿에 쓴 배경음악을 찾을 수 없습니다.');
    const t = videoStore().updateTemplate(user.id, params.id, expected, {
      name: b.name === undefined ? undefined : validateTemplateName(b.name),
      settings,
    });
    if (!t) throw notFound();
    return { template: t };
  },
});
export const DELETE = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    if (!videoStore().deleteTemplate(user.id, params.id)) throw notFound();
    return { deleted: true };
  },
});
