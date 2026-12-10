'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

const firestore = require('../util/firestore');
const FakeFirestore = require('./fake-firestore');
const D = require('../util/db');
const X = require('../util/exchange');
const { db } = D;

const U    = '100000000000000001';
const U2   = '100000000000000002';
const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const UUID2 = '853c80ef-3c37-49fd-aa49-938b674adae6';
const T0   = Date.UTC(2026, 11, 6, 10, 0, 0);          // 17:00 giờ VN, ngày 2026-12-06
const MIN  = 60_000, HOUR = 3_600_000;

let fake, notes, now;
test.beforeEach(() => {
  fake = new FakeFirestore();
  firestore._setFirestore(fake);
  D.resetLeaderboardCache();
  process.env.MC_SECRET_TOWNYRPG = 'secret-t';
  process.env.MC_SECRET_CRYSTALSMP = 'secret-c';
  now = T0;
  X._setClock(() => now);
  notes = [];
  X.setNotifier(async (userId, text) => { notes.push({ userId, text }); });
});
test.afterEach(() => X._setClock(null));

async function seed({ gold = 1000, servers = ['townyrpg', 'crystalsmp'], user = U, uuid = UUID, name = 'Steve', link = true } = {}) {
  await D.createPlayer(user, 'P' + user.slice(-1));
  await D.updatePlayer(user, { gold });
  if (link) for (const s of servers) await X.syncLinks(s, [{ discord_id: user, uuid, name }], { allowEmpty: true });
}
const buy = (server, amount, user = U) => X.purchaseCrystals({ userId: user, server, amount });
const gold = async (user = U) => (await D.getPlayer(user)).gold;

// ─── giá & nội dung phiếu ─────────────────────────────────────────────────────

test('giá: TownyRPG 100 Gold/Crystal, CrystalSMP 10 Gold/Crystal', async () => {
  await seed({ gold: 1000 });
  const a = await buy('townyrpg', 3);
  assert.equal(a.ok, true);
  assert.equal(a.claim.cost, 300);
  assert.equal(await gold(), 700);

  const b = await buy('crystalsmp', 5);
  assert.equal(b.claim.cost, 50);
  assert.equal(await gold(), 650);
  assert.equal((await D.getPlayer(U)).stat_gold_spent, 350);
});

test('phiếu: chụp UUID + tên từ liên kết, id tăng dần, hạn 24h, đúng server', async () => {
  await seed();
  const a = (await buy('townyrpg', 1)).claim;
  const b = (await buy('crystalsmp', 2)).claim;
  assert.deepEqual([a.id, b.id], [1, 2]);
  assert.equal(a.uuid, UUID);
  assert.equal(a.mc_name, 'Steve');
  assert.equal(a.server, 'townyrpg');
  assert.equal(a.status, 'pending');
  assert.equal(Date.parse(a.expires_at) - Date.parse(a.created_at), 24 * HOUR);
  assert.equal(a.period, '2026-12-06');
});

