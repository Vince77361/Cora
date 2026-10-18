import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { makePacket } from '../eval/packet.mjs';
import { aggregate } from '../eval/aggregate.mjs';
const run = promisify(execFile);

async function fakeRun(root, route) {
  const dir = path.join(root, 'runs', 'math', 'card', route, 'v1');
  await mkdir(path.join(dir, 'cards'), { recursive: true });
  const png = path.join(dir, 'cards', '01.png');
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=1080x1350', '-frames:v', '1', '-metadata', `comment=${route}`, png]);
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ brand: 'math', format: 'card', route, version: 1, cards: [{ file: 'cards/01.png', text: 't' }], caption: '캡션', video: null, minutes: 1, humanInterventions: 0, costKRW: 0, tools: [route], changes: 'v1' }));
  return dir;
}

test('묶음에는 경로·차수 흔적이 없고 대응표는 묶음 밖에 있다', { timeout: 60000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mp-pkt-'));
  const dirs = [await fakeRun(root, 'claude'), await fakeRun(root, 'rita'), await fakeRun(root, 'cora')];
  const pkt = path.join(root, 'packets', 'card-math');
  const { key } = await makePacket(dirs, pkt);
  assert.equal(Object.keys(key).length, 3);
  const walk = async d => (await readdir(d, { withFileTypes: true })).flatMap(e => [path.join(d, e.name)]);
  const all = [];
  for (const id of Object.keys(key)) all.push(...await walk(path.join(pkt, id)));
  for (const f of all) {
    assert.doesNotMatch(f.slice(pkt.length), /claude|rita|cora|v1|runs/i);
    const bytes = await readFile(f);
    assert.ok(!bytes.includes('claude') && !bytes.includes('rita') && !bytes.includes('cora'), f);
  }
  assert.ok(JSON.parse(await readFile(pkt + '.key.json', 'utf8')));
  await readFile(path.join(pkt, 'rubric.md'), 'utf8');
});

test('점수 합치기: 평균·불확실·합격', () => {
  const s = (h, f, b, c, t) => ({ hook: h, flow: f, brand: b, clarity: c, cta: t });
  const r = aggregate([
    { name: 'claude', items: [{ id: 'a', scores: s(5, 4, 4, 4, 5) }, { id: 'b', scores: s(5, 5, 5, 5, 5) }, { id: 'c', scores: s(3, 3, 3, 3, 3) }] },
    { name: 'codex', items: [{ id: 'a', scores: s(4, 4, 4, 4, 4) }, { id: 'b', scores: s(3, 5, 5, 5, 5) }, { id: 'c', scores: s(3, 3, 3, 3, 3) }] },
  ]);
  assert.equal(r.a.pass, true); assert.equal(r.a.mean, 4.2);
  assert.equal(r.b.uncertain, true); assert.equal(r.b.pass, false);
  assert.equal(r.c.pass, false); assert.equal(r.c.uncertain, false);
});

test('심사자 하나가 빠지면 불확실', () => {
  const r = aggregate([{ name: 'claude', items: [{ id: 'a', scores: { hook: 5, flow: 5, brand: 5, clarity: 5, cta: 5 } }] }, { name: 'codex', items: [] }]);
  assert.equal(r.a.uncertain, true);
});

test('영상 묶음은 장면마다 대표 프레임 한 장만 넣는다', { timeout: 60000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mp-pkt-'));
  const dir = path.join(root, 'runs', 'math', 'short', 'claude', 'v1');
  await mkdir(path.join(dir, 'frames'), { recursive: true });
  for (const n of ['s001', 's002', 's003']) await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=108x192', '-frames:v', '1', path.join(dir, 'frames', `${n}.png`)]);
  const sentences = [{ display: 'a', narration: 'na', heading: 'A' }, { display: 'b', narration: 'nb', heading: 'A' }, { display: 'c', narration: 'nc', heading: 'B' }];
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ brand: 'math', format: 'short', route: 'claude', version: 1, cards: [], caption: '', video: { file: 'video.mp4', sentences }, minutes: 1, humanInterventions: 0, costKRW: 0, tools: [], changes: 'v1' }));
  const pkt = path.join(root, 'packets', 'short');
  const { key } = await makePacket([dir], pkt);
  const id = Object.keys(key)[0];
  assert.deepEqual((await readdir(path.join(pkt, id))).filter(f => f.endsWith('.png')).sort(), ['01.png', '02.png']);
  assert.equal(await readFile(path.join(pkt, id, 'script.txt'), 'utf8'), '화면: a\n음성: na\n화면: b\n음성: nb\n화면: c\n음성: nc');
});
