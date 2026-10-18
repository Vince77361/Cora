import { readdir, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDir } from '../lib/paths.mjs';

const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
export async function importRita({ brand, version, srcDir, cardTexts, caption, minutes, humanInterventions }) {
  const files = (await readdir(srcDir)).filter(f => /\.(png|jpe?g)$/i.test(f)).sort(natural);
  const dir = runDir(brand, 'card', 'rita', version);
  await rm(dir, { recursive: true, force: true });
  await mkdir(path.join(dir, 'cards'), { recursive: true });
  const cards = [];
  for (const [i, f] of files.entries()) {
    const name = `cards/${String(i + 1).padStart(2, '0')}${path.extname(f).toLowerCase() === '.png' ? '.png' : '.jpg'}`;
    await copyFile(path.join(srcDir, f), path.join(dir, name));
    cards.push({ file: name, text: cardTexts?.[i] ?? null });
  }
  const manifest = { brand, format: 'card', route: 'rita', version, cards, caption, video: null, minutes, humanInterventions, costKRW: 0,
    tools: ['rita-cardnews-web'], changes: `v${version}` };
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return dir;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [brand, version, srcDir, textsFile, captionFile, minutes, interventions] = process.argv.slice(2);
  const dir = await importRita({ brand, version: Number(version), srcDir, cardTexts: JSON.parse(await readFile(textsFile, 'utf8')), caption: await readFile(captionFile, 'utf8'), minutes: Number(minutes), humanInterventions: Number(interventions) });
  console.log(dir);
}
