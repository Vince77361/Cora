// 템플릿을 이름·비율·디자인·글꼴 낱말로 찾는다.
import { CARD_FONTS } from '@/lib/cora/model';

export const TEMPLATE_LABELS = {
  reel: '사진 표지형',
  editorial: '에디토리얼',
  minimal: '미니멀',
  bold: '볼드',
  magazine: '매거진',
} as const;
export type TemplateSearchItem = {
  name: string;
  design: { ratio: string; template: keyof typeof TEMPLATE_LABELS; font?: string };
};

/** F021: 검색어의 모든 낱말이 이름·비율·디자인·글꼴 이름 중 어디엔가 있으면 맞는 템플릿이다. */
export function templateMatches(t: TemplateSearchItem, query: string) {
  const hay =
    `${t.name} ${t.design.ratio} ${TEMPLATE_LABELS[t.design.template]} ${t.design.template} ${CARD_FONTS.find(f => f.id === t.design.font)?.label ?? ''}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(w => hay.includes(w));
}
