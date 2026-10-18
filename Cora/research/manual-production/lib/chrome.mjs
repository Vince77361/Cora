import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { pngSize } from './png.mjs';
const run = promisify(execFile);
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function capture(htmlPath, pngPath, { width, height, transparent = false }) {
  const profile = await mkdtemp(path.join(tmpdir(), 'mp-chrome-'));
  try {
    await run(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
      `--user-data-dir=${profile}`, '--force-device-scale-factor=1', `--window-size=${width},${height}`,
      '--virtual-time-budget=3000', ...(transparent ? ['--default-background-color=00000000'] : []),
      `--screenshot=${pngPath}`, pathToFileURL(htmlPath).href,
    ], { timeout: 60000 });
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
  const size = pngSize(await readFile(pngPath));
  if (size.width !== width || size.height !== height) throw new Error(`캡처 크기 ${size.width}x${size.height}, 기대 ${width}x${height}`);
}
