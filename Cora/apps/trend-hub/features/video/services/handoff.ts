// 제작 요청 묶음과 영상 편집 문서를 서로 바꾸는 서버 전용 코드.
import type { ProductionPacket } from '@/lib/cora/production-request-model';
import {
  validateVideoDoc,
  captionsFromText,
  type VideoDoc,
} from '@/features/video/utils/scene-doc';
import { estimateNarrationSeconds } from '@/lib/cora/video/narration';
import { VOICE_SCENE_ESTIMATE } from '@/features/video/utils/video-template';

/**
 * 작업 3: Cora 요청함 뒤의 제작 모듈로서의 영상 편집기. 확정된 묶음은 요청한 영상마다
 * 내레이션 문서 하나(개요 단계마다 장면 하나)가 되고, 저장된 문서는 렌더 파일이 아니라
 * `cora-editor-scenes-v1` 편집 가능한 장면으로 돌려보낸다.
 */
const SLIDE_IMAGE_MAX = 400000;
export function docsFromPacket(p: ProductionPacket): VideoDoc[] {
  const plan = p.campaign.plan,
    steps = plan.outline
      .split('\n')
      .map(x => x.trim())
      .filter(Boolean);
  const accent = /^#[0-9a-fA-F]{6}$/.test(p.brandRules.accent) ? p.brandRules.accent : '#205b4a';
  return Array.from({ length: plan.count }, () =>
    validateVideoDoc({
      ratio: '9:16',
      font: 'pretendard',
      brand: p.brandRules.name.slice(0, 60),
      accent,
      captionStyle: 'brand-box',
      transition: 'fade',
      scenes: Array.from({ length: plan.slideCount }, (_, i) => {
        const narration = (steps[i] ?? (i === 0 ? plan.title : '')).slice(0, 1000);
        const seconds = Math.min(
          30,
          Math.max(VOICE_SCENE_ESTIMATE, Math.ceil(estimateNarrationSeconds(narration) + 1))
        );
        return {
          id: `scene-${i + 1}`,
          headline: i === 0 ? plan.title.slice(0, 120) : '',
          body: '',
          background: accent,
          captions: captionsFromText(narration, seconds),
          narration,
          motion: i === 0 ? 'zoom' : 'fade',
          seconds,
        };
      }),
    })
  );
}

export function scenesResult(docs: VideoDoc[], p: ProductionPacket) {
  const plan = p.campaign.plan;
  if (docs.length !== plan.count)
    throw new Error(
      `이 제작 요청은 영상 ${plan.count}개를 함께 제출해야 합니다. 지금 ${docs.length}개입니다.`
    );
  return {
    format: 'cora-editor-scenes-v1',
    videos: docs.map(d => {
      if (d.scenes.length !== plan.slideCount)
        throw new Error(`제작 요청은 장면 ${plan.slideCount}개입니다. 장면 수를 맞춰 주세요.`);
      return {
        caption: [plan.title, plan.captionNotes].filter(Boolean).join('\n\n').slice(0, 2200),
        design: {
          ratio: d.ratio === '4:5' || d.ratio === '1:1' ? d.ratio : '9:16',
          template: 'editorial',
          font: 'sans',
          textScale: 1,
        },
        scenes: d.scenes.map(s => {
          const subtitle = s.captions
              .map(c => c.text)
              .join('\n')
              .slice(0, 200),
            keyword = s.keywords?.find(k => subtitle.includes(k));
          // Cora의 장면 계약은 1~10초의 정수 초만 담고, 편집 문서는 정확한 시각을 유지한다.
          const scene: Record<string, unknown> = {
            id: s.id,
            headline: (s.headline || ' ').slice(0, 80),
            body: s.body.slice(0, 500),
            seconds: Math.min(10, Math.max(1, Math.round(s.seconds))),
            subtitle,
          };
          if (keyword) scene.keyword = keyword;
          if (s.image && s.image.length <= SLIDE_IMAGE_MAX) scene.image = s.image;
          return scene;
        }),
      };
    }),
  };
}
