const ITEMS = ['hook', 'flow', 'brand', 'clarity', 'cta'];
export function aggregate(judges) {
  const ids = new Set(judges.flatMap(j => j.items.map(i => i.id)));
  const out = {};
  for (const id of ids) {
    const per = judges.map(j => ({ name: j.name, scores: j.items.find(i => i.id === id)?.scores ?? null }));
    const present = per.filter(p => p.scores);
    const all = present.flatMap(p => ITEMS.map(k => p.scores[k]));
    const mean = all.length ? Math.round((all.reduce((a, b) => a + b, 0) / all.length) * 100) / 100 : 0;
    let uncertain = present.length < judges.length;
    if (!uncertain) for (const k of ITEMS) {
      const vals = present.map(p => p.scores[k]);
      if (Math.max(...vals) - Math.min(...vals) >= 2) uncertain = true;
    }
    out[id] = { mean, perJudge: Object.fromEntries(per.map(p => [p.name, p.scores])), uncertain, pass: !uncertain && mean >= 4.0 };
  }
  return out;
}
