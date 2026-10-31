const name = e => {
  const l = e.getAttribute('aria-label');
  if (l) return l;
  const lb = e.getAttribute('aria-labelledby');
  if (lb)
    return lb
      .split(' ')
      .map(id => document.getElementById(id)?.textContent || '')
      .join(' ')
      .trim();
  if (e.labels && e.labels.length)
    return [...e.labels]
      .map(x => x.textContent)
      .join(' ')
      .trim();
  if (e.closest('label')) return e.closest('label').textContent.trim();
  const t = (e.textContent || '').trim();
  if (t) return t;
  const img = e.querySelector('img[alt]');
  if (img) return img.alt;
  return e.getAttribute('title') || '';
};
const bad = [];
for (const e of document.querySelectorAll(
  'button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=tab],[role=radio]'
)) {
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height) continue;
  const n = name(e).replace(/\s+/g, ' ');
  if (!n || /^[↶↷↺↻←→✕×✓…·\-–]+$/.test(n))
    bad.push(
      e.tagName +
        (e.type ? '[' + e.type + ']' : '') +
        ' "' +
        n +
        '" ' +
        String(e.className)
          .replace(/__[A-Za-z0-9_-]+/g, '')
          .slice(0, 30)
    );
}
const small = [];
for (const e of document.querySelectorAll(
  'button,a[href],input[type=checkbox],input[type=radio],select'
)) {
  const r = e.getBoundingClientRect();
  if (r.width && r.height && (r.width < 24 || r.height < 24))
    small.push(
      e.tagName +
        ' ' +
        Math.round(r.width) +
        'x' +
        Math.round(r.height) +
        ' "' +
        (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 16) +
        '"'
    );
}
return { unnamed: bad.slice(0, 30), small: small.slice(0, 30) };
