import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rm } from 'node:fs/promises';
import { probe } from '../lib/media.mjs';
const run = promisify(execFile);
export async function speak(text, wavPath, { voice = 'Yuna', rate = 185 } = {}) {
  const aiff = wavPath.replace(/\.wav$/, '.aiff');
  await run('say', ['-v', voice, '-r', String(rate), '-o', aiff, text]);
  await run('ffmpeg', ['-v', 'error', '-y', '-i', aiff, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', wavPath]);
  await rm(aiff, { force: true });
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wavPath]);
  return Number(stdout.trim());
}
