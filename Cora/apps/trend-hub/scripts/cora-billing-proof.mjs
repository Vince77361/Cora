// Browser-context proof for usage, credits and subscription (API level; the BillingDesk UI is not mounted in the studio nav yet). No AI calls, no real payments.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3213',
  out = process.env.CORA_PROOF_DIR || 'test-results/billing';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = async () =>
  browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'Asia/Seoul' });
const [A, B] = await Promise.all([ctx(), ctx()]);
const [pa, pb] = await Promise.all([A.newPage(), B.newPage()]);
const result = { checks: [], errors: [], uiMounted: false, passed: false };
for (const p of [pa, pb]) {
  p.setDefaultTimeout(20000);
  p.on('pageerror', e => result.errors.push(e.message));
}
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-bill-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (c, data, origin = base) =>
  c.request.post(base + '/api/cora/billing', { headers: { Origin: origin }, data });
const get = async c => (await c.request.get(base + '/api/cora/billing')).json();
try {
  const n = Date.now();
  await signup(pa, `bill-a-${n}@example.test`);
  await signup(pb, `bill-b-${n}@example.test`);
  const g = await get(A);
  assert.equal(g.account.plan, 'free');
  assert.equal(g.account.trialActive, true);
  assert.equal(g.account.trialDaysLeft, 14);
  assert.equal(g.account.balance, 50);
  assert.equal(g.account.usage.runLimit, 10);
  assert.equal(g.prices.length, 6);
  assert.equal(g.history.length, 1);
  assert.equal(g.payments.mode, 'test');
  result.checks.push(
    'GET returns free plan, 14-day trial, 50 trial credits, 6 prices, 1 ledger row, test mode'
  );
  const q = await (await post(A, { action: 'quote', feature: 'card_ai' })).json();
  assert.equal(q.credits, 10);
  assert.equal(q.enough, true);
  result.checks.push('quote card_ai = 10 credits');
  assert.equal((await post(A, { action: 'quote', feature: 'nope' })).status(), 400);
  assert.equal(
    (await post(A, { action: 'quote', feature: 'card_ai' }, 'http://evil.example')).status(),
    403
  );
  assert.equal(
    (
      await B.request.post(base + '/api/cora/billing', {
        data: { action: 'quote', feature: 'card_ai' },
      })
    ).status(),
    403
  );
  const anon = await (await browser.newContext()).request.get(base + '/api/cora/billing');
  assert.equal(anon.status(), 401);
  result.checks.push('unknown feature 400, cross-origin/no-origin 403, anonymous 401');
  const o = await post(A, { action: 'create-order', kind: 'pack', ref: '500' });
  assert.equal(o.status(), 201);
  const order = (await o.json()).order;
  assert.equal(order.amount, 5000);
  assert.equal(order.status, 'created');
  result.checks.push('pack order created server-side with amount 5000');
  const c = await post(A, {
    action: 'confirm',
    orderId: order.orderId,
    paymentKey: 'test_pk_proof',
    amount: 5000,
  });
  const cb = await c.json();
  assert.equal(c.status(), 503);
  assert.equal(cb.code, 'NOT_CONFIGURED');
  assert.match(cb.error, /연결 정보가 없습니다/);
  assert.equal((await get(A)).account.balance, 50);
  result.checks.push(
    'confirm without Toss test keys -> 503 NOT_CONFIGURED (Korean message), balance unchanged'
  );
  assert.equal(
    (
      await post(A, { action: 'confirm', orderId: order.orderId, paymentKey: 'x', amount: 1 })
    ).status(),
    400
  );
  assert.equal(
    (await post(B, { action: 'confirm', orderId: order.orderId, paymentKey: 'x' })).status(),
    404
  );
  result.checks.push('wrong amount 400; another user confirming this order 404');
  const cp = await (
    await post(A, { action: 'change-plan', plan: 'starter', period: 'monthly' })
  ).json();
  assert.equal(cp.action, 'order');
  assert.equal(cp.order.amount, 9900);
  assert.equal((await get(A)).account.plan, 'free');
  result.checks.push('upgrade creates an order (9900) and does not change the plan before payment');
  assert.equal(
    (await post(A, { action: 'set-price', feature: 'card_ai', credits: 1 })).status(),
    403
  );
  result.checks.push('set-price is 403 for a non-admin user');
  const gb = await get(B);
  assert.equal(gb.orders.length, 0);
  assert.equal(gb.account.balance, 50);
  assert.equal(gb.history.length, 1);
  result.checks.push('user B sees no orders of user A');
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  throw e;
} finally {
  await writeFile(path.join(out, 'billing-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
