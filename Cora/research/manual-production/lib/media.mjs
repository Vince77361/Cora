import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const stderrOf = async args => { try { const r = await run('ffmpeg', args, { maxBuffer: 1 << 26 }); return r.stderr; } catch (e) { if (e.stderr) return e.stderr; throw e; } };

export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  const j = JSON.parse(stdout);
  const v = j.streams.find(s => s.codec_type === 'video');
  const [n, d] = v.r_frame_rate.split('/').map(Number);
  return { width: v.width, height: v.height, fps: n / d, duration: Number(j.format.duration), hasAudio: j.streams.some(s => s.codec_type === 'audio') };
}
export async function blackSegments(file, minSec = 0.5) {
  const err = await stderrOf(['-hide_banner', '-i', file, '-vf', `blackdetect=d=${minSec}:pix_th=0.10`, '-an', '-f', 'null', '-']);
  return [...err.matchAll(/black_start:([\d.]+)/g)].map(m => Number(m[1]));
}
export async function freezeSegments(file, minSec = 3) {
  const err = await stderrOf(['-hide_banner', '-i', file, '-vf', `freezedetect=n=0.001:d=${minSec}`, '-an', '-f', 'null', '-']);
  return [...err.matchAll(/freeze_start: ([\d.]+)/g)].map(m => Number(m[1]));
}
export async function loudness(file) {
  const err = await stderrOf(['-hide_banner', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const summary = err.slice(err.lastIndexOf('Summary:'));
  return { integrated: Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]), truePeak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]) };
}
export async function frameAt(file, sec, pngPath) {
  await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(sec), '-i', file, '-frames:v', '1', pngPath]);
}
