import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
export const reviewKeyFile = () => path.join(homedir(), '.config', 'llmgw', '.env');
export function readReviewKey(file = reviewKeyFile()) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 65536) throw new Error();
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    const found = lines.filter(x => /^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=/.test(x));
    if (found.length !== 1) throw new Error();
    const raw = found[0].replace(/^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=\s*/, '').trim();
    const key = /^(["']).*\1$/.test(raw) ? raw.slice(1, -1) : raw;
    if (!key || key.length > 512 || /[\s"'`$\\]/.test(key)) throw new Error();
    return key;
  } catch {
    throw new Error(
      '개인 AI 키 설정을 확인해 주세요. npm run review:setup-ai 안내를 따르세요. 키 내용은 출력하지 않았습니다.'
    );
  }
}
