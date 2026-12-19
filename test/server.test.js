'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { createApp } = require('../server');

async function runningServer(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'signal-desk-handoff-'));
  const server = createApp({ directory });
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function request(base, route, options = {}) {
  const response = await fetch(base + route, options);
  const body = await response.text();
  let json;
  try { json = JSON.parse(body); } catch { json = undefined; }
  return { response, body, json };
}

function bearer() {
  return `Bearer ${randomBytes(32).toString('hex')}`;
}

test('health endpoint exposes mock mode and defensive response headers', async t => {
  const base = await runningServer(t);
  const { response, json } = await request(base, '/api/health');

  assert.equal(response.status, 200);
  assert.deepEqual(json, { ok: true, mode: 'mock', demoCard: true });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('content-security-policy'),
    "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; img-src 'self'; connect-src 'self'");
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
});

test('demo redemption is idempotent through the HTTP boundary', async t => {
  const base = await runningServer(t);
  const authorization = bearer();
  const options = {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'DEMO2026READY' })
  };

  const first = await request(base, '/api/redeem', options);
  assert.equal(first.response.status, 200);
  assert.equal(first.json.order.state, 'assigned');
  assert.match(first.json.order.phone, /^\+120255501\d{2}$/);
  assert.equal(first.json.order.demo, true);

  const second = await request(base, '/api/redeem', options);
  assert.equal(second.response.status, 200);
  assert.deepEqual(second.json.order, first.json.order);

  const receipt = await request(base, '/api/order', {
    headers: { Authorization: authorization }
  });
  assert.equal(receipt.response.status, 200);
  assert.deepEqual(receipt.json.order, first.json.order);
});

test('cross-origin writes and wrong content types are rejected', async t => {
  const base = await runningServer(t);
  const authorization = bearer();

  const crossOrigin = await request(base, '/api/redeem', {
    method: 'POST',
    headers: {
      Authorization: authorization,
      Origin: 'https://example.invalid',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ code: 'DEMO2026READY' })
  });
  assert.equal(crossOrigin.response.status, 403);

  const wrongType = await request(base, '/api/redeem', {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'text/plain' },
    body: 'DEMO2026READY'
  });
  assert.equal(wrongType.response.status, 415);
});

test('admin page and unknown routes remain available only through the documented surface', async t => {
  const base = await runningServer(t);
  const page = await request(base, '/admin');
  assert.equal(page.response.status, 200);
  assert.match(page.body, /Signal Desk/);

  const missing = await request(base, '/does-not-exist');
  assert.equal(missing.response.status, 404);
  assert.deepEqual(missing.json, { error: '未找到请求的内容。' });
});
