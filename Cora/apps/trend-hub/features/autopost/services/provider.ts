// 자동 게시 전송(유비 10/30): 대기열 항목이 실제 게시로 기록됐으면 Instagram, 아니면 지금까지의 모의 전송.
// 실제 게시는 보내기 직전에 조건을 다시 확인하고, 카드 JPEG를 공개 주소(48시간)로 올린 뒤 Instagram 컨테이너를 만든다.
import type { CoraStore } from '@/lib/cora/store';
import type { Project } from '@/lib/cora/model';
import { localSimulation, type SimulationProvider } from '@/lib/cora/publishing/queue';
import { InstagramAdapter } from '@/lib/cora/publishing/instagram';
import { PublicMedia, publicMediaUrl } from '@/lib/cora/publishing/public-media';
import { renderCardJpegs } from '@/lib/cora/publishing/card-jpeg';
import { igOf } from '@/lib/cora/instagram-connect';
import { autopostOf } from './after-approval';
import { liveGate } from '../utils/rules';

type Render = (p: Project) => Promise<Buffer[]>;
/** 캡션: 저장된 캡션 그대로(Instagram 2,200자). */
export const captionOf = (p: Project) => String(p.caption ?? '').slice(0, 2200);

export function instagramQueueProvider(o: {
  userId: string;
  igUserId: string;
  origin: string | undefined;
  media: PublicMedia;
  adapter: InstagramAdapter;
  render?: Render;
  caption?: (p: Project) => string;
  recheck?: () => { live: boolean; reasons: string[] };
}): SimulationProvider {
  return {
    async submit(snapshot) {
      const gate = o.recheck?.();
      if (gate && !gate.live)
        return {
          state: 'failed',
          reason: `실제 게시 조건이 바뀌어 보내지 않았어요: ${gate.reasons[0]}`,
        };
      let urls: string[];
      // 카드를 그리거나 공개 주소를 만들지 못하면 아무것도 보내지 않았으므로 확실한 실패다.
      o.media.sweep();
      try {
        urls = (await (o.render ?? renderCardJpegs)(snapshot)).map(b =>
          publicMediaUrl(o.origin, o.media.put(o.userId, b))
        );
      } catch (e) {
        return {
          state: 'failed',
          reason: `카드 이미지를 준비하지 못했어요: ${e instanceof Error ? e.message : '알 수 없는 오류'}`,
        };
      }
      return o.adapter.submit({
        igUserId: o.igUserId,
        caption: (o.caption ?? captionOf)(snapshot),
        imageUrls: urls,
      });
    },
    status(id) {
      return o.adapter.status(id);
    },
  };
}

/** 대기열 항목마다 전송 방법을 고른다. 실제 게시 기록이 없거나 토큰이 없으면 실제로 보내지 않는다. */
export function autopostProviderFor(
  s: CoraStore,
  deps: {
    env?: Record<string, string | undefined>;
    transport?: typeof fetch;
    render?: Render;
  } = {}
) {
  const env = deps.env ?? process.env;
  return async (userId: string, queueId: string): Promise<SimulationProvider> => {
    const target = autopostOf(s).targetOf(userId, queueId);
    if (!target?.live) return localSimulation;
    const ig = igOf(s),
      account = ig.accounts(userId).find(a => a.igUserId === target.igUserId),
      token = account ? await ig.token(userId, target.igUserId) : null;
    if (!account || !token)
      return {
        async submit() {
          return {
            state: 'failed',
            reason: '게시할 Instagram 계정 연결이 끊겼어요. 다시 연결해 주세요.',
          };
        },
        async status(id) {
          return { state: 'unknown', submissionId: id };
        },
      };
    const settings = autopostOf(s).settings(userId, target.clientId);
    return instagramQueueProvider({
      userId,
      igUserId: target.igUserId,
      origin: env.CORA_ORIGIN,
      media: s.module('public-media', db => new PublicMedia(db)),
      adapter: new InstagramAdapter(token, deps.transport),
      render: deps.render,
      recheck: () =>
        liveGate({
          env,
          scopes: account.scopes,
          allowLive: settings.enabled && settings.allowLive,
        }),
    });
  };
}
