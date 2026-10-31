// Browser-context proof for platform features: knowledge (note/file), script import -> project, referral, API key + local MCP child process.
// Skipped on purpose: live link fetch (SSRF rules block the local server's own pages) and every route that calls generateText (design, reference, style learn). The UI panels are not mounted in the studio yet.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3219',
  out = process.env.CORA_PROOF_DIR || 'test-results/platform',
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const result = {
  checks: [],
  errors: [],
  skipped: [
    'live link fetch (SSRF blocks the local /help page)',
    'design/reference/style-learn routes (call generateText)',
  ],
  uiMounted: false,
  passed: false,
};
const ctx = () =>
  browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Seoul' });
const [A, B, C] = await Promise.all([ctx(), ctx(), ctx()]);
const [pa, pb] = await Promise.all([A.newPage(), B.newPage()]);
for (const p of [pa, pb]) {
  p.setDefaultTimeout(20000);
  p.on('pageerror', e => result.errors.push(e.message));
}
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-plat-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (c, url, data, origin = base) =>
  c.request.post(base + url, { headers: { Origin: origin }, data });
const get = async (c, url) => (await c.request.get(base + url)).json();
const mcp = (env, msgs) =>
  new Promise(resolve => {
    const child = spawn(process.execPath, [path.join(root, 'scripts/cora-mcp.mjs')], {
      env: { PATH: process.env.PATH, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let o = '',
      e = '';
    child.stdout.on('data', d => (o += d));
    child.stderr.on('data', d => (e += d));
    child.on('close', code =>
      resolve({
        code,
        err: e,
        out: o
          .split('\n')
          .filter(Boolean)
          .map(l => JSON.parse(l)),
      })
    );
    for (const m of msgs) child.stdin.write(JSON.stringify(m) + '\n');
    child.stdin.end();
  });
try {
  const n = Date.now(),
    ea = `plat-a-${n}@example.test`,
    eb = `plat-b-${n}@example.test`,
    ec = `plat-c-${n}@example.test`;
  await signup(pa, ea);
  await signup(pb, eb);
  assert.equal(
    (
      await post(C, '/api/cora/session', {
        mode: 'signup',
        email: ec,
        password: 'Cora-plat-test-123',
      })
    ).status(),
    200
  );
  result.checks.push(
    'Three accounts signed up (A, B through the /studio UI; C through the session API)'
  );
  // F090 knowledge
  const note = await post(A, '/api/cora/platform-knowledge', {
    action: 'note',
    brand: '모퉁이 책방',
    title: '운영 원칙',
    text: '목요일 저녁 7시에 낭독 모임을 엽니다.',
  });
  assert.equal(note.status(), 201);
  const noteId = (await note.json()).source.id;
  const file = await post(A, '/api/cora/platform-knowledge', {
    action: 'file',
    brand: '모퉁이 책방',
    name: 'faq.md',
    content: '# 자주 묻는 질문\n환불은 7일 이내에 가능합니다.',
  });
  assert.equal(file.status(), 201);
  const listA = await get(
    A,
    '/api/cora/platform-knowledge?brand=' + encodeURIComponent('모퉁이 책방')
  );
  assert.equal(listA.sources.length, 2);
  assert.deepEqual(listA.sources.map(x => x.kind).sort(), ['file', 'note']);
  assert.equal(
    (await get(B, '/api/cora/platform-knowledge?brand=' + encodeURIComponent('모퉁이 책방')))
      .sources.length,
    0
  );
  assert.equal(
    (await post(B, '/api/cora/platform-knowledge', { action: 'delete', id: noteId })).status(),
    404
  );
  assert.equal(
    (
      await post(A, '/api/cora/platform-knowledge', {
        action: 'note',
        brand: '모퉁이 책방',
        text: 'x'.repeat(5001),
      })
    ).status(),
    400
  );
  assert.equal(
    (
      await post(A, '/api/cora/platform-knowledge', {
        action: 'file',
        brand: '모퉁이 책방',
        name: 'big.txt',
        content: 'a'.repeat(200 * 1024 + 1),
      })
    ).status(),
    400
  );
  assert.equal(
    (
      await post(A, '/api/cora/platform-knowledge', {
        action: 'file',
        brand: '모퉁이 책방',
        name: 'x.exe',
        content: 'zz',
      })
    ).status(),
    400
  );
  assert.equal(
    (
      await post(A, '/api/cora/platform-knowledge', {
        action: 'link',
        brand: '모퉁이 책방',
        url: 'http://example.com/a',
      })
    ).status(),
    400
  );
  const priv = await post(A, '/api/cora/platform-knowledge', {
    action: 'link',
    brand: '모퉁이 책방',
    url: 'https://127.0.0.1/help',
  });
  assert.equal(priv.status(), 400);
  assert.match((await priv.json()).error, /내부 네트워크/);
  assert.equal(
    (
      await post(
        A,
        '/api/cora/platform-knowledge',
        { action: 'note', text: 'cross-origin' },
        'https://evil.example'
      )
    ).status(),
    403
  );
  assert.equal(
    (await post(A, '/api/cora/platform-knowledge', { action: 'delete', id: noteId })).status(),
    200
  );
  assert.equal(
    (await get(A, '/api/cora/platform-knowledge?brand=' + encodeURIComponent('모퉁이 책방')))
      .sources.length,
    1
  );
  result.checks.push(
    'Knowledge: note and .md file saved per account; other account sees none and cannot delete; 5001-char note, 200KB+1 file, .exe, http link and https://127.0.0.1 link refused; cross-origin 403; delete works'
  );
  // F014 stats only (no AI)
  const sample =
    '오늘은 동네 책방 이야기를 해요. 목요일 저녁에 모임이 있어요! 함께 읽을래요?\n\n두 번째 문단이에요. 문장이 짧아요. 그래서 읽기 쉬워요. 오시면 차도 한 잔 드려요. 동네 책방에서 함께 읽는 시간은 생각보다 오래 마음에 남아요.';
  const st = await post(A, '/api/cora/platform-style', { action: 'stats', samples: [sample] });
  assert.equal(st.status(), 200);
  const stats = (await st.json()).stats;
  assert.equal(stats.sentences, 8);
  assert.equal(stats.paragraphs, 2);
  assert.equal(
    (await post(A, '/api/cora/platform-style', { action: 'stats', samples: [] })).status(),
    400
  );
  result.checks.push(
    `Style statistics computed locally without AI (sentences ${stats.sentences}, median length ${stats.sentenceLength.median})`
  );
  // F002 script import -> project
  const script =
    '1. 오프닝\n안녕하세요, 모퉁이 책방입니다.\n\n2. 모임 소개\n목요일 저녁 7시에 함께 읽어요.\n\n3. 신청 방법\n예약 페이지에서 신청해 주세요.';
  const imp = await post(A, '/api/cora/platform-script', { script, brand: '모퉁이 책방' });
  assert.equal(imp.status(), 200);
  const { draft, scenes } = await imp.json();
  assert.equal(scenes, 3);
  assert.equal(draft.slides[1].headline, '모임 소개');
  assert.equal(draft.slides[1].body, '목요일 저녁 7시에 함께 읽어요.');
  assert.equal(
    (await post(A, '/api/cora/platform-script', { script: '한 장면뿐', brand: 'x' })).status(),
    400
  );
  const created = await post(A, '/api/cora/projects', draft);
  assert.equal(created.status(), 201);
  const proj = (await created.json()).project;
  const upd = await A.request.put(base + '/api/cora/projects/' + proj.id, {
    headers: { Origin: base },
    data: { ...proj, caption: '대본 그대로 가져온 카드', version: proj.version },
  });
  assert.equal(upd.status(), 200);
  const saved = (await upd.json()).project;
  assert.equal(saved.version, 2);
  assert.equal(saved.slides[2].body, '예약 페이지에서 신청해 주세요.');
  result.checks.push(
    'Script import gave 3 cards with unchanged text; saved as a project (POST) and updated (PUT, v2)'
  );
  // F108 referral
  const sa = await get(A, '/api/cora/platform-referral');
  assert.match(sa.code, /^[A-HJ-NP-Z2-9]{8}$/);
  const bal = async c => (await get(c, '/api/cora/billing')).account.balance;
  const [a0, b0] = [await bal(A), await bal(B)];
  assert.equal(
    (await post(B, '/api/cora/platform-referral', { action: 'claim', code: 'ZZZZZZZZ' })).status(),
    400
  );
  const own = await post(B, '/api/cora/platform-referral', {
    action: 'claim',
    code: (await get(B, '/api/cora/platform-referral')).code,
  });
  assert.equal(own.status(), 400);
  const claim = await post(B, '/api/cora/platform-referral', { action: 'claim', code: sa.code });
  assert.equal(claim.status(), 201);
  assert.equal((await bal(A)) - a0, sa.referrerCredits);
  assert.equal((await bal(B)) - b0, sa.referredCredits);
  assert.equal(
    (await post(B, '/api/cora/platform-referral', { action: 'claim', code: sa.code })).status(),
    400
  );
  assert.equal((await bal(A)) - a0, sa.referrerCredits);
  assert.equal((await bal(B)) - b0, sa.referredCredits);
  const saved2 = await post(C, '/api/cora/projects', draft);
  assert.equal(saved2.status(), 201);
  assert.equal(
    (await post(C, '/api/cora/platform-referral', { action: 'claim', code: sa.code })).status(),
    400
  );
  assert.equal((await get(A, '/api/cora/platform-referral')).rewardedCount, 1);
  result.checks.push(
    `Referral: A and B each +${sa.referrerCredits} credits once; repeat claim, self code, unknown code and an account that already saved a project are refused`
  );
  // F107 API key + MCP child process
  const key = (
    await (await post(A, '/api/cora/apikeys', { action: 'create', name: 'mcp-proof' })).json()
  ).created.key;
  assert.match(key, /^cora_/);
  const env = { CORA_BASE_URL: base, CORA_API_KEY: key };
  const r = await mcp(env, [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'proof', version: '1' },
      },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: {} },
    },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'get_project', arguments: { id: proj.id } },
    },
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'list_assets', arguments: { id: proj.id } },
    },
  ]);
  const by = id => r.out.find(m => m.id === id);
  assert.equal(r.code, 0);
  assert.equal(by(1).result.protocolVersion, '2025-11-25');
  assert.equal(by(2).result.tools.length, 3);
  assert.equal(by(3).result.isError, false);
  assert.equal(by(3).result.structuredContent.projects.length, 1);
  assert.equal(by(3).result.structuredContent.projects[0].id, proj.id);
  assert.equal(by(4).result.structuredContent.project.slides.length, 3);
  assert.equal(by(4).result.structuredContent.project.caption, '대본 그대로 가져온 카드');
  assert.deepEqual(by(5).result.structuredContent.assets, []);
  const other = await mcp(
    {
      ...env,
      CORA_API_KEY: (
        await (await post(B, '/api/cora/apikeys', { action: 'create', name: 'b' })).json()
      ).created.key,
    },
    [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'get_project', arguments: { id: proj.id } },
      },
    ]
  );
  assert.equal(other.out[0].result.isError, true);
  assert.match(other.out[0].result.content[0].text, /404/);
  const bad = await mcp({ ...env, CORA_API_KEY: 'cora_invalidinvalid' }, [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_projects', arguments: {} },
    },
  ]);
  assert.match(bad.out[0].result.content[0].text, /401/);
  assert.equal(
    (await B.request.get(base + '/api/v1/platform-project?id=' + proj.id)).status(),
    401
  );
  result.checks.push(
    'MCP child process (stdio): initialize, tools/list (3 tools), list_projects/get_project/list_assets return the key owner project; another key gets 404; a bad key gets 401 as a tool error'
  );
  await pa.screenshot({ path: path.join(out, 'studio-a.png') });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  throw e;
} finally {
  await writeFile(path.join(out, 'platform-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
