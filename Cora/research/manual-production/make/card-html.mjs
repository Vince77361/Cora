import { motifCss } from './motif.mjs';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function cardHtml(brief, slide, index, total) {
  const { primary, secondary } = brief.visual;
  const strong = slide.kind === 'cover' || slide.kind === 'cta';
  // 본문 카드는 보조색을 흰색에 섞은 바탕(브리프 시각 규칙), 표지·CTA 는 주색.
  const bg = strong ? primary : `color-mix(in srgb, ${secondary} 30%, #ffffff)`, fg = strong ? '#ffffff' : '#1d1d1f';
  const h1 = slide.kind === 'cover' ? 92 : 68, p = slide.kind === 'cover' ? 46 : 42;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
html,body{margin:0;width:1080px;height:1350px;overflow:hidden}
body{font-family:'Apple SD Gothic Neo',sans-serif;background:${bg};color:${fg};-webkit-font-smoothing:antialiased}
.card{box-sizing:border-box;width:1080px;height:1350px;padding:120px 96px 100px;display:flex;flex-direction:column}
.brand{font-size:30px;font-weight:700;letter-spacing:.02em}
.bar{width:96px;height:10px;background:${strong ? secondary : primary};margin:28px 0 48px;border-radius:5px}
.fit{flex:1;overflow:hidden;display:flex;flex-direction:column;justify-content:${slide.kind === 'cover' ? 'center' : 'flex-start'}}
h1{font-size:${h1}px;line-height:1.25;font-weight:800;margin:0 0 40px;word-break:keep-all;text-wrap:balance}
.key{font-size:118px;line-height:1.1;font-weight:800;color:${primary};margin:0 0 36px;letter-spacing:-.02em}
.motif{position:absolute;inset:0}.card{position:relative;z-index:1}
p{font-size:${p}px;line-height:1.6;margin:0;white-space:pre-line;word-break:keep-all}
.foot{display:flex;justify-content:space-between;font-size:28px;font-weight:600}
.dots{display:flex;gap:12px;align-items:center}.dot{width:14px;height:14px;border-radius:7px;background:currentColor;opacity:.3}.dot.on{opacity:1}
</style></head><body><div class="motif ${brief.visual.motif}" style="${motifCss(brief.visual.motif, strong)}"></div><div class="card"><div class="brand">${esc(brief.brand)}</div><div class="bar"></div>
<div class="fit" id="fit"><h1>${esc(slide.headline)}</h1>${slide.key && !strong ? `<div class="key">${esc(slide.key)}</div>` : ''}<p>${esc(slide.body)}</p></div>
<div class="foot"><span>${esc(brief.topic)}</span><span class="dots">${Array.from({ length: total }, (_, i) => `<i class="dot${i === index ? ' on' : ''}"></i>`).join('')}</span></div></div>
<script>const f=document.getElementById('fit'),h=f.querySelector('h1'),p=f.querySelector('p');let hs=${h1},ps=${p};while(f.scrollHeight>f.clientHeight&&ps>30){hs=Math.max(48,hs-4);ps-=2;h.style.fontSize=hs+'px';p.style.fontSize=ps+'px';}</script>
</body></html>`;
}
