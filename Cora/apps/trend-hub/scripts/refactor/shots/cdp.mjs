// 새 뼈대 작업(11/1)의 화면 캡처 도구. 사용: node scripts/refactor/shots/pages.mjs <origin> <out> <chrome포트>
// 헤드리스 Chrome(CDP)으로 로컬 Cora 화면 캡처. 로컬 개발 서버 전용, 시험 계정은 매 실행마다 새로 만든다.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function session(origin, credFile) {
  let cred = existsSync(credFile) ? JSON.parse(readFileSync(credFile, 'utf8')) : null;
  const go = async mode =>
    fetch(origin + '/api/cora/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({
        mode,
        email: cred.email,
        password: cred.password,
        consent: '2026-11-01-draft',
        ageConfirmed: true,
      }),
    });
  let r = cred ? await go('login') : null;
  if (!r || !r.ok) {
    cred = {
      email: `shot-${randomBytes(4).toString('hex')}@test.local`,
      password: randomBytes(12).toString('hex'),
    };
    writeFileSync(credFile, JSON.stringify(cred));
    r = await go('signup');
  }
  if (!r.ok) throw new Error('login failed ' + r.status + ' ' + (await r.text()));
  const c = r.headers.get('set-cookie') || '';
  const m = /cora_session=([^;]+)/.exec(c);
  if (!m) throw new Error('no cookie');
  // 동의 띠가 캡처를 가리지 않게 시험 계정 동의를 기록한다.
  await fetch(origin + '/api/cora/consent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: 'cora_session=' + m[1] },
    body: JSON.stringify({ agree: true, version: '2026-11-01-draft' }),
  });
  return m[1];
}

export async function browser(port) {
  const dir = `${tmpdir()}/cora-shot-profile-${port}`;
  mkdirSync(dir, { recursive: true });
  const p = spawn(
    CHROME,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${dir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  let info;
  for (let i = 0; i < 50; i++) {
    try {
      info = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      if (info.length) break;
    } catch {}
    await sleep(200);
  }
  const t = info.find(x => x.type === 'page');
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let id = 0;
  const pend = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) {
      pend.get(m.id)(m);
      pend.delete(m.id);
    }
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id;
      pend.set(i, m => (m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  const api = {
    send,
    async size(w, h, mobile = false) {
      await send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: 2,
        mobile,
      });
    },
    async cookie(origin, token) {
      await send('Network.setCookie', {
        name: 'cora_session',
        value: token,
        url: origin + '/api/cora',
        path: '/api/cora',
        httpOnly: true,
      });
    },
    async go(url, wait = 4000) {
      await send('Page.navigate', { url });
      await sleep(wait);
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', {
        expression: `(async()=>{${expr}})()`,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    },
    async key(key, code, keyCode, shift = false) {
      for (const type of ['keyDown', 'keyUp'])
        await send('Input.dispatchKeyEvent', {
          type,
          key,
          code,
          windowsVirtualKeyCode: keyCode,
          modifiers: shift ? 8 : 0,
        });
      await sleep(150);
    },
    async type(text) {
      await send('Input.insertText', { text });
      await sleep(200);
    },
    async shot(file, clip) {
      const r = await send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: !!clip,
        ...(clip ? { clip: { ...clip, scale: 1 } } : {}),
      });
      writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    close() {
      ws.close();
      p.kill();
    },
  };
  return api;
}
