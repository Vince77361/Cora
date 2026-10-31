const out = [];
const main = document.querySelector('[data-view]') || document.body;
for (const e of main.querySelectorAll(
  'section, details, aside, [class*="panel"], [class*="inspector"]'
)) {
  const r = e.getBoundingClientRect();
  if (r.height < 40) continue;
  const h = e.querySelector('h1,h2,h3,h4,summary');
  out.push({
    tag: e.tagName,
    cls: String(e.className)
      .replace(/__[A-Za-z0-9_-]+/g, '')
      .slice(0, 40),
    title: (h?.textContent || '').trim().slice(0, 30),
    top: Math.round(r.top + scrollY),
    h: Math.round(r.height),
    depth: (() => {
      let d = 0,
        p = e.parentElement;
      while (p && p !== main) {
        if (p.matches('section,details,aside')) d++;
        p = p.parentElement;
      }
      return d;
    })(),
  });
}
return {
  pageH: document.documentElement.scrollHeight,
  sections: out.filter(o => o.depth <= 1).slice(0, 40),
};
