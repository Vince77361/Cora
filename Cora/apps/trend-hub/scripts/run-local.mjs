// Keep dependency/build churn outside synced folders; retain local user data in source/data.
import { cp, mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { createConnection } from 'node:net';
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (Number(process.versions.node.split('.')[0]) < 22)
  throw new Error('Node.js 22.13 이상이 필요합니다.');
const port = process.env.CORA_PORT || '3210';
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw new Error('CORA_PORT는 1–65535 숫자여야 합니다.');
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
if (occupied)
  throw new Error(
    `포트 ${port}에서 이미 실행 중입니다. http://127.0.0.1:${port}/workspace 를 확인하거나 CORA_PORT로 다른 포트를 선택하세요. 기존 프로세스와 빌드는 변경하지 않았습니다.`
  );
const runtime = path.join(
  tmpdir(),
  'cora-local-' + createHash('sha256').update(source).digest('hex').slice(0, 12)
);
await mkdir(runtime, { recursive: true });
const excluded = new Set(['node_modules', '.next', 'data', '.git', '.env.local']);
// Drive placeholders may block a recursive copy of ignored caches. Sync only indexed
// source + explicit untracked files; include unsaved-to-Git user edits, never their DB.
const manifestFile = path.join(runtime, '.source-manifest.json');
let files;
try {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: source,
      encoding: 'utf8',
    }).trim(),
    prefix = path.relative(root, source);
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', prefix],
    { cwd: root }
  );
  files = [
    ...new Set(
      listed
        .toString()
        .split('\0')
        .filter(Boolean)
        .map(f => path.relative(source, path.join(root, f)))
    ),
  ].filter(
    f =>
      f &&
      !f.startsWith('..') &&
      !path.isAbsolute(f) &&
      !f.split(path.sep).some(x => excluded.has(x))
  );
} catch {
  files = null;
}
if (files) {
  let previous = [];
  try {
    previous = JSON.parse(await readFile(manifestFile, 'utf8'));
  } catch {}
  const allowed = f =>
    typeof f === 'string' &&
    !path.isAbsolute(f) &&
    !f.split(path.sep).includes('..') &&
    !f.split(path.sep).some(x => excluded.has(x));
  for (const f of previous)
    if (allowed(f) && !files.includes(f))
      await unlink(path.join(runtime, f)).catch(e => {
        if (e.code !== 'ENOENT') throw e;
      });
  for (let i = 0; i < files.length; i += 16)
    await Promise.all(
      files.slice(i, i + 16).map(async f => {
        const dest = path.join(runtime, f);
        let value;
        try {
          value = await readFile(path.join(source, f));
        } catch (e) {
          if (e.code === 'ENOENT') {
            await unlink(dest).catch(() => {});
            return;
          }
          throw e;
        }
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, value);
      })
    );
  await writeFile(manifestFile, JSON.stringify(files));
} else
  await cp(source, runtime, {
    recursive: true,
    filter: p =>
      !path
        .relative(source, p)
        .split(path.sep)
        .some(x => excluded.has(x)),
  });
const fingerprint = createHash('sha256')
  .update(await readFile(path.join(source, 'package-lock.json')))
  .digest('hex');
const stamp = path.join(runtime, '.dependency-fingerprint');
async function run(command, args, env = process.env) {
  await new Promise((resolve, reject) => {
    const p = spawn(command, args, { cwd: runtime, stdio: 'inherit', env });
    p.on('error', reject);
    p.on('exit', code => (code === 0 ? resolve() : reject(new Error(`${command}: ${code}`))));
  });
}
if (
  !existsSync(stamp) ||
  (await readFile(stamp, 'utf8')) !== fingerprint ||
  !existsSync(path.join(runtime, 'node_modules'))
) {
  await run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  await writeFile(stamp, fingerprint);
}
// External service credentials live outside Git and Drive-synced source: ~/.config/cora/secrets.env (KEY=VALUE lines).
// YouTube and Apify keys already kept for llmgw are passed through by name only. Values are never printed.
async function readEnv(file, only) {
  try {
    const out = {};
    for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
      const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || (only && !only.includes(m[1]))) continue;
      out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
    return out;
  } catch {
    return {};
  }
}
const home = process.env.HOME || '';
const secrets = {
  ...(await readEnv(path.join(home, '.config', 'llmgw', '.env'), [
    'YOUTUBE_API_KEY',
    'APIFY_API_TOKEN',
  ])),
  ...(await readEnv(path.join(home, '.config', 'cora', 'secrets.env'))),
};
console.log(`외부 연결 설정 ${Object.keys(secrets).length}개를 읽었습니다(값은 표시하지 않음).`);
console.log(
  `\nCora: http://127.0.0.1:${port}/workspace\n이 컴퓨터에서만 열리는 개발용 작업실입니다.\n`
);
const env = {
  ...secrets,
  ...process.env,
  CORA_DATA_DIR: process.env.CORA_DATA_DIR || path.join(source, 'data', 'cora'),
  CORA_ORIGIN: process.env.CORA_ORIGIN || secrets.CORA_ORIGIN || `http://127.0.0.1:${port}`,
};
const production = process.env.CORA_LOCAL_MODE === 'production';
if (production) await run(process.execPath, ['node_modules/next/dist/bin/next', 'build'], env);
await run(
  process.execPath,
  [
    'node_modules/next/dist/bin/next',
    production ? 'start' : 'dev',
    '--hostname',
    '127.0.0.1',
    '--port',
    port,
  ],
  env
);
