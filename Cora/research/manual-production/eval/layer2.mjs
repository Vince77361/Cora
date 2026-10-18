import { similarity, normalize } from '../lib/text.mjs';
import { readingText } from '../lib/ocr.mjs';
import { FORMATS } from '../lib/manifest.mjs';
import { boxLuminances, contrastOf } from '../lib/pixels.mjs';
const EDGE = 0.005, LARGE = 0.035;

export function layer2Text({ format, expected, boxesList, threshold }) {
  const failures = [], metrics = [];
  const safe = FORMATS[format].safe;
  boxesList.forEach((boxes, i) => {
    const clipped = boxes.filter(b => b.x < EDGE || b.y < EDGE || b.x + b.w > 1 - EDGE || b.y + b.h > 1 - EDGE).map(b => b.text);
    if (clipped.length) failures.push({ check: 'clipped', index: i, detail: clipped });
    if (safe) {
      const out = boxes.filter(b => b.y < safe.top || b.y + b.h > safe.bottom).map(b => b.text);
      if (out.length) failures.push({ check: 'safeZone', index: i, detail: out });
    }
    if (expected[i] == null) { failures.push({ check: 'glyphUnmeasured', index: i }); metrics.push({ index: i, similarity: null }); return; }
    // robust OCR 이 같은 자리를 다르게 읽었으면(alts) 기대 문장에 가장 맞는 판독을 쓴다.
    const n = Math.max(0, ...boxes.map(b => b.alts?.length ?? 0));
    const sim = Math.max(...Array.from({ length: n + 1 }, (_, k) => similarity(expected[i], readingText(k ? boxes.map(b => ({ ...b, text: b.alts?.[k - 1] ?? b.text })) : boxes))));
    metrics.push({ index: i, similarity: Number(sim.toFixed(3)) });
    // 3~6자 짧은 문장은 한 글자만 틀려도 0.83 이하가 되므로 한 글자 오독은 허용한다(Vision 이 '장소' 를 '잠소' 로 반복 오독).
    const len = Array.from(normalize(expected[i])).length;
    const need = len >= 3 && len <= 6 ? Math.min(threshold, (len - 1) / len) : threshold;
    if (sim < need) failures.push({ check: 'glyph', index: i, detail: sim });
  });
  return { failures, metrics };
}

export async function layer2Contrast({ pngs, boxesList, W, H }) {
  const failures = [], metrics = [];
  for (let i = 0; i < pngs.length; i++) {
    let worst = Infinity;
    for (const b of boxesList[i]) {
      // 글자·숫자가 없는 상자(•, ·, — 같은 장식)는 읽을 글자가 아니므로 대비 대상이 아니다.
      if (!normalize(b.text)) continue;
      // 보조 판독에서만 나온 한 글자 상자(extra)는 흐린 장식을 글자로 오인한 것일 수 있어 대비를 재지 않는다('• C').
      // 두 글자 이상이면 실제 흐린 글자일 수 있으므로 잰다.
      if (b.extra && Array.from(normalize(b.text)).length < 2) continue;
      const ratio = contrastOf(await boxLuminances(pngs[i], b, W, H));
      const need = b.h >= LARGE ? 3 : 4.5;
      worst = Math.min(worst, ratio);
      if (ratio < need) failures.push({ check: 'contrast', index: i, detail: { text: b.text, ratio: Number(ratio.toFixed(2)), need } });
    }
    metrics.push({ index: i, minContrast: Number.isFinite(worst) ? Number(worst.toFixed(2)) : null });
  }
  return { failures, metrics };
}

// 영상: 자막은 자막 영역(숏폼 y ≥ 0.58, 롱폼 y ≥ 0.76) 글자로, 장면 제목은 그 위 영역 글자로만 확인한다.
// 화면 전체로 비교하면 제목과 자막이 같은 글일 때 서로를 대신해 통과한다.
export const SUBTITLE_BAND = { short: 0.58, long: 0.76 };
export function videoTextChecks({ format, sentences, boxesList }) {
  const band = SUBTITLE_BAND[format];
  const failures = [], metrics = [];
  sentences.forEach((s, i) => {
    const boxes = boxesList[i] ?? [];
    const sub = layer2Text({ format: 'long', expected: [s.display], boxesList: [boxes.filter(b => b.y >= band)], threshold: 0.85 });
    const head = s.heading ? layer2Text({ format: 'long', expected: [s.heading], boxesList: [boxes.filter(b => b.y < band)], threshold: 0.90 }) : { failures: [], metrics: [{ similarity: null }] };
    failures.push(...sub.failures.filter(f => f.check === 'glyph').map(f => ({ ...f, index: i })));
    failures.push(...head.failures.filter(f => f.check === 'glyph').map(f => ({ ...f, check: 'headingGlyph', index: i })));
    metrics.push({ index: i, subtitle: sub.metrics[0].similarity, heading: head.metrics[0].similarity });
  });
  return { failures, metrics };
}
