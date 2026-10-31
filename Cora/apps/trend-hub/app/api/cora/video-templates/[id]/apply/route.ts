import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { applyTemplate, videoErrors, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
/** POST {sceneCount} -> render settings (ratio, seconds per scene, subtitle style, bgm) to merge into the render request. Reads only; templateVersion lets the caller detect later edits. */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors(),
  handler: async ({ input: b, user, params }) => {
    if (
      !Number.isInteger(b.sceneCount) ||
      (b.sceneCount as number) < 2 ||
      (b.sceneCount as number) > 12
    )
      throw new Error('장면 수는 2~12입니다.');
    const t = videoStore().getTemplate(user.id, params.id);
    if (!t) throw new ApiError('NOT_FOUND', '템플릿을 찾을 수 없습니다.', 404);
    const warnings: string[] = [];
    const applied = applyTemplate(t.settings, b.sceneCount as number);
    if (applied.bgm && !videoStore().getAudio(user.id, applied.bgm.id)) {
      warnings.push('템플릿의 배경음악이 삭제되어 제외했습니다.');
      applied.bgm = null;
    }
    return { templateId: t.id, templateVersion: t.version, settings: applied, warnings };
  },
});
