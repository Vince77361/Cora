// 생성 사진 속 글자 검사(macOS Vision OCR). 실행 파일이 없으면 unchecked 로 사람 확인을 요구한다.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type TextCheck = { status: 'clean' | 'text' | 'unchecked'; text?: string };
export type OcrRunner = (file: string) => Promise<string[]>;
const run = promisify(execFile);

/** macOS Vision OCR 실행 파일(수동 제작 실험 도구). 서버(리눅스)에는 없으므로 null → unchecked. */
export function defaultOcrRunner(): OcrRunner | null {
  const bin =
    process.env.CORA_OCR_BIN ||
    path.join(process.cwd(), '../../research/manual-production/bin/ocr');
  if (!existsSync(bin)) return null;
  return async file => {
    const { stdout } = await run(bin, [file], { timeout: 60000, maxBuffer: 16 << 20 });
    const out = JSON.parse(stdout) as Record<string, { text: string }[]>;
    return (out[file] ?? []).map(b => b.text);
  };
}

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

/** 생성 이미지에 읽히는 글자·숫자가 2자 이상이면 text. OCR 을 못 쓰면 unchecked(사람 확인 필요). */
export async function checkImageText(
  dataUrl: string,
  runner: OcrRunner | null = defaultOcrRunner()
): Promise<TextCheck> {
  if (!runner) return { status: 'unchecked' };
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(dataUrl);
  if (!m || !EXT[m[1]]) return { status: 'unchecked' };
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-ocr-'));
  try {
    const file = path.join(dir, 'image.' + EXT[m[1]]);
    await writeFile(file, Buffer.from(m[2], 'base64'));
    const texts = await runner(file);
    const joined = texts.join(' ').trim();
    const chars = Array.from(joined.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, ''));
    return chars.length >= 2 ? { status: 'text', text: joined.slice(0, 200) } : { status: 'clean' };
  } catch {
    return { status: 'unchecked' };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
