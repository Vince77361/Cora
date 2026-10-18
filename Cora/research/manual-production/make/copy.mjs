export function validateCardCopy(copy, brief) {
  const e = [], s = copy?.slides ?? [];
  if (s.length < 6 || s.length > 8) e.push('count');
  if (s[0]?.kind !== 'cover') e.push('cover');
  if (s.at(-1)?.kind !== 'cta' || !s.at(-1)?.body?.includes(brief.cta)) e.push('cta');
  s.forEach((x, i) => {
    if (!x.headline || Array.from(x.headline).length > 28) e.push(`headline:${i}`);
    if (Array.from(x.body ?? '').length > 120) e.push(`body:${i}`);
    if (x.key != null && (!x.key || Array.from(x.key).length > 14)) e.push(`key:${i}`);
  });
  if (!copy?.caption?.trim()) e.push('caption');
  return e;
}

export function validateVideoScript(script, format) {
  const e = [], scenes = script?.scenes ?? [];
  const sentences = scenes.flatMap(s => s.sentences ?? []);
  if (!scenes.length) e.push('scenes');
  const maxDisplay = format === 'short' ? 32 : 48;
  sentences.forEach((x, i) => {
    if (!x.display || Array.from(x.display).length > maxDisplay) e.push(`display:${i}`);
    if (!x.narration || /[0-9]/.test(x.narration)) e.push(`narration:${i}`);
  });
  scenes.forEach((s, i) => { if (!s.heading) e.push(`heading:${i}`); if (format === 'long' && !s.chapter) e.push(`chapter:${i}`); });
  return e;
}
