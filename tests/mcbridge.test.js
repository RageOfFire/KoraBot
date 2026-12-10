'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

const firestore = require('../util/firestore');
const FakeFirestore = require('./fake-firestore');
const D = require('../util/db');
const X = require('../util/exchange');
const { createServer } = require('../util/mcBridge');

const U    = '100000000000000001';
const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const TOK_T = 'token-townyrpg-xxxxxxxx';
const TOK_C = 'token-crystalsmp-yyyyyyy';

let fake, srv, base, notes;

test.beforeEach(async () => {
  fake = new FakeFirestore();
  firestore._setFirestore(fake);
  D.resetLeaderboardCache();
  process.env.MC_SECRET_TOWNYRPG = TOK_T;
  process.env.MC_SECRET_CRYSTALSMP = TOK_C;
  notes = [];
  X.setNotifier(async (u, t) => { notes.push({ u, t }); });
  srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
test.afterEach(async () => { await new Promise((r) => srv.close(r)); });

const call = async (method, path, { token = TOK_T, body, raw } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body || raw ? { 'Content-Type': 'application/json' } : {}) },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

async function playerWithLink(server = 'townyrpg', token = TOK_T) {
  await D.createPlayer(U, 'A');
  await D.updatePlayer(U, { gold: 5000 });
  const r = await call('POST', '/mc/links', { token, body: { action: 'sync', links: [{ discord_id: U, uuid: UUID, name: 'Steve' }], digest: 'abc' } });
  assert.equal(r.status, 200);
  return r.json;
}

// ─── xác thực ─────────────────────────────────────────────────────────────────

test('không token / token sai / không đúng định dạng → 401 (mọi route, kể cả route không tồn tại)', async () => {
  for (const [m, p] of [['GET', '/mc/health'], ['GET', '/mc/claims'], ['POST', '/mc/links'], ['POST', '/mc/claims/1/ack'], ['GET', '/abc']]) {
    assert.equal((await call(m, p, { token: null })).status, 401, `${m} ${p} không token`);
    assert.equal((await call(m, p, { token: 'sai-token' })).status, 401, `${m} ${p} token sai`);
  }
  const res = await fetch(base + '/mc/health', { headers: { Authorization: TOK_T } });   // thiếu "Bearer"
  assert.equal(res.status, 401);
});

test('server không đặt secret thì token rỗng/không khớp không vào được', async () => {
  delete process.env.MC_SECRET_CRYSTALSMP;
  assert.equal((await call('GET', '/mc/health', { token: TOK_C })).status, 401);
  assert.equal((await call('GET', '/mc/health', { token: '' })).status, 401);
  assert.equal((await call('GET', '/mc/health', { token: TOK_T })).status, 200);
});

test('health: server được xác định từ token và trả đúng tỉ giá', async () => {
  const t = await call('GET', '/mc/health', { token: TOK_T });
  assert.equal(t.json.server, 'townyrpg');
  assert.equal(t.json.rate.gold_per_crystal, 100);
  assert.equal(t.json.rate.limit, 10);
  assert.equal(t.json.rate.limit_period, 'day');
  const c = await call('GET', '/mc/health', { token: TOK_C });
  assert.equal(c.json.server, 'crystalsmp');
  assert.equal(c.json.rate.gold_per_crystal, 10);
});

test('body khai báo server khác với token → 403', async () => {
  const r = await call('POST', '/mc/links', { token: TOK_T, body: { action: 'sync', server: 'crystalsmp', links: [] } });
  assert.equal(r.status, 403);
  const a = await call('POST', '/mc/claims/1/ack', { token: TOK_T, body: { status: 'done', server: 'crystalsmp' } });
  assert.equal(a.status, 403);
});

// ─── liên kết ─────────────────────────────────────────────────────────────────

test('POST /mc/links sync: ghi vào đúng server của token, lần 2 cùng digest → unchanged', async () => {
  const first = await playerWithLink();
  assert.equal(first.upserted, 1);
  assert.ok(await X.getLink('townyrpg', U));
  assert.equal(await X.getLink('crystalsmp', U), null);

  const again = await call('POST', '/mc/links', { body: { action: 'sync', links: [{ discord_id: U, uuid: UUID, name: 'Steve' }], digest: 'abc' } });
  assert.equal(again.json.unchanged, true);
});

test('POST /mc/links: action lạ, links không phải mảng, JSON hỏng, body quá lớn', async () => {
  assert.equal((await call('POST', '/mc/links', { body: { action: 'drop', links: [] } })).status, 400);
  assert.equal((await call('POST', '/mc/links', { body: { action: 'sync', links: 'x' } })).status, 400);
  const bad = await call('POST', '/mc/links', { raw: '{khong phai json' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, 'invalid_json');

  const huge = JSON.stringify({ action: 'sync', links: [], pad: 'x'.repeat(1_200_000) });
  const big = await call('POST', '/mc/links', { raw: huge });
  assert.equal(big.status, 413);
});

test('sync danh sách rỗng qua HTTP không xoá liên kết hiện có', async () => {
  await playerWithLink();
  const r = await call('POST', '/mc/links', { body: { action: 'sync', links: [] } });
  assert.equal(r.json.refused, true);
  assert.ok(await X.getLink('townyrpg', U));
  const ok = await call('POST', '/mc/links', { body: { action: 'sync', links: [], allow_empty: true } });
  assert.equal(ok.json.removed, 1);
});

// ─── phiếu ────────────────────────────────────────────────────────────────────

test('luồng đầy đủ: mua → plugin nhận phiếu → ack done → người chơi được báo', async () => {
  await playerWithLink();
  const buy = await X.purchaseCrystals({ userId: U, server: 'townyrpg', amount: 2 });
  assert.equal(buy.ok, true);

  const got = await call('GET', '/mc/claims');
  assert.equal(got.status, 200);
  assert.equal(got.json.claims.length, 1);
  const c = got.json.claims[0];
  assert.equal(c.uuid, UUID);
  assert.equal(c.mc_name, 'Steve');
  assert.equal(c.amount, 2);
  assert.equal(c.discord_id, U);

  assert.deepEqual((await call('GET', '/mc/claims')).json.claims, []);            // đang bị thuê

  const ack = await call('POST', `/mc/claims/${c.id}/ack`, { body: { status: 'done' } });
  assert.deepEqual(ack.json, { ok: true, duplicate: false });
  const dup = await call('POST', `/mc/claims/${c.id}/ack`, { body: { status: 'done' } });
  assert.equal(dup.status, 200);
  assert.equal(dup.json.duplicate, true);
  assert.equal(notes.length, 1);
  assert.match(notes[0].t, /2 Crystal/);
});

test('phiếu của server khác không lộ ra, và không ack/hoàn được bằng token server khác', async () => {
  await playerWithLink();
  const buy = await X.purchaseCrystals({ userId: U, server: 'townyrpg', amount: 1 });

  assert.deepEqual((await call('GET', '/mc/claims', { token: TOK_C })).json.claims, []);
  const evil = await call('POST', `/mc/claims/${buy.claim.id}/ack`, { token: TOK_C, body: { status: 'failed' } });
  assert.equal(evil.status, 403);
  assert.equal((await D.getPlayer(U)).gold, 4900);                                   // không bị hoàn
});

test('ack failed qua HTTP hoàn tiền; ack lặp không hoàn đôi; ack done sau khi hoàn → 409', async () => {
  await playerWithLink();
  const { claim } = await X.purchaseCrystals({ userId: U, server: 'townyrpg', amount: 3 });
  assert.equal((await D.getPlayer(U)).gold, 4700);

  const f = await call('POST', `/mc/claims/${claim.id}/ack`, { body: { status: 'failed', error: 'delivery-failed' } });
  assert.equal(f.status, 200);
  assert.equal((await D.getPlayer(U)).gold, 5000);
  const f2 = await call('POST', `/mc/claims/${claim.id}/ack`, { body: { status: 'failed' } });
  assert.equal(f2.json.duplicate, true);
  assert.equal((await D.getPlayer(U)).gold, 5000);

  const realErr = console.error; console.error = () => {};
  const late = await call('POST', `/mc/claims/${claim.id}/ack`, { body: { status: 'done' } });
  console.error = realErr;
  assert.equal(late.status, 409);
  assert.equal(late.json.error, 'already_refunded');
});

test('ack sau khi đã done rồi gửi failed → 409 already_done', async () => {
  await playerWithLink();
  const { claim } = await X.purchaseCrystals({ userId: U, server: 'townyrpg', amount: 1 });
  await call('POST', `/mc/claims/${claim.id}/ack`, { body: { status: 'done' } });
  const r = await call('POST', `/mc/claims/${claim.id}/ack`, { body: { status: 'failed' } });
  assert.equal(r.status, 409);
  assert.equal((await D.getPlayer(U)).gold, 4900);
});

test('ack: phiếu không tồn tại → 404, status lạ → 400, id không phải số → 404', async () => {
  assert.equal((await call('POST', '/mc/claims/999/ack', { body: { status: 'done' } })).status, 404);
  await playerWithLink();
  const { claim } = await X.purchaseCrystals({ userId: U, server: 'townyrpg', amount: 1 });
  assert.equal((await call('POST', `/mc/claims/${claim.id}/ack`, { body: { status: 'xyz' } })).status, 400);
  assert.equal((await call('POST', '/mc/claims/abc/ack', { body: { status: 'done' } })).status, 404);
});

test('route không tồn tại / sai method (đã xác thực) → 404', async () => {
  assert.equal((await call('GET', '/mc/nothing')).status, 404);
  assert.equal((await call('DELETE', '/mc/claims')).status, 404);
  assert.equal((await call('POST', '/mc/health')).status, 404);
});

test('plugin hỏi liên tục khi không có phiếu không tốn lượt đọc Firestore', async () => {
  await playerWithLink();
  await call('GET', '/mc/claims');                  // quét thật 1 lần
  fake.resetStats();
  for (let i = 0; i < 30; i++) assert.equal((await call('GET', '/mc/claims')).status, 200);
  assert.deepEqual(fake.stats, { reads: 0, writes: 0 });
});
