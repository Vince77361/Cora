import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const relLum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

export async function boxLuminances(png, box, W, H) {
  const x = Math.max(0, Math.floor(box.x * W)), y = Math.max(0, Math.floor(box.y * H));
  const w = Math.max(2, Math.min(W - x, Math.ceil(box.w * W))), h = Math.max(2, Math.min(H - y, Math.ceil(box.h * H)));
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', png, '-vf', `crop=${w}:${h}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 });
  const L = [];
  for (let i = 0; i + 2 < stdout.length; i += 3) L.push(relLum(stdout[i], stdout[i + 1], stdout[i + 2]));
  return L;
}

/**
 * 상자 안에서 가장 어두운 쪽(3% 분위)과 가장 밝은 쪽(97% 분위) 사이 WCAG 대비.
 * 글자와 배경이 상자의 두 끝 색이다. 중앙값을 배경으로 보면 글자가 상자의 절반쯤을 차지할 때
 * 글자 테두리의 중간색이 배경으로 잡혀 대비를 낮게 잰다.
 */
export function contrastOf(L) {
  const s = [...L].sort((a, b) => a - b);
  const q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return (q(0.97) + 0.05) / (q(0.03) + 0.05);
}
