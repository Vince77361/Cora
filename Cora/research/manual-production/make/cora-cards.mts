import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
// trend-hub 는 CommonJS 패키지라 ESM(.mts)에서는 이름 import 대신 모듈 객체로 받는다.
import * as modelMod from '../../../apps/trend-hub/lib/cora/model';
import * as artworkMod from '../../../apps/trend-hub/lib/cora/artwork';
const pick = (m: any) => (m.default && !m.outline && !m.artwork ? m.default : m);
const { ideasFor, outline } = pick(modelMod);
const { artwork } = pick(artworkMod);
// @ts-ignore — 같은 저장소의 ESM 도구
import { runDir, TOOL_ROOT } from '../lib/paths.mjs';
// @ts-ignore
import { capture } from '../lib/chrome.mjs';

const [brand, versionArg, ideaArg = '0'] = process.argv.slice(2);
const version = Number(versionArg);
const started = Date.now();
const brief = JSON.parse(await readFile(path.join(TOOL_ROOT, 'briefs', `${brand}.json`), 'utf8'));
const coraBrief = { brand: brief.brand, audience: brief.audience, goal: `${brief.goal}. ${brief.cta}`, material: brief.facts.map((f: { text: string }) => f.text).join('\n'), sourceUrl: '', accent: brief.visual.primary };
const idea = ideasFor(coraBrief)[Number(ideaArg)];
const draft = outline(coraBrief, idea);
const dir = runDir(brand, 'card', 'cora', version);
await rm(dir, { recursive: true, force: true });
await mkdir(path.join(dir, 'cards'), { recursive: true });
await mkdir(path.join(dir, 'svg'));
const cards = [];
for (const [i, slide] of draft.slides.entries()) {
  const name = String(i + 1).padStart(2, '0');
  const { svg } = artwork(slide, draft, i);
  const html = path.join(dir, 'svg', `${name}.html`);
  await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1080px;height:1350px;overflow:hidden">${svg}</body>`);
  await capture(html, path.join(dir, 'cards', `${name}.png`), { width: 1080, height: 1350 });
  cards.push({ file: `cards/${name}.png`, text: `${slide.headline} ${slide.body}` });
}
const manifest = { brand, format: 'card', route: 'cora', version, cards, caption: draft.caption, video: null,
  minutes: Math.round((Date.now() - started) / 600) / 100, humanInterventions: 0, costKRW: 0,
  tools: ['cora-outline(no-ai)', 'cora-artwork', 'chrome-headless'], changes: `v${version} idea=${idea.id}` };
await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(dir, `${cards.length}장`);
