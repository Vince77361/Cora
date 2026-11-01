// 처음 제공하는 영상 템플릿 목록.
import type { VideoTemplate } from './video-template';

/** D54 첫 번째 템플릿: 카드 기반이며 AI 이미지 생성은 없다. 글자 수 제한은 D119를 따른다(경고만 하고 막지 않는다). */
export const STARTER_TEMPLATES: VideoTemplate[] = [
  {
    id: 'tutorial-carousel',
    name: '튜토리얼 캐러셀',
    kind: 'carousel',
    ratio: '4:5',
    description: '표지 한 장, 단계 설명 여러 장, 행동 요청 한 장으로 방법을 알려 줍니다.',
    fields: [
      { key: 'title', type: 'text', label: '표지 제목', required: true, maxChars: 30 },
      { key: 'brand', type: 'text', label: '브랜드 이름', required: true, maxChars: 30 },
      { key: 'cta', type: 'text', label: '행동 요청 문구', required: true, maxChars: 40 },
      { key: 'accent', type: 'color', label: '강조 색', required: false, default: '#205b4a' },
    ],
    repeatGroups: [
      {
        key: 'steps',
        label: '단계',
        min: 1,
        max: 8,
        default: 3,
        fields: [
          { key: 'heading', type: 'text', label: '단계 제목', required: true, maxChars: 20 },
          {
            key: 'description',
            type: 'longtext',
            label: '단계 설명',
            required: true,
            maxChars: 80,
          },
        ],
      },
    ],
    scenes: [
      {
        id: 'cover',
        seconds: 4,
        headline: '{{title}}',
        body: '{{brand}}',
        background: '{{accent}}',
        motion: 'fade',
      },
      {
        id: 'step',
        repeat: 'steps',
        seconds: 5,
        headline: '{{heading}}',
        body: '{{description}}',
        motion: 'slide',
      },
      {
        id: 'cta',
        seconds: 4,
        headline: '{{cta}}',
        body: '{{brand}}',
        background: '{{accent}}',
        motion: 'zoom',
      },
    ],
    captionStyle: 'basic',
    voice: false,
    transition: 'fade',
  },
  {
    id: 'quote-carousel',
    name: '인용 카드 캐러셀',
    kind: 'carousel',
    ratio: '4:5',
    description: '고객 후기나 인용문을 한 장에 하나씩 보여 주고 브랜드로 마무리합니다.',
    fields: [
      { key: 'brand', type: 'text', label: '브랜드 이름', required: true, maxChars: 30 },
      { key: 'accent', type: 'color', label: '배경 색', required: false, default: '#183e33' },
    ],
    repeatGroups: [
      {
        key: 'quotes',
        label: '인용',
        min: 1,
        max: 8,
        default: 3,
        fields: [
          { key: 'quote', type: 'longtext', label: '인용문', required: true, maxChars: 90 },
          { key: 'author', type: 'text', label: '말한 사람', required: false, maxChars: 30 },
        ],
      },
    ],
    scenes: [
      {
        id: 'quote',
        repeat: 'quotes',
        seconds: 5,
        headline: '{{quote}}',
        body: '{{author}}',
        background: '{{accent}}',
        motion: 'fade',
      },
      { id: 'end', seconds: 3, headline: '{{brand}}', background: '{{accent}}', motion: 'zoom' },
    ],
    captionStyle: 'basic',
    voice: false,
    transition: 'fade',
  },
  {
    id: 'photo-slideshow',
    name: '사진 슬라이드쇼',
    kind: 'slideshow',
    ratio: '9:16',
    description: '사진 한 장마다 짧은 자막을 붙여 이어 보여 줍니다.',
    fields: [{ key: 'brand', type: 'text', label: '브랜드 이름', required: true, maxChars: 30 }],
    repeatGroups: [
      {
        key: 'shots',
        label: '사진',
        min: 3,
        max: 10,
        default: 5,
        fields: [
          { key: 'photo', type: 'image', label: '사진', required: true },
          { key: 'caption', type: 'text', label: '자막', required: true, maxChars: 40 },
        ],
      },
    ],
    scenes: [
      {
        id: 'shot',
        repeat: 'shots',
        seconds: 3,
        image: '{{photo}}',
        caption: '{{caption}}',
        body: '{{brand}}',
        motion: 'zoom',
      },
    ],
    captionStyle: 'yellow',
    voice: false,
    transition: 'fade',
  },
  {
    id: 'narrated-scenes',
    name: '내레이션 장면 영상',
    kind: 'narrated',
    ratio: '9:16',
    description: '장면마다 낭독과 자막을 넣습니다. 사진이 없으면 브랜드 색 카드로 대신합니다.',
    fields: [
      { key: 'brand', type: 'text', label: '브랜드 이름', required: true, maxChars: 30 },
      { key: 'accent', type: 'color', label: '카드 색', required: false, default: '#205b4a' },
    ],
    repeatGroups: [
      {
        key: 'beats',
        label: '장면',
        min: 2,
        // 숏폼 한 장면 2~3초(11/1)·롱폼 20장까지: 장면 수 상한(MAX_SCENES)과 같게.
        max: 20,
        default: 3,
        fields: [
          { key: 'photo', type: 'image', label: '사진(선택)', required: false },
          { key: 'headline', type: 'text', label: '화면 제목', required: false, maxChars: 24 },
          { key: 'narration', type: 'longtext', label: '낭독 문장', required: true, maxChars: 200 },
        ],
      },
    ],
    scenes: [
      {
        id: 'beat',
        repeat: 'beats',
        seconds: 'voice',
        image: '{{photo}}',
        background: '{{accent}}',
        headline: '{{headline}}',
        caption: '{{narration}}',
        narration: '{{narration}}',
        motion: 'zoom',
      },
    ],
    captionStyle: 'brand-box',
    voice: true,
    transition: 'cut',
  },
];
