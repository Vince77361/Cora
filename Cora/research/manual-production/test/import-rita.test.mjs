import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

test('Rita 결과를 순서대로 runDir 로 옮기고 manifest 를 쓴다', { timeout: 60000 }, async () => {
  const out = await mkdtemp(path.join(tmpdir(), 'mp-out-'));
  process.env.MP_OUT = out;
  const { importRita } = await import('../make/import-rita.mjs');
  const src = await mkdtemp(path.join(tmpdir(), 'mp-rita-'));
  for (const n of ['card_10', 'card_2', 'card_1']) await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=1080x1350', '-frames:v', '1', path.join(src, `${n}.png`)]);
  const dir = await importRita({ brand: 'cafe', version: 1, srcDir: src, cardTexts: ['a', null, 'c'], caption: '캡션', minutes: 7, humanInterventions: 1 });
  const m = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
  assert.deepEqual(m.cards.map(c => c.file), ['cards/01.png', 'cards/02.png', 'cards/03.png']);
  assert.deepEqual(m.cards.map(c => c.text), ['a', null, 'c']);
  assert.equal(m.route, 'rita'); assert.equal(m.humanInterventions, 1);
});