test('mua: thông báo trả về có đủ thông tin cho người chơi', async () => {
  await seed();
  const r = await buy('crystalsmp', 4);
  const msg = X.purchaseMessage(r, 'crystalsmp', 4);
  assert.match(msg, /4 Crystal CrystalSMP/);
  assert.match(msg, /#1/);
  assert.match(msg, /Steve/);
});

// ─── kiểm tra đầu vào ─────────────────────────────────────────────────────────

test('số lượng không hợp lệ bị từ chối, Gold không đổi', async () => {
  await seed();
  for (const bad of [0, -1, 1.5, NaN, '3', null, undefined, Infinity]) {
    const r = await buy('crystalsmp', bad);
    assert.equal(r.error, 'bad_amount', `amount=${String(bad)}`);
  }
  assert.equal(await gold(), 1000);
  assert.equal(fake.count('mc_claims'), 0);
});

test('vượt maxPerOrder / server lạ / server chưa đặt secret', async () => {
  await seed({ gold: 100000 });
  assert.equal((await buy('townyrpg', 11)).error, 'too_many');
  assert.equal((await buy('khongco', 1)).error, 'bad_server');

  delete process.env.MC_SECRET_CRYSTALSMP;
  assert.equal((await buy('crystalsmp', 1)).error, 'disabled');
  assert.equal(await gold(), 100000);
});

test('chưa có nhân vật / chưa liên kết (kể cả chỉ liên kết server kia)', async () => {
  assert.equal((await buy('townyrpg', 1)).error, 'no_player');

  await seed({ servers: ['crystalsmp'] });
  const r = await buy('townyrpg', 1);
  assert.equal(r.error, 'not_linked');
  assert.match(X.purchaseMessage(r, 'townyrpg', 1), /discord link/);
  assert.equal(await gold(), 1000);
  assert.equal((await buy('crystalsmp', 1)).ok, true);
});

test('không đủ Gold', async () => {
  await seed({ gold: 250 });
  const r = await buy('townyrpg', 3);
  assert.equal(r.error, 'no_gold');
  assert.equal(r.need, 300);
  assert.equal(r.have, 250);
  assert.equal(await gold(), 250);
  assert.equal((await buy('townyrpg', 2)).ok, true);
});

// ─── an toàn khi bấm song song ────────────────────────────────────────────────

test('10 lần mua song song với 300 Gold → đúng 3 đơn thành công, Gold về 0 (không âm)', async () => {
  await seed({ gold: 300 });
  const results = await Promise.all(Array.from({ length: 10 }, () => buy('townyrpg', 1)));
  assert.equal(results.filter((r) => r.ok).length, 3);
  assert.equal(await gold(), 0);
  assert.equal(fake.count('mc_claims'), 3);
  const usage = Object.values(fake.dump('exchange_usage'))[0];
  assert.equal(usage.amount, 3);
  const ids = Object.values(fake.dump('mc_claims')).map((c) => c.id).sort();
  assert.deepEqual(ids, [1, 2, 3]);                      // id không trùng
});

test('mua song song không vượt hạn mức ngày', async () => {
  await seed({ gold: 100000 });
  const results = await Promise.all(Array.from({ length: 10 }, () => buy('crystalsmp', 20)));   // hạn mức 100/ngày
  assert.equal(results.filter((r) => r.ok).length, 5);
  assert.equal(results.filter((r) => r.error === 'period_limit').length, 5);
  assert.equal(await gold(), 100000 - 100 * 10);
});

// ─── hạn mức ngày ─────────────────────────────────────────────────────────────

test('hạn mức ngày: cộng dồn, báo còn lại, reset khi sang ngày (giờ VN)', async () => {
  await seed({ gold: 100000 });
  assert.equal((await buy('crystalsmp', 60)).ok, true);
  const r = await buy('crystalsmp', 50);
  assert.equal(r.error, 'period_limit');
  assert.equal(r.remaining, 40);
  assert.equal((await buy('crystalsmp', 40)).ok, true);
  assert.equal((await buy('crystalsmp', 1)).error, 'period_limit');

  now = T0 + 24 * HOUR;
  assert.equal((await buy('crystalsmp', 100)).ok, true);
});

test('hạn mức tính riêng từng server và từng người', async () => {
  await seed({ gold: 100000, link: false });
  await seed({ gold: 100000, user: U2, uuid: UUID2, name: 'Alex', link: false });
  for (const sv of ['townyrpg', 'crystalsmp']) {          // sync là đồng bộ TOÀN BỘ danh sách của server
    await X.syncLinks(sv, [{ discord_id: U, uuid: UUID, name: 'Steve' }, { discord_id: U2, uuid: UUID2, name: 'Alex' }]);
  }
  for (let i = 0; i < 10; i++) assert.equal((await buy('townyrpg', 1)).ok, true);   // hạn mức TownyRPG = 10
  assert.equal((await buy('townyrpg', 1)).error, 'period_limit');
  assert.equal((await buy('crystalsmp', 1)).ok, true);                              // server khác không ảnh hưởng
  assert.equal((await buy('townyrpg', 1, U2)).ok, true);                            // người khác không ảnh hưởng
});

test('ranh giới ngày theo giờ Việt Nam (UTC+7)', () => {
  assert.equal(X.periodKey('day', Date.UTC(2026, 11, 6, 16, 59)), '2026-12-06');   // 23:59 VN
  assert.equal(X.periodKey('day', Date.UTC(2026, 11, 6, 17, 0)),  '2026-12-07');   // 00:00 VN
});

// ─── giao phiếu cho plugin (lease) ────────────────────────────────────────────

test('lease: chỉ trả phiếu của đúng server, không phát đôi, phát lại khi hết lease', async () => {
  await seed();
  await buy('townyrpg', 1); await buy('townyrpg', 2); await buy('crystalsmp', 5);

  const first = await X.leasePending('townyrpg');
  assert.deepEqual(first.map((c) => c.id), [1, 2]);
  assert.equal(first[0].uuid, UUID);
  assert.equal(first[0].attempts, 1);
  assert.equal('cost' in first[0], false);                  // không lộ dữ liệu thừa

  assert.deepEqual(await X.leasePending('townyrpg'), []);   // đang bị "thuê"
  assert.deepEqual((await X.leasePending('crystalsmp')).map((c) => c.id), [3]);

  now += 3 * MIN;                                           // hết lease
  const again = await X.leasePending('townyrpg');
  assert.deepEqual(again.map((c) => c.id), [1, 2]);
  assert.equal(again[0].attempts, 2);
});

test('lease: bỏ qua phiếu đã quá hạn (để sweeper hoàn tiền)', async () => {
  await seed();
  await buy('townyrpg', 1);
  now += 25 * HOUR;
  assert.deepEqual(await X.leasePending('townyrpg'), []);
});

test('hỏi liên tục khi không có phiếu → 0 lượt đọc Firestore; có đơn mới thì quét lại', async () => {
  await seed();
  await X.leasePending('townyrpg');                         // quét thật, thấy không có gì → ghi nhớ
  fake.resetStats();
  for (let i = 0; i < 20; i++) await X.leasePending('townyrpg');
  assert.deepEqual(fake.stats, { reads: 0, writes: 0 });

  await buy('townyrpg', 1);
  assert.equal((await X.leasePending('townyrpg')).length, 1);
});

// ─── ack ──────────────────────────────────────────────────────────────────────

test('ack done: đánh dấu xong, nhắn người chơi đúng 1 lần dù ack lặp', async () => {
  await seed();
  const { claim } = await buy('townyrpg', 2);
  await X.leasePending('townyrpg');

  const a = await X.ackClaim({ server: 'townyrpg', id: claim.id, status: 'done' });
  assert.equal(a.ok, true);
  assert.equal(a.duplicate, false);
  const b = await X.ackClaim({ server: 'townyrpg', id: claim.id, status: 'done' });
  assert.equal(b.duplicate, true);

  const stored = fake.dump('mc_claims')[String(claim.id)];
  assert.equal(stored.status, 'done');
  assert.ok(stored.completed_at);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].userId, U);
  assert.match(notes[0].text, /2 Crystal/);
  assert.match(notes[0].text, /TownyRPG/);
  assert.equal(await gold(), 800);                          // giao xong thì không hoàn
});

