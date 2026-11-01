// AI로 사진 만들기(카드 한 장·영상 장면 하나): 사람이 적은 한 줄 설명을 그림 AI 지시문으로. 화면·서버가 같이 쓴다.
import { NO_TEXT_RULE, accentWord } from './photo-plan';
import { imageRuleLines } from '@/features/video';

export type QuickTarget = 'card' | 'video';
export const QUICK_IMAGE_MAX = 300;
/** 비율 → 공급사 그림 크기. */
export function quickImageSize(
  ratio: string | undefined
): 'portrait_4_3' | 'portrait_16_9' | 'landscape_16_9' | 'square_hd' {
  return ratio === '9:16'
    ? 'portrait_16_9'
    : ratio === '16:9'
      ? 'landscape_16_9'
      : ratio === '1:1'
        ? 'square_hd'
        : 'portrait_4_3';
}
/** 영상 장면 구도(잘 된 영상의 특징 S5·S14·S15, success-rules.ts): 세로 숏폼은 주인공을 위 3분의 2에, 자막 자리는 비운다. 가로는 16:9 넓은 장면. */
export function videoFrameLines(ratio: string | undefined) {
  const format = ratio === '16:9' ? 'long' : 'short';
  return [
    ratio === '16:9'
      ? 'Wide 16:9 horizontal composition with clear depth; the subject reads instantly on a laptop or TV.'
      : 'Tall 9:16 vertical composition made for a phone screen.',
    ...imageRuleLines(format).filter(l => !/second, closer shot/.test(l)),
  ];
}
export const QUICK_STYLE_MAX = 200;
/** 실제로 찍은 사진처럼(11/1 사용자 요청: 레퍼런스 릴스는 꽉 찬 실사 사진이다). */
export const REAL_PHOTO_RULE =
  'No CGI, no 3D render, no illustration, no painting, no cartoon, no collage; true-to-life skin, fabric and material textures, slight natural film grain, imperfect real-world framing.';
const PHOTO_STYLE =
  'Candid real-life photo shot on 35mm film or a phone, natural light, shallow depth of field, warm true-to-life tones, one clear subject, uncluttered background.';
/** 대본이 그림체 화풍(일러스트·3D·애니 등)을 주면 쓰지 않는다. 사진 화풍만 장면마다 같이 쓴다. */
const DRAWN_STYLE =
  /illustrat|vector|3d|render|cartoon|anime|manga|paint|drawing|sketch|clay|isometric|cgi|pixel art|watercolou?r|flat design/i;
/** 설명한 상황을 그대로 그린다(플레이테스터 10/27: "좌절하는 사람"을 넣었는데 음료 사진이 나옴). 얼굴은 알아볼 수 없게. */
export const SITUATION_FIRST =
  'Depict the described situation literally and specifically; never replace it with unrelated food, drinks or cafe scenes. If a person is part of the situation, show them from behind, in silhouette or cropped so no face is recognisable, and let posture, hands and surroundings carry the emotion.';
/** 그림 AI(FLUX)는 영어 지시를 가장 잘 따른다. 한글 설명을 영어 장면 한 줄로 바꾸는 글 AI 지시문. */
export const hasHangul = (s: string) => /[가-힣]/.test(s);
export function translateScenePrompt(korean: string) {
  return [
    'Rewrite this Korean image request as ONE concrete English scene description (at most 40 words) for a photo generator.',
    "Keep the meaning literally. If it is about a person's feeling or situation, describe their posture, setting and props. Do not add text, logos or brand names.",
    'Reply with the English sentence only.',
    '',
    `<request>${Array.from(korean).slice(0, QUICK_IMAGE_MAX).join('')}</request>`,
  ].join('\n');
}
/** 설명이 비면 카드·장면 글로 장면을 만든다. 글자는 그리지 않는다. style(영상 전체 화풍)이 있으면 모든 장면에 같은 화풍을 쓴다. */
export function quickImagePrompt(o: {
  description: string;
  headline?: string;
  body?: string;
  brand?: string;
  accent?: string;
  target: QuickTarget;
  ratio?: string;
  style?: string;
}) {
  const d = o.description.trim(),
    topic = [o.headline, o.body].filter(x => x?.trim()).join(' — '),
    given = Array.from((o.style ?? '').trim())
      .slice(0, QUICK_STYLE_MAX)
      .join(''),
    style = DRAWN_STYLE.test(given) ? '' : given;
  if (!d && !topic) throw new Error('어떤 사진이 필요한지 한 줄로 적어 주세요.');
  if (Array.from(d).length > QUICK_IMAGE_MAX)
    throw new Error(`사진 설명은 ${QUICK_IMAGE_MAX}자 이내로 적어 주세요.`);
  const video = o.target === 'video';
  return [
    `Real photograph, not an illustration: a candid shot taken with a real camera for ${video ? (o.ratio === '16:9' ? 'a scene of a horizontal YouTube video' : 'a scene of a short vertical brand video') : 'an Instagram card-news post'} by ${o.brand?.trim() || 'a small local brand'}.`,
    d
      ? `Subject (written in Korean or English; depict it visually and never write it): ${d}.`
      : `Topic (Korean, depict the situation visually and never write it): ${Array.from(topic).slice(0, 200).join('')}.`,
    style
      ? `Photographic style shared by every scene of this video: ${style}. Natural light, one clear subject, uncluttered background.`
      : PHOTO_STYLE,
    REAL_PHOTO_RULE,
    ...(video ? videoFrameLines(o.ratio) : []),
    SITUATION_FIRST,
    (o.accent ? accentWord(o.accent) : '').trim(),
    NO_TEXT_RULE,
  ]
    .filter(Boolean)
    .join(' ');
}
