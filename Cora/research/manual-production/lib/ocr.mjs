import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TOOL_ROOT } from './paths.mjs';
const run = promisify(execFile);
const BIN = path.join(TOOL_ROOT, 'bin', 'ocr');

async function ensureBinary() {
  if (existsSync(BIN)) return;
  await mkdir(path.dirname(BIN), { recursive: true });
  await run('swiftc', ['-O', path.join(TOOL_ROOT, 'tools', 'ocr.swift'), '-o', BIN], { timeout: 300000 });
}

async function ocrRaw(paths) {
  await ensureBinary();
  const out = {};
  for (let i = 0; i < paths.length; i += 20) {
    const { stdout } = await run(BIN, paths.slice(i, i + 20), { maxBuffer: 64 << 20, timeout: 300000 });
    Object.assign(out, JSON.parse(stdout));
  }
  return out;
}

const center = b => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const inside = (p, b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

/**
 * robust: Vision 은 색 배경 위 큰 글자를 가끔 놓치거나(전체 누락) 한 글자를 잘못 읽는다.
 * 흑백·대비 보정본과 절반 축소본을 더 읽어, 원본과 겹치지 않는 상자는 더하고
 * 겹치는데 글자가 다르면 그 판독을 alts 에 남긴다(좌표는 0..1 이라 크기가 달라도 그대로 쓴다).
 * 보조 판독에서만 나온 상자는 extra 로 표시한다 — 원본에서 확인되지 않아 흐린 장식을 글자로 오인한 것일 수 있다.
 */
const VARIANTS = ['format=gray,eq=contrast=1.5', 'scale=iw/2:-1'];
export async function ocr(paths, { robust = false } = {}) {
  const out = await ocrRaw(paths);
  if (!robust) return out;
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-ocr-'));
  try {
    for (const [v, filter] of VARIANTS.entries()) {
      const files = paths.map((p, i) => path.join(dir, `${v}-${i}.png`));
      for (const [i, p] of paths.entries()) await run('ffmpeg', ['-v', 'error', '-y', '-i', p, '-vf', filter, files[i]]);
      const extra = await ocrRaw(files);
      for (const [i, p] of paths.entries()) {
        for (const b of extra[files[i]] ?? []) {
          const same = out[p].find(o => inside(center(b), o) || inside(center(o), b));
          if (!same) out[p].push({ ...b, extra: true });
          else if (same.text !== b.text && !(same.alts ?? []).includes(b.text)) (same.alts ??= []).push(b.text);
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return out;
}

/** 위→아래, 같은 줄은 왼→오른쪽으로 이어 붙인다. */
export function readingText(boxes) {
  return [...boxes].sort((a, b) => (Math.abs(a.y - b.y) < 0.01 ? a.x - b.x : a.y - b.y)).map(b => b.text).join(' ');
}