test('ack failed: hoàn Gold + hoàn hạn mức, ack lặp không hoàn đôi', async () => {
  await seed({ gold: 1000 });
  const { claim } = await buy('townyrpg', 4);
  assert.equal(await gold(), 600);

  const a = await X.ackClaim({ server: 'townyrpg', id: claim.id, status: 'failed', error: 'link-mismatch' });
  assert.equal(a.ok, true);
  assert.equal(await gold(), 1000);
  assert.equal((await D.getPlayer(U)).stat_gold_spent, 0);
  assert.equal(Object.values(fake.dump('exchange_usage'))[0].amount, 0);
  assert.equal(fake.dump('mc_claims')[String(claim.id)].status, 'refunded');
  assert.match(notes[0].text, /Đã hoàn \*\*400 Gold\*\*/);
  assert.match(notes[0].text, /đổi liên kết/);

  const b = await X.ackClaim({ server: 'townyrpg', id: claim.id, status: 'failed' });
  assert.equal(b.duplicate, true);
  assert.equal(await gold(), 1000);                         // vẫn 1000, không phải 1400
  assert.equal(notes.length, 1);
});

test('hoàn tiền xong thì mua lại được (hạn mức đã trả về)', async () => {
  await seed({ gold: 1000 });
  for (let i = 0; i < 10; i++) await buy('townyrpg', 1);    // hết hạn mức 10 Crystal TownyRPG, Gold = 0
  assert.equal((await buy('townyrpg', 1)).error, 'period_limit');
  await X.ackClaim({ server: 'townyrpg', id: 1, status: 'failed' });
  assert.equal((await buy('townyrpg', 1)).ok, true);
});

