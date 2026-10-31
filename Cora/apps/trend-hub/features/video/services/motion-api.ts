import { store } from '@/lib/db/store';
import { audioPath } from './audio';
import { videoStore } from './db';
import { withUserLock } from './lock';
import { renderMotionVideo } from './motion-video';
import { enforceManifest, type MediaItem } from '../utils/manifest';
import { parseMotion } from '../utils/render-motion';
import { validateBgm } from '../utils/render-template';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;

/** F047: {title, lines[<=6], seconds 5-30, ratio, background?, color?, accent?, bgm?, strict?}. 결과는 보통 영상 항목이다. */
export function renderMotionRequest(userId: string, b: Body) {
  return withUserLock(userId, async () => {
    const input = parseMotion(b);
    const bgmIn = validateBgm(b.bgm);
    let bgm;
    const items: MediaItem[] = [];
    if (bgmIn) {
      const row = videoStore().getAudio(userId, bgmIn.id);
      if (!row) throw new Error('배경음악을 찾을 수 없습니다.');
      bgm = { ...bgmIn, file: audioPath(userId, row) };
      items.push({
        kind: 'bgm',
        ref: row.id,
        source: row.source as MediaItem['source'],
        license: row.license,
      });
    }
    const strict = b.strict === true || process.env.CORA_VIDEO_STRICT_MEDIA === '1';
    const manifest = enforceManifest(items, strict).items;
    const id = store().addItem(userId, 'video', '모션그래픽 영상', { status: 'rendering' }).id;
    try {
      const data = await renderMotionVideo(userId, id, input, bgm);
      const full = {
        ...data,
        manifest,
        strict,
        settingsVersion: 1,
        settings: { ...input, bgm: bgmIn },
        warnings: [] as string[],
      };
      store().updateItem(userId, id, full);
      return { id, ...full, url: `/api/cora/video/${id}` };
    } catch (e) {
      store().updateItem(userId, id, { status: 'failed' });
      throw e;
    }
  });
}
