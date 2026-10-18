import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { loadBriefs } from '../lib/brief.mjs';
import { runDir, TOOL_ROOT } from '../lib/paths.mjs';
import { validateVideoScript } from './copy.mjs';
import { buildVideo } from './video.mjs';

const [brand, format, versionArg, changes = ''] = process.argv.slice(2);
const version = Number(versionArg);
const started = Date.now();
const brief = (await loadBriefs())[brand];
const script = JSON.parse(await readFile(path.join(TOOL_ROOT, 'copy', brand, `${format}-v${version}.json`), 'utf8'));
const errors = validateVideoScript(script, format);
if (errors.length) { console.error('대본 오류', errors); process.exit(1); }
const dir = runDir(brand, format, 'claude', version);
await rm(dir, { recursive: true, force: true });
const r = await buildVideo({ brief, script, format, outDir: dir });
const manifest = { brand, format, route: 'claude', version, cards: [], caption: '', video: { file: 'video.mp4', sentences: r.sentences },
  minutes: Math.round((Date.now() - started) / 600) / 100, humanInterventions: 0, costKRW: 0,
  tools: ['claude-script', 'macos-say-Yuna', 'chrome-headless', 'ffmpeg'], changes: changes || `v${version}` };
await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(dir, `${r.duration.toFixed(1)}초`);
