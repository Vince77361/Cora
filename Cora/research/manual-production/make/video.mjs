import { statfs, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { FORMATS } from '../lib/manifest.mjs';
import { capture } from '../lib/chrome.mjs';
import { speak } from './tts.mjs';
import { sceneHtml, subtitleHtml } from './video-html.mjs';
const run = promisify(execFile);
const GAP = 0.3, FADE = 0.15, FPS = 30;
// 롱폼은 설명 영상이라 숏폼보다 천천히 읽는다(분당 낱말 수, macOS say -r).
export const RATE = { short: 185, long: 165 };
const defaultFree = async dir => { const s = await statfs(dir); return s.bavail * s.bsize; };

export async function buildVideo({ brief, script, format, outDir, freeBytes = defaultFree }) {
  await mkdir(outDir, { recursive: true });
  if ((await freeBytes(outDir)) < 2e9) throw new Error('디스크 여유 2GB 미만이라 영상 제작을 멈췄습니다.');
  const { width: W, height: H } = FORMATS[format];
  const work = path.join(outDir, 'work');
  await mkdir(work, { recursive: true });
  try {
    // 1. 음성과 시간표
    const sentences = [], audioList = [];
    const gapWav = path.join(work, 'gap.wav');
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=stereo`, '-t', String(GAP), '-c:a', 'pcm_s16le', gapWav]);
    let t = 0;
    const scenes = [];
    for (const [si, scene] of script.scenes.entries()) {
      const sceneStart = t, items = [];
      for (const [ji, s] of scene.sentences.entries()) {
        const wav = path.join(work, `a${si}_${ji}.wav`);
        const dur = await speak(s.narration, wav, { rate: RATE[format] });
        audioList.push(wav, gapWav);
        items.push({ ...s, heading: scene.heading, start: t, end: t + dur });
        t += dur + GAP;
      }
      scenes.push({ scene, start: sceneStart, end: t, items });
      sentences.push(...items);
    }
    // 2. 장면별 영상
    const clips = [];
    for (const [si, sc] of scenes.entries()) {
      const D = sc.end - sc.start, frames = Math.round(D * FPS);
      const bgHtml = path.join(work, `s${si}.html`), bgPng = path.join(work, `s${si}.png`);
      await writeFile(bgHtml, sceneHtml(brief, sc.scene, format));
      await capture(bgHtml, bgPng, { width: W, height: H });
      const inputs = ['-i', bgPng], filters = [`[0]scale=${W * 2}:-1,zoompan=z='1+0.06*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}[z0]`];
      let last = 'z0';
      for (const [ji, it] of sc.items.entries()) {
        const subHtml = path.join(work, `s${si}_${ji}.html`), subPng = path.join(work, `s${si}_${ji}.png`);
        await writeFile(subHtml, subtitleHtml(it.display, format));
        await capture(subHtml, subPng, { width: W, height: H, transparent: true });
        inputs.push('-loop', '1', '-i', subPng);
        const a = (it.start - sc.start).toFixed(3), b = (it.end - sc.start).toFixed(3);
        filters.push(`[${last}][${ji + 1}]overlay=0:0:enable='between(t,${a},${b})'[o${ji}]`);
        last = `o${ji}`;
      }
      // 진행 막대: 화면이 멈춰 보이지 않게 하는 실제 움직임(글자가 아님)
      filters.push(`color=c=${brief.visual.secondary}:s=${W}x10:r=${FPS}:d=${D.toFixed(3)}[bar]`, `[${last}][bar]overlay=x='-${W}+${W}*t/${D.toFixed(3)}':y=${H - 10}:shortest=1[p]`);
      filters.push(`[p]fade=t=in:st=0:d=${FADE},fade=t=out:st=${(D - FADE).toFixed(3)}:d=${FADE},format=yuv420p[v]`);
      const clip = path.join(work, `clip${si}.mp4`);
      await run('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[v]', '-t', D.toFixed(3), '-r', String(FPS), '-c:v', 'libx264', '-crf', '20', '-preset', 'medium', clip], { maxBuffer: 1 << 26 });
      clips.push(clip);
    }
    // 3. 이어 붙이기와 음성 결합
    const vlist = path.join(work, 'v.txt'), alist = path.join(work, 'a.txt');
    await writeFile(vlist, clips.map(c => `file '${c}'`).join('\n'));
    await writeFile(alist, audioList.map(a => `file '${a}'`).join('\n'));
    const file = path.join(outDir, 'video.mp4');
    await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', vlist, '-f', 'concat', '-safe', '0', '-i', alist,
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-shortest', file], { maxBuffer: 1 << 26 });
    return { file, sentences, duration: t };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
