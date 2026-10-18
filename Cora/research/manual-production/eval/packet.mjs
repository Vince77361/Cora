import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { loadBriefs } from '../lib/brief.mjs';
import { TOOL_ROOT } from '../lib/paths.mjs';
const run = promisify(execFile);

const briefMd = b => [`# ${b.brand}`, `- 대상: ${b.audience}`, `- 목표: ${b.goal}`, `- 말투: ${b.tone}`, `- 시각 규칙: 주색 ${b.visual.primary}, 보조색 ${b.visual.secondary}, ${b.visual.mood}`, `- 사실:`, ...b.facts.map(f => `  - ${f.text}`), `- CTA: ${b.cta}`].join('\n');

export async function makePacket(runDirs, packetDir) {
  await mkdir(path.join(packetDir, 'briefs'), { recursive: true });
  await copyFile(path.join(TOOL_ROOT, 'eval', 'rubric.md'), path.join(packetDir, 'rubric.md'));
  const briefs = await loadBriefs();
  const key = {};
  for (const dir of runDirs) {
    const m = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const id = randomBytes(4).toString('hex');
    key[id] = dir;
    const out = path.join(packetDir, id);
    await mkdir(out, { recursive: true });
    const images = m.format === 'card' ? m.cards.map(c => path.join(dir, c.file))
      // 영상은 장면마다 첫 문장 시점의 프레임 한 장(설계 5절 '장면별 대표 프레임')
      : m.video.sentences.map((s, i) => ({ s, i })).filter(({ s, i }) => i === 0 || s.heading !== m.video.sentences[i - 1].heading)
          .map(({ i }) => path.join(dir, 'frames', `s${String(i + 1).padStart(3, '0')}.png`));
    for (const [i, src] of images.entries()) {
      await run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-map_metadata', '-1', '-frames:v', '1', path.join(out, `${String(i + 1).padStart(2, '0')}.png`)]);
    }
    if (m.format === 'card') await writeFile(path.join(out, 'caption.txt'), m.caption);
    // 화면 자막과 함께 실제로 들리는 낭독도 심사자에게 준다.
    else await writeFile(path.join(out, 'script.txt'), m.video.sentences.map(s => `화면: ${s.display}\n음성: ${s.narration}`).join('\n'));
    await writeFile(path.join(packetDir, 'briefs', `${m.brand}.md`), briefMd(briefs[m.brand]));
  }
  await writeFile(packetDir + '.key.json', JSON.stringify(key, null, 2));
  return { key };
}
