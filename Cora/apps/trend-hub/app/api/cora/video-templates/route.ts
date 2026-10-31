import { store } from '@/lib/db/store';
import { defineRoute } from '@/lib/http/route';
import { created } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import {
  LIMITS,
  settingsFromRender,
  validateTemplateName,
  validateTemplateSettings,
  videoErrors,
  videoStore,
} from '@/features/video/server';
export const runtime = 'nodejs';
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => ({ templates: videoStore().listTemplates(user.id) }),
});
/** F045/F046: POST {name, settings} or {name, fromVideoId} (settings taken from that rendered video's saved render settings). */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: videoErrors(),
  handler: async ({ input: b, user }) => {
    const name = validateTemplateName(b.name);
    if (videoStore().listTemplates(user.id).length >= LIMITS.templates)
      throw new Error(`템플릿은 ${LIMITS.templates}개까지 저장합니다.`);
    let settings,
      from: string | null = null;
    if (b.fromVideoId !== undefined) {
      const it = typeof b.fromVideoId === 'string' ? store().item(user.id, b.fromVideoId) : null;
      if (!it || it.kind !== 'video' || it.data.status !== 'ready')
        throw new Error('템플릿으로 만들 영상을 찾을 수 없습니다.');
      settings = settingsFromRender(it.data);
      from = it.id;
    } else settings = validateTemplateSettings(b.settings);
    if (settings.bgm && !videoStore().getAudio(user.id, settings.bgm.id))
      throw new Error('템플릿에 쓴 배경음악을 찾을 수 없습니다.');
    return created({ template: videoStore().addTemplate(user.id, name, settings, from) });
  },
});