test('ack: sai server → forbidden, không có phiếu → not_found, status lạ → bad_status', async () => {
  await seed();
  const { claim } = await buy('townyrpg', 1);
  assert.equal((await X.ackClaim({ server: 'crystalsmp', id: claim.id, status: 'done' })).error, 'forbidden');
  assert.equal((await X.ackClaim({ server: 'crystalsmp', id: claim.id, status: 'failed' })).error, 'forbidden');
  assert.equal(await gold(), 900);                          // server khác không thể hoàn tiền phiếu của server này
  assert.equal((await X.ackClaim({ server: 'townyrpg', id: 999, status: 'done' })).error, 'not_found');
  assert.equal((await X.ackClaim({ server: 'townyrpg', id: claim.id, status: 'hack' })).error, 'bad_status');
  assert.equal(fake.dump('mc_claims')[String(claim.id)].status, 'pending');
});

test('đã giao rồi thì không hoàn được; đã hoàn rồi mà plugin báo giao → từ chối + cảnh báo', async () => {
  await seed();
  const done = (await buy('townyrpg', 1)).claim;
  await X.ackClaim({ server: 'townyrpg', id: done.id, status: 'done' });
  assert.equal((await X.ackClaim({ server: 'townyrpg', id: done.id, status: 'failed' })).error, 'already_done');
  assert.equal(await gold(), 900);

  const ref = (await buy('townyrpg', 1)).claim;
  await X.ackClaim({ server: 'townyrpg', id: ref.id, status: 'failed' });
  const realErr = console.error; console.error = () => {};
  const late = await X.ackClaim({ server: 'townyrpg', id: ref.id, status: 'done' });
  console.error = realErr;
  assert.equal(late.error, 'already_refunded');
});

// ─── hết hạn ──────────────────────────────────────────────────────────────────

test('sweeper: hoàn phiếu quá 24h, giữ nguyên phiếu còn hạn', async () => {
  await seed({ gold: 1000 });
  await buy('townyrpg', 2);                                 // t0
  now += 23 * HOUR;
  await buy('townyrpg', 1);                                 // t0+23h → hết hạn t0+47h
  assert.equal(await X.sweepExpired(), 0);

  now = T0 + 25 * HOUR;
  assert.equal(await X.sweepExpired(), 1);
  assert.equal(await gold(), 1000 - 100 + 0);               // đơn #1 (200) đã hoàn, đơn #2 (100) còn treo
  assert.equal(fake.dump('mc_claims')['1'].status, 'refunded');
  assert.equal(fake.dump('mc_claims')['2'].status, 'pending');
  assert.match(notes[0].text, /quá thời hạn giao/);

  assert.equal(await X.sweepExpired(), 0);                  // chạy lại không hoàn đôi
  assert.equal(await gold(), 900);
});

test('sweeper: không hoàn phiếu quá hạn nhưng plugin đang giữ lease; hết lease mới hoàn', async () => {
  await seed({ gold: 1000 });
  await buy('townyrpg', 1);
  now = T0 + 24 * HOUR - 1000;                              // sát giờ hết hạn
  assert.equal((await X.leasePending('townyrpg')).length, 1);   // chưa quá hạn → plugin lease được
  now = T0 + 24 * HOUR + 1000;                              // qua hạn, lease còn ~1 phút
  assert.equal(await X.sweepExpired(), 0);
  assert.equal(fake.dump('mc_claims')['1'].status, 'processing');
  now += 3 * MIN;
  assert.equal(await X.sweepExpired(), 1);
  assert.equal(await gold(), 1000);
});

test('sweeper không đụng vào phiếu đã giao xong', async () => {
  await seed();
  const { claim } = await buy('townyrpg', 1);
  await X.ackClaim({ server: 'townyrpg', id: claim.id, status: 'done' });
  now += 48 * HOUR;
  assert.equal(await X.sweepExpired(), 0);
  assert.equal(await gold(), 900);
});

// ─── đồng bộ liên kết ─────────────────────────────────────────────────────────

