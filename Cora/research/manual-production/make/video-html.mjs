import { FORMATS } from '../lib/manifest.mjs';
import { motifCss } from './motif.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function sceneHtml(brief, scene, format) {
  const { width: W, height: H } = FORMATS[format];
  const { primary, secondary } = brief.visual;
  const short = format === 'short';
  // 숏폼: 제목은 위 15% 아래부터(안전 영역), 롱폼: 왼쪽 위 장 제목 + 가운데 제목
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
html,body{margin:0;width:${W}px;height:${H}px;overflow:hidden}
body{font-family:'Apple SD Gothic Neo',sans-serif;background:${primary};color:#fff;-webkit-font-smoothing:antialiased}
.wrap{position:absolute;inset:0;padding:${short ? `${Math.round(H * 0.18)}px 90px 0` : '90px 120px'};box-sizing:border-box}
.brand{font-size:${short ? 34 : 30}px;font-weight:700}
.bar{width:110px;height:12px;background:${secondary};border-radius:6px;margin:26px 0 40px}
h1{font-size:${short ? 84 : 76}px;line-height:1.22;font-weight:800;margin:0;word-break:keep-all;text-wrap:balance;max-width:${short ? 900 : 1500}px}
.chapter{position:absolute;top:90px;right:120px;font-size:30px;font-weight:700;color:${secondary}}
.motif{position:absolute;inset:0}
.wrap{z-index:1}
</style></head><body><div class="motif ${brief.visual.motif}" style="${motifCss(brief.visual.motif, true)}"></div><div class="wrap"><div class="brand">${esc(brief.brand)}</div><div class="bar"></div><h1>${esc(scene.heading)}</h1></div>
${!short && scene.chapter ? `<div class="chapter">${esc(scene.chapter)}</div>` : ''}</body></html>`;
}

export function subtitleHtml(text, format) {
  const { width: W, height: H } = FORMATS[format];
  const short = format === 'short';
  const top = short ? Math.round(H * 0.60) : Math.round(H * 0.78);
  const maxH = short ? Math.round(H * 0.18) : Math.round(H * 0.15);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
html,body{margin:0;width:${W}px;height:${H}px;background:transparent;overflow:hidden}
.sub{position:absolute;left:50%;transform:translateX(-50%);top:${top}px;max-height:${maxH}px;max-width:${short ? 900 : 1600}px;box-sizing:border-box;
padding:22px 34px;border-radius:18px;background:rgba(0,0,0,.78);color:#fff;font-family:'Apple SD Gothic Neo',sans-serif;
font-size:${short ? 54 : 50}px;font-weight:700;line-height:1.35;text-align:center;word-break:keep-all}
</style></head><body><div class="sub">${esc(text)}</div></body></html>`;
}
