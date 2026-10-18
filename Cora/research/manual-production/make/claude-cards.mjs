import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { loadBriefs } from '../lib/brief.mjs';
import { runDir, TOOL_ROOT } from '../lib/paths.mjs';
import { capture } from '../lib/chrome.mjs';
import { cardHtml } from './card-html.mjs';
import { validateCardCopy } from './copy.mjs';

const [brand, versionArg, changes = ''] = process.argv.slice(2);
const version = Number(versionArg);
const started = Date.now();
const brief = (await loadBriefs())[brand];
const copy = JSON.parse(await readFile(path.join(TOOL_ROOT, 'copy', brand, `card-v${version}.json`), 'utf8'));
const errors = validateCardCopy(copy, brief);
if (errors.length) { console.error('대본 오류', errors); process.exit(1); }
const dir = runDir(brand, 'card', 'claude', version);
await rm(dir, { recursive: true, force: true });
await mkdir(path.join(dir, 'cards'), { recursive: true });
await mkdir(path.join(dir, 'html'));
const cards = [];
for (const [i, slide] of copy.slides.entries()) {
  const name = String(i + 1).padStart(2, '0');
  const html = path.join(dir, 'html', `${name}.html`);
  await writeFile(html, cardHtml(brief, slide, i, copy.slides.length));
  await capture(html, path.join(dir, 'cards', `${name}.png`), { width: 1080, height: 1350 });
  cards.push({ file: `cards/${name}.png`, text: `${brief.brand} ${slide.headline} ${slide.body} ${brief.topic}` });
}
const manifest = { brand, format: 'card', route: 'claude', version, cards, caption: copy.caption, video: null,
  minutes: Math.round((Date.now() - started) / 600) / 100, humanInterventions: 0, costKRW: 0, tools: ['claude-copy', 'html-template', 'chrome-headless'], changes: changes || `v${version}` };
await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(dir);
