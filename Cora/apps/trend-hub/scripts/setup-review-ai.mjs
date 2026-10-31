import { existsSync, mkdirSync, appendFileSync, writeFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { reviewKeyFile } from './review-config.mjs';
const file = reviewKeyFile();
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
if (!existsSync(file))
  writeFileSync(file, '# 개인 키. Git/Drive/채팅에 복사하지 않는다.\nDEEPSEEK_API_KEY=""\n', {
    mode: 0o600,
  });
else {
  const stat = statSync(file);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0)
    throw new Error('개인 키 파일 권한을 600으로 설정한 뒤 다시 실행하세요.');
  const { readFileSync } = await import('node:fs');
  if (!/^\s*(?:export\s+)?DEEPSEEK_API_KEY\s*=/m.test(readFileSync(file, 'utf8')))
    appendFileSync(file, '\nDEEPSEEK_API_KEY=""\n');
}
console.log('개인 설정 파일: ' + file);
console.log(
  '본인 DeepSeek 키를 DEEPSEEK_API_KEY 따옴표 안에 저장한 뒤 npm run review:ai 실행. 실제 생성은 본인 계정에 비용이 발생할 수 있습니다.'
);
console.log('Mac에서 열기: open -e ~/.config/llmgw/.env');
