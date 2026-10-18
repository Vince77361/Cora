import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { aggregate } from './aggregate.mjs';
const pkt = path.resolve(process.argv[2]);
const key = JSON.parse(await readFile(pkt + '.key.json', 'utf8'));
const judges = [];
for (const name of ['claude', 'codex']) {
  const f = path.join(path.dirname(pkt), `${path.basename(pkt)}.judge-${name}.json`);
  judges.push(await readFile(f, 'utf8').then(JSON.parse).catch(() => ({ name, items: [] })));
}
const agg = aggregate(judges);
for (const [id, dir] of Object.entries(key)) {
  const f = path.join(dir, 'eval.json');
  const e = JSON.parse(await readFile(f, 'utf8'));
  e.layer3 = { packet: path.basename(pkt), id, ...(agg[id] ?? { mean: 0, uncertain: true, pass: false }), reasons: Object.fromEntries(judges.map(j => [j.name, j.items.find(i => i.id === id)?.reasons ?? null])) };
  await writeFile(f, JSON.stringify(e, null, 2));
  console.log(path.relative(path.dirname(pkt), dir), e.layer3.mean, e.layer3.pass ? '합격' : e.layer3.uncertain ? '불확실' : '불합격');
}