test('syncLinks: thêm / đổi tên / xoá, chỉ ghi dòng thay đổi', async () => {
  const L1 = { discord_id: U,  uuid: UUID,  name: 'Steve' };
  const L2 = { discord_id: U2, uuid: UUID2, name: 'Alex' };

  assert.deepEqual(await X.syncLinks('townyrpg', [L1, L2]), { upserted: 2, removed: 0, skipped: 0 });
  assert.deepEqual(await X.syncLinks('townyrpg', [L1, L2]), { upserted: 0, removed: 0, skipped: 0 });   // không đổi → 0 ghi

  assert.deepEqual(await X.syncLinks('townyrpg', [{ ...L1, name: 'Steve2' }, L2]), { upserted: 1, removed: 0, skipped: 0 });
  assert.equal((await X.getLink('townyrpg', U)).name, 'Steve2');

  assert.deepEqual(await X.syncLinks('townyrpg', [L2]), { upserted: 0, removed: 1, skipped: 0 });
  assert.equal(await X.getLink('townyrpg', U), null);
  assert.equal((await X.getLink('townyrpg', U2)).uuid, UUID2);
});

test('syncLinks: mỗi server một bảng riêng, sync server này không xoá server kia', async () => {
  await X.syncLinks('townyrpg',   [{ discord_id: U, uuid: UUID, name: 'A' }]);
  await X.syncLinks('crystalsmp', [{ discord_id: U, uuid: UUID2, name: 'B' }]);
  await X.syncLinks('townyrpg',   [{ discord_id: U2, uuid: UUID2, name: 'C' }]);
  assert.equal(await X.getLink('townyrpg', U), null);
  assert.equal((await X.getLink('crystalsmp', U)).name, 'B');         // vẫn còn
  assert.equal((await X.getLink('crystalsmp', U)).uuid, UUID2);
});

test('syncLinks: danh sách rỗng không xoá gì (trừ khi allowEmpty), dữ liệu sai bị bỏ qua', async () => {
  await X.syncLinks('townyrpg', [{ discord_id: U, uuid: UUID, name: 'A' }]);
  const r = await X.syncLinks('townyrpg', []);
  assert.equal(r.refused, true);
  assert.ok(await X.getLink('townyrpg', U));

  const bad = await X.syncLinks('townyrpg', [
    { discord_id: U, uuid: UUID, name: 'A' },
    { discord_id: 'abc', uuid: UUID, name: 'x' },                      // discord id sai
    { discord_id: U2, uuid: 'khong-phai-uuid', name: 'y' },            // uuid sai
    null,
  ]);
  assert.equal(bad.skipped, 3);

  assert.equal((await X.syncLinks('townyrpg', [], { allowEmpty: true })).removed, 1);
  assert.equal(await X.getLink('townyrpg', U), null);
});

test('syncLinks: digest trùng → bỏ qua, chỉ tốn 1 lượt đọc; đổi digest hoặc force thì đồng bộ lại', async () => {
  const links = [{ discord_id: U, uuid: UUID, name: 'A' }, { discord_id: U2, uuid: UUID2, name: 'B' }];
  assert.equal((await X.syncLinks('townyrpg', links, { digest: 'd1' })).upserted, 2);

  fake.resetStats();
  const r = await X.syncLinks('townyrpg', links, { digest: 'd1' });
  assert.equal(r.unchanged, true);
  assert.deepEqual(fake.stats, { reads: 1, writes: 0 });

  assert.equal((await X.syncLinks('townyrpg', [links[0]], { digest: 'd2' })).removed, 1);
  assert.equal((await X.syncLinks('townyrpg', links, { digest: 'd2', force: true })).upserted, 1);
});

test('liên kết chuẩn hoá: uuid viết hoa → chữ thường, tên dài bị cắt', async () => {
  await X.syncLinks('townyrpg', [{ discord_id: U, uuid: UUID.toUpperCase(), name: 'x'.repeat(100) }]);
  const l = await X.getLink('townyrpg', U);
  assert.equal(l.uuid, UUID);
  assert.equal(l.name.length, 32);
});

// ═══ Chu kỳ hạn mức: ngày / tuần / tháng ═══════════════════════════════════════

const vn = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h - 7, mi);       // thời điểm theo giờ VN
async function withOffer(server, patch, fn) {
  const o = X.OFFERS[server];
  const saved = { limit: o.limit, limitPeriod: o.limitPeriod };
  Object.assign(o, patch);
  try { await fn(); } finally { Object.assign(o, saved); }
}

