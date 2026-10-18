import { readdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
// 표준입력을 닫고 실행한다. 열린 파이프를 주면 codex exec 가 그 입력을 프롬프트로 읽으려 한다.
const run = (cmd, args, { timeout }) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  p.stdout.on('data', d => { stdout += d; }); p.stderr.on('data', d => { stderr += d; });
  const t = setTimeout(() => p.kill('SIGTERM'), timeout);
  p.on('close', code => { clearTimeout(t); code === 0 ? resolve({ stdout, stderr }) : reject(new Error(`codex 종료 코드 ${code}\n${stderr.slice(-2000)}`)); });
});
const pkt = path.resolve(process.argv[2]);
const ids = (await readdir(pkt, { withFileTypes: true })).filter(e => e.isDirectory() && e.name !== 'briefs').map(e => e.name);
const images = [];
for (const id of ids) for (const f of (await readdir(path.join(pkt, id))).filter(f => f.endsWith('.png')).sort()) images.push('-i', path.join(pkt, id, f));
const out = path.join(path.dirname(pkt), `${path.basename(pkt)}.judge-codex.txt`);
const prompt = `${await readFile(path.join(pkt, 'rubric.md'), 'utf8')}\n\n심사자 이름은 "codex". 이 폴더(${pkt}) 안의 하위 폴더 ${ids.join(', ')} 를 모두 채점하세요. 첨부 이미지 경로의 폴더 이름이 id 입니다. 캡션·대본·브리프는 파일을 읽으세요. JSON 하나만 출력하세요.`;
// 사용자 Codex 기본 모델이 ChatGPT 로그인에서 막혀 있어 호출마다 모델을 지정한다(설정 파일은 바꾸지 않는다).
const res = await run('codex', ['exec', '-m', process.env.CODEX_MODEL || 'gpt-5.5', '--skip-git-repo-check', '--sandbox', 'read-only', '-C', pkt, '--output-last-message', out, prompt, ...images], { timeout: 1800000 });
await writeFile(path.join(path.dirname(pkt), `${path.basename(pkt)}.judge-codex.log`), `${res.stdout}\n${res.stderr}`);
const text = await readFile(out, 'utf8').catch(() => { throw new Error(`Codex 가 마지막 응답을 남기지 않았습니다. 기록: ${path.basename(pkt)}.judge-codex.log`); });
const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
await writeFile(path.join(path.dirname(pkt), `${path.basename(pkt)}.judge-codex.json`), JSON.stringify(json, null, 2));
console.log(`codex 채점 ${json.items.length}/${ids.length}`);
