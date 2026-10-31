// A collaborator's own local workspace. No instructor DB, keys or deployment.
import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readReviewKey } from './review-config.mjs';
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) throw new Error('Node.js 22.13 이상이 필요합니다.');
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.CORA_REVIEW_PORT || '3210';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw new Error('리뷰 포트는1–65535 숫자여야 합니다.');
const occupied = await new Promise(resolve => {
  const socket = createConnection({ host: '127.0.0.1', port: Number(port) });
  socket.once('connect', () => {
    socket.destroy();
    resolve(true);
  });
  socket.once('error', () => {
    socket.destroy();
    resolve(false);
  });
  socket.setTimeout(3000, () => {
    socket.destroy();
    resolve(true);
  });
});
if (occupied) throw new Error('리뷰 포트가 이미 사용 중입니다. 기존 서버는 변경하지 않았습니다.');
const ai = process.argv.slice(2).includes('--ai');
const env = {
  ...process.env,
  CORA_GATEWAY: ai ? 'portable' : 'offline',
  CORA_PRODUCT_MODE: 'focused',
  CORA_PORT: port,
  CORA_ORIGIN: `http://127.0.0.1:${port}`,
  CORA_DATA_DIR: path.join(app, 'data', 'cora-review'),
  CORA_LLM_TIER: 'test',
  CORA_SCHEDULER: '0',
  CORA_SCHEDULER_AI: '0',
};
delete env.CORA_PYTHON;
delete env.DEEPSEEK_API_KEY;
if (ai) env.DEEPSEEK_API_KEY = readReviewKey();
console.log(`Cora 개인 리뷰: http://127.0.0.1:${port}/workspace`);
console.log(
  ai
    ? '개인 AI 키 사용 · deepseek-flash · 자동 재시도/상향 없음 · 실제 생성은 유료일 수 있습니다.'
    : '예제·직접 편집 모드 · 실제 AI 호출 없음. AI 사용은 npm run review:setup-ai 안내 참고.'
);
console.log(
  '자기 clone의 data/cora-review 사용 · 자동 게시/스케줄러 비활성 · Instagram은 별도 설정 필요'
);
const child = spawn(
  process.execPath,
  [
    path.join(app, 'node_modules/next/dist/bin/next'),
    'dev',
    '--hostname',
    '127.0.0.1',
    '--port',
    port,
  ],
  { cwd: app, env, stdio: 'inherit' }
);
child.on('error', () => {
  console.error('실행하지 못했습니다. npm ci와 Node.js 버전을 확인해 주세요.');
  process.exitCode = 1;
});
child.on('exit', code => {
  process.exitCode = code ?? 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
