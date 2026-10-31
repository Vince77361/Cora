import type { AdResult } from './ad-creative';
import { defaultDesign, type Draft } from './model';
import { orderedLayers } from './editor/layers';

export interface MessageDifference {
  path: string;
  before: string | null;
  after: string | null;
}
export interface MessageComparison {
  kind: 'text-changed' | 'same-text-other-ratio' | 'same-text-same-ratio';
  literalTextEqual: boolean;
  ratio: { before: string; after: string; changed: boolean };
  differences: MessageDifference[];
  performanceEvidence: 'not-assessed';
}
export const MESSAGE_COMPARISON_LIMIT =
  '저장 문자열의 위치별 비교입니다. 같은 뜻인지, 사진·배치가 같은지, 광고 성과·A/B 결과가 있는지는 판단하지 않습니다.';
const words = (draft: Draft): Map<string, string> => {
  const out = new Map<string, string>([['caption', draft.caption]]);
  draft.slides.forEach((slide, i) => {
    const base = `slides[${i}]`;
    out.set(base + '.headline', slide.headline);
    out.set(base + '.body', slide.body);
    out.set(base + '.subtitle', slide.subtitle ?? '');
    orderedLayers(slide)
      .filter(l => l.type === 'text')
      .forEach((l, j) => out.set(base + `.textLayers[${j}].text`, l.text ?? ''));
  });
  return out;
};
function compare(
  before: Map<string, string>,
  after: Map<string, string>,
  a: string,
  b: string
): MessageComparison {
  const paths = [...new Set([...before.keys(), ...after.keys()])];
  const differences = paths
    .filter(p => before.get(p) !== after.get(p))
    .map(path => ({ path, before: before.get(path) ?? null, after: after.get(path) ?? null }));
  const literalTextEqual = differences.length === 0,
    changed = a !== b;
  return {
    kind: !literalTextEqual
      ? 'text-changed'
      : changed
        ? 'same-text-other-ratio'
        : 'same-text-same-ratio',
    literalTextEqual,
    ratio: { before: a, after: b, changed },
    differences,
    performanceEvidence: 'not-assessed',
  };
}
/** Pure inspection of already validated drafts. IDs, labels, geometry and typography never prove a message change. */
export function compareDraftMessages(before: Draft, after: Draft): MessageComparison {
  return compare(
    words(before),
    words(after),
    before.design?.ratio ?? defaultDesign.ratio,
    after.design?.ratio ?? defaultDesign.ratio
  );
}
/** Pairwise stored ad comparison includes the proposed hook and the editable draft, without rewriting either. */
export function inspectAdMessages(result: Pick<AdResult, 'concepts'>) {
  const rows = result.concepts.map(({ concept, draft }) => {
    const out = words(draft);
    out.set('concept.hook', concept.hook);
    out.set('concept.caption', concept.caption);
    concept.slides.forEach((s, i) => {
      out.set(`concept.slides[${i}].headline`, s.headline);
      out.set(`concept.slides[${i}].body`, s.body);
    });
    return { out, ratio: draft.design?.ratio ?? defaultDesign.ratio, label: concept.name };
  });
  const pairs = [];
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++)
      pairs.push({
        beforeIndex: i,
        afterIndex: j,
        labels: {
          before: rows[i].label,
          after: rows[j].label,
          changed: rows[i].label !== rows[j].label,
        },
        ...compare(rows[i].out, rows[j].out, rows[i].ratio, rows[j].ratio),
      });
  return { pairs, limit: MESSAGE_COMPARISON_LIMIT, performanceEvidence: 'not-assessed' as const };
}
