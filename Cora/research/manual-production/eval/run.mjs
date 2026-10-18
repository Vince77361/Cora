import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadBriefs } from '../lib/brief.mjs';
import { validateManifest, FORMATS } from '../lib/manifest.mjs';
import { pngSize } from '../lib/png.mjs';
import { ocr, readingText } from '../lib/ocr.mjs';
import { probe, blackSegments, freezeSegments, loudness, frameAt } from '../lib/media.mjs';
import { layer1 } from './layer1.mjs';
import { layer2Text, layer2Contrast, videoTextChecks } from './layer2.mjs';

export async function evaluate(runDir) {
  const manifest = JSON.parse(await readFile(path.join(runDir, 'manifest.json'), 'utf8'));
  const bad = validateManifest(manifest);
  if (bad.length) throw new Error(`manifest 오류: ${bad.join(', ')}`);
  const briefs = await loadBriefs();
  const brief = briefs[manifest.brand], others = Object.values(briefs).filter(b => b.id !== manifest.brand);
  const f = FORMATS[manifest.format];
  let pngs, expected, l1probe, extraTexts, media = {};
  if (manifest.format === 'card') {
    pngs = manifest.cards.map(c => path.join(runDir, c.file));
    expected = manifest.cards.map(c => c.text ?? null);
    l1probe = { cards: await Promise.all(pngs.map(async p => pngSize(await readFile(p)))) };
    extraTexts = [manifest.caption];
  } else {
    const file = path.join(runDir, manifest.video.file);
    await mkdir(path.join(runDir, 'frames'), { recursive: true });
    pngs = [];
    for (const [i, s] of manifest.video.sentences.entries()) {
      const p = path.join(runDir, 'frames', `s${String(i + 1).padStart(3, '0')}.png`);
      await frameAt(file, (s.start + s.end) / 2, p);
      pngs.push(p);
    }
    expected = manifest.video.sentences.map(s => s.display);
    l1probe = await probe(file);
    extraTexts = manifest.video.sentences.flatMap(s => [s.display, s.heading ?? '']);
    media = { black: await blackSegments(file), freeze: await freezeSegments(file), loudness: await loudness(file) };
  }
  const boxes = await ocr(pngs, { robust: true });
  const boxesList = pngs.map(p => boxes[p]);
  await writeFile(path.join(runDir, 'ocr.json'), JSON.stringify(boxes));
  const l1 = layer1({ manifest, brief, others, texts: extraTexts, ocrTexts: boxesList.map(readingText), probe: l1probe });
  const threshold = manifest.format === 'card' ? 0.90 : 0.85;
  const t = layer2Text({ format: manifest.format, expected, boxesList, threshold });
  const c = await layer2Contrast({ pngs, boxesList, W: f.width, H: f.height });
  // 영상의 글자 일치(자막 동기·제목)는 영역별 검사로 대신한다.
  const v = manifest.format === 'card' ? null : videoTextChecks({ format: manifest.format, sentences: manifest.video.sentences, boxesList });
  const failures = [...t.failures.filter(f => !(v && f.check === 'glyph')), ...(v?.failures ?? []), ...c.failures];
  if (manifest.format !== 'card') {
    if (media.black.length) failures.push({ check: 'black', detail: media.black });
    if (media.freeze.length) failures.push({ check: 'freeze', detail: media.freeze });
    const L = media.loudness;
    if (!(Math.abs(L.integrated + 16) <= 2)) failures.push({ check: 'loudness', detail: L });
    if (!(L.truePeak <= -1)) failures.push({ check: 'truePeak', detail: L });
  }
  const result = { layer1: l1, layer2: { failures, metrics: { text: t.metrics, video: v?.metrics ?? null, contrast: c.metrics, media } }, pass12: l1.pass && failures.length === 0, ocrFile: 'ocr.json', evaluatedAt: new Date().toISOString() };
  const prev = await readFile(path.join(runDir, 'eval.json'), 'utf8').then(JSON.parse).catch(() => ({}));
  await writeFile(path.join(runDir, 'eval.json'), JSON.stringify({ ...prev, ...result }, null, 2));
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await evaluate(path.resolve(process.argv[2]));
  console.log(JSON.stringify({ pass12: r.pass12, layer1: r.layer1.failures, layer2: r.layer2.failures }, null, 2));
}