test('parsePeriod: nhận day/week/month (và tiếng Việt), sai thì dùng mặc định', () => {
  const warn = console.warn; console.warn = () => {};
  try {
    for (const v of ['day', 'DAY', ' ngay ', 'ngày', 'daily']) assert.equal(X.parsePeriod(v), 'day', v);
    for (const v of ['week', 'Week', 'tuan', 'tuần', 'weekly']) assert.equal(X.parsePeriod(v), 'week', v);
    for (const v of ['month', 'thang', 'tháng', 'MONTHLY']) assert.equal(X.parsePeriod(v), 'month', v);
    assert.equal(X.parsePeriod(undefined), 'day');
    assert.equal(X.parsePeriod(''), 'day');
    assert.equal(X.parsePeriod('quy'), 'day');                 // sai → mặc định
    assert.equal(X.parsePeriod('nam', 'week'), 'week');        // sai → mặc định do người gọi chỉ định
  } finally { console.warn = warn; }
});

test('khoá chu kỳ: tuần ISO bắt đầu thứ Hai 00:00 giờ VN, đúng cả khi vắt qua năm', () => {
  assert.equal(X.periodKey('week', vn(2026, 12, 6, 23, 59)), X.periodKey('week', vn(2026, 12, 1)));   // CN vẫn thuộc tuần cũ
  assert.notEqual(X.periodKey('week', vn(2026, 12, 6, 23, 59)), X.periodKey('week', vn(2026, 12, 7, 0, 0)));   // T2 00:00 sang tuần mới
  assert.equal(X.periodKey('week', vn(2026, 12, 28)), '2026-W53');
  assert.equal(X.periodKey('week', vn(2027, 1, 3, 23, 59)), '2026-W53');       // CN 3/1/2027 còn thuộc tuần 53 của 2026
  assert.equal(X.periodKey('week', vn(2027, 1, 4)), '2027-W01');
  assert.equal(X.periodKey('week', vn(2024, 12, 30)), '2025-W01');
});

test('khoá chu kỳ: tháng đổi đúng lúc 00:00 ngày 1 theo giờ VN (không phải UTC)', () => {
  assert.equal(X.periodKey('month', vn(2026, 12, 31, 23, 59)), '2026-12');
  assert.equal(X.periodKey('month', vn(2027, 1, 1, 0, 0)), '2027-01');
  assert.equal(X.periodKey('month', Date.UTC(2026, 11, 31, 17, 0)), '2027-01');   // 17:00 UTC = 00:00 VN
});

test('nextResetAt: luôn là mốc đầu chu kỳ kế tiếp (kiểm tra trên 600 thời điểm ngẫu nhiên)', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const period of ['day', 'week', 'month']) {
    for (let i = 0; i < 200; i++) {
      const t = Date.UTC(2025, 0, 1) + Math.floor(rnd() * 3 * 365 * 86_400_000);
      const reset = X.nextResetAt(period, t);
      assert.ok(reset > t, `${period} reset phải ở tương lai`);
      assert.equal(X.periodKey(period, reset - 1), X.periodKey(period, t), `${period}: ngay trước reset vẫn cùng chu kỳ`);
      assert.notEqual(X.periodKey(period, reset), X.periodKey(period, t), `${period}: đúng lúc reset đã sang chu kỳ mới`);
      const local = new Date(reset + 7 * HOUR);
      assert.equal(local.getUTCHours() + local.getUTCMinutes() + local.getUTCSeconds(), 0, `${period}: reset đúng 00:00 giờ VN`);
      if (period === 'week')  assert.equal(local.getUTCDay(), 1, 'reset tuần rơi vào thứ Hai');
      if (period === 'month') assert.equal(local.getUTCDate(), 1, 'reset tháng rơi vào ngày 1');
    }
  }
});

test('hạn mức THEO TUẦN: cộng dồn nhiều ngày, hết thì báo, sang thứ Hai là mua lại được', async () => {
  await withOffer('crystalsmp', { limit: 100, limitPeriod: 'week' }, async () => {
    await seed({ gold: 100000 });
    now = vn(2026, 12, 7, 9);                                   // thứ Hai
    assert.equal((await buy('crystalsmp', 60)).ok, true);
    now = vn(2026, 12, 9, 20);                                  // thứ Tư — vẫn cùng tuần
    const r = await buy('crystalsmp', 50);
    assert.equal(r.error, 'period_limit');
    assert.equal(r.remaining, 40);
    assert.equal(r.period, 'week');
    assert.match(r.message, /Tuần này bạn chỉ còn mua được \*\*40\*\*/);
    assert.match(r.message, /<t:\d+:R>/);
    assert.equal((await buy('crystalsmp', 40)).ok, true);

    now = vn(2026, 12, 13, 23, 59);                             // chủ nhật — vẫn hết hạn mức
    const full = await buy('crystalsmp', 1);
    assert.equal(full.error, 'period_limit');
    assert.match(full.message, /hết hạn mức tuần này \(\*\*100\*\*/);

    now = vn(2026, 12, 14, 0, 0);                               // thứ Hai tuần sau
    assert.equal((await buy('crystalsmp', 100)).ok, true);
  });
});

test('hạn mức THEO THÁNG: cộng dồn nhiều tuần, sang tháng mới thì làm mới', async () => {
  await withOffer('townyrpg', { limit: 10, limitPeriod: 'month' }, async () => {
    await seed({ gold: 100000 });
    now = vn(2026, 12, 2);
    assert.equal((await buy('townyrpg', 6)).ok, true);
    now = vn(2026, 12, 28, 12);                                 // gần cuối tháng
    assert.equal((await buy('townyrpg', 5)).error, 'period_limit');
    assert.equal((await buy('townyrpg', 4)).ok, true);
    now = vn(2026, 12, 31, 23, 59);
    assert.equal((await buy('townyrpg', 1)).error, 'period_limit');
    now = vn(2027, 1, 1, 0, 0);
    assert.equal((await buy('townyrpg', 10)).ok, true);
  });
});

test('mỗi server chọn chu kỳ riêng (TownyRPG theo tuần, CrystalSMP theo ngày)', async () => {
  await withOffer('townyrpg', { limit: 3, limitPeriod: 'week' }, async () => {
    await withOffer('crystalsmp', { limit: 5, limitPeriod: 'day' }, async () => {
      await seed({ gold: 100000 });
      now = vn(2026, 12, 7, 10);
      assert.equal((await buy('townyrpg', 3)).ok, true);
      assert.equal((await buy('crystalsmp', 5)).ok, true);
      now = vn(2026, 12, 8, 10);                                // hôm sau
      assert.equal((await buy('townyrpg', 1)).error, 'period_limit');   // tuần vẫn chưa qua
      assert.equal((await buy('crystalsmp', 5)).ok, true);              // ngày mới → mua lại được
    });
  });
});

test('đổi chu kỳ giữa chừng: hoàn tiền trả hạn mức về ĐÚNG chu kỳ lúc mua', async () => {
  await seed({ gold: 100000 });
  now = vn(2026, 12, 7, 10);
  const { claim } = await buy('crystalsmp', 30);                 // lúc này hạn mức theo ngày
  assert.equal(claim.period, '2026-12-07');

  await withOffer('crystalsmp', { limitPeriod: 'month' }, async () => {
    assert.equal((await buy('crystalsmp', 20)).ok, true);        // đếm vào khoá tháng "2026-12"
    await X.ackClaim({ server: 'crystalsmp', id: claim.id, status: 'failed' });

    const usage = fake.dump('exchange_usage');
    assert.equal(usage[`${U}:crystalsmp:2026-12-07`].amount, 0);  // đã hoàn về chu kỳ ngày cũ
    assert.equal(usage[`${U}:crystalsmp:2026-12`].amount, 20);    // hạn mức tháng không bị đụng
  });
});

test('dữ liệu cho shop: nhãn chu kỳ + thời điểm làm mới, hạn mức vô hạn không có mốc', async () => {
  await withOffer('townyrpg', { limit: 25, limitPeriod: 'week' }, async () => {
    await seed();
    now = vn(2026, 12, 9, 15);                                   // thứ Tư
    await buy('townyrpg', 2);
    const st = (await X.getShopStatus(U)).find((x) => x.offer.id === 'townyrpg');
    assert.equal(st.label, 'Tuần này');
    assert.equal(st.used, 2);
    assert.equal(st.remaining, 23);
    assert.equal(st.resetAt, vn(2026, 12, 14, 0, 0));            // thứ Hai kế tiếp 00:00 VN
  });
});
