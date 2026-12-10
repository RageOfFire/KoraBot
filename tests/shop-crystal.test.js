'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

const firestore = require('../util/firestore');
const FakeFirestore = require('./fake-firestore');
const D = require('../util/db');
const X = require('../util/exchange');
const shop = require('../slashcommands/rpg/shop');

const U    = '100000000000000001';
const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

let fake;
test.beforeEach(async () => {
  fake = new FakeFirestore();
  firestore._setFirestore(fake);
  D.resetLeaderboardCache();
  process.env.MC_SECRET_TOWNYRPG = 'a';
  process.env.MC_SECRET_CRYSTALSMP = 'b';
  X.setNotifier(null);
  await D.createPlayer(U, 'A');
  await D.updatePlayer(U, { gold: 1000 });
});

const link = (server, name = 'Steve') => X.syncLinks(server, [{ discord_id: U, uuid: UUID, name }], { allowEmpty: true });

// ─── view hợp lệ với giới hạn của Discord ─────────────────────────────────────

test('hàng tab có đúng 5 nút (tối đa của Discord), tab hiện tại được tô nổi bật', () => {
  const row = shop.buildTabRow('crystal').toJSON();
  assert.equal(row.components.length, 5);
  assert.deepEqual(row.components.map((c) => c.custom_id),
    ['shop_tab_consumable', 'shop_tab_weapon', 'shop_tab_armor', 'shop_tab_accessory', 'shop_tab_crystal']);
  assert.equal(row.components[4].style, 1);        // Primary
  assert.equal(row.components[0].style, 2);        // Secondary
});

test('view: server đã liên kết hiển thị tên + hạn mức, chưa liên kết thì hướng dẫn, nút đúng trạng thái', async () => {
  await link('townyrpg', 'Steve');
  const player = await D.getPlayer(U);
  const view = shop.buildCrystalView(player, await X.getShopStatus(U));

  const e = view.embed.toJSON();
  assert.equal(e.fields[0].name, '🏰 TownyRPG — 100 Gold = 1 Crystal');
  assert.match(e.fields[0].value, /Steve/);
  assert.match(e.fields[0].value, /0\/10/);
  assert.match(e.fields[0].value, /còn \*\*10\*\*/);
  assert.equal(e.fields[1].name, '💎 CrystalSMP — 10 Gold = 1 Crystal');
  assert.match(e.fields[1].value, /discord link/);
  assert.match(e.fields[2].value, /1,000|1\.000/);

  const btns = view.row.toJSON().components;
  assert.deepEqual(btns.map((b) => b.custom_id), ['shop_crystal_townyrpg', 'shop_crystal_crystalsmp']);
  assert.equal(btns[0].style, 3);                  // Success (đã liên kết)
  assert.equal(btns[1].style, 2);                  // Secondary (chưa liên kết)
  assert.ok(!btns[0].disabled && !btns[1].disabled);
});

test('view: server chưa đặt secret → nút bị khoá; hạn mức vô hạn hiển thị ∞', async () => {
  delete process.env.MC_SECRET_CRYSTALSMP;
  const old = X.OFFERS.townyrpg.limit;
  X.OFFERS.townyrpg.limit = Infinity;
  try {
    await link('townyrpg');
    const view = shop.buildCrystalView(await D.getPlayer(U), await X.getShopStatus(U));
    const e = view.embed.toJSON();
    assert.match(e.fields[0].value, /0\/∞/);
    assert.doesNotMatch(e.fields[0].value, /còn/);
    assert.match(e.fields[1].value, /Chưa kết nối server/);
    const btns = view.row.toJSON().components;
    assert.equal(btns[1].disabled, true);
    assert.ok(!btns[0].disabled);
  } finally { X.OFFERS.townyrpg.limit = old; }
});

test('popup mua: id/tiêu đề/nhãn nằm trong giới hạn Discord, mặc định 1', () => {
  for (const offer of Object.values(X.OFFERS)) {
    const m = shop.buildCrystalModal(offer).toJSON();
    assert.equal(m.custom_id, `shop_crystal_modal_${offer.id}`);
    assert.ok(m.title.length <= 45);
    const input = m.components[0].components[0];
    assert.equal(input.custom_id, 'amount');
    assert.ok(input.label.length <= 45);
    assert.equal(input.value, '1');
    assert.equal(input.max_length, 4);
  }
});

// ─── luồng bấm nút → popup → mua ──────────────────────────────────────────────

function fakeInteractions(server, typed, { timeout = false } = {}) {
  const log = { modals: [], followUps: [], edits: [], filter: null };
  const submit = {
    customId: `shop_crystal_modal_${server}`,
    user: { id: U },
    deferUpdate: async () => { log.deferred = true; },
    fields: { getTextInputValue: (id) => { assert.equal(id, 'amount'); return typed; } },
    followUp: async (o) => { log.followUps.push(o); },
    editReply: async (o) => { log.edits.push(o); },
  };
  const interaction = {
    customId: `shop_crystal_${server}`,
    user: { id: U },
    showModal: async (m) => { log.modals.push(m.toJSON()); },
    awaitModalSubmit: async (opts) => { log.filter = opts.filter; if (timeout) throw new Error('timeout'); return submit; },
  };
  return { interaction, submit, log };
}

test('bấm nút → popup → nhập 3 → tạo đơn, trừ Gold, làm mới shop, báo riêng cho người mua', async () => {
  await link('townyrpg');
  const { interaction, log } = fakeInteractions('townyrpg', '3');
  await shop.handleShopInteraction(interaction);

  assert.equal(log.modals.length, 1);
  assert.equal(log.modals[0].custom_id, 'shop_crystal_modal_townyrpg');
  assert.equal(log.deferred, true);

  assert.equal((await D.getPlayer(U)).gold, 700);
  const claims = Object.values(fake.dump('mc_claims'));
  assert.equal(claims.length, 1);
  assert.equal(claims[0].amount, 3);
  assert.equal(claims[0].server, 'townyrpg');

  assert.equal(log.followUps.length, 1);
  assert.equal(log.followUps[0].ephemeral, true);
  assert.match(log.followUps[0].content, /3 Crystal TownyRPG/);

  assert.equal(log.edits.length, 1);                                       // shop được vẽ lại
  assert.match(log.edits[0].embeds[0].toJSON().fields[0].value, /3\/10/);
  assert.match(log.edits[0].embeds[0].toJSON().fields.at(-1).value, /700/);
});

test('filter của popup chỉ nhận đúng popup của đúng người', async () => {
  const { interaction, log } = fakeInteractions('crystalsmp', '1');
  await shop.handleShopInteraction(interaction);
  assert.equal(log.filter({ customId: 'shop_crystal_modal_crystalsmp', user: { id: U } }), true);
  assert.equal(log.filter({ customId: 'shop_crystal_modal_crystalsmp', user: { id: 'khac' } }), false);
  assert.equal(log.filter({ customId: 'shop_crystal_modal_townyrpg', user: { id: U } }), false);
});

test('nhập sai (chữ, số âm, số thập phân, rỗng) → báo lỗi, không trừ Gold, không tạo đơn', async () => {
  await link('crystalsmp');
  for (const typed of ['abc', '-5', '2.5', '', '1e3', ' ', '0']) {
    const { interaction, log } = fakeInteractions('crystalsmp', typed);
    await shop.handleShopInteraction(interaction);
    assert.match(log.followUps[0].content, /❌/, `typed="${typed}"`);
  }
  assert.equal((await D.getPlayer(U)).gold, 1000);
  assert.equal(fake.count('mc_claims'), 0);
});

test('chưa liên kết → hướng dẫn /discord link, không trừ Gold', async () => {
  const { interaction, log } = fakeInteractions('townyrpg', '1');
  await shop.handleShopInteraction(interaction);
  assert.match(log.followUps[0].content, /discord link/);
  assert.equal((await D.getPlayer(U)).gold, 1000);
});

test('không nhập popup trong thời hạn → không làm gì, không lỗi', async () => {
  await link('townyrpg');
  const { interaction, log } = fakeInteractions('townyrpg', '5', { timeout: true });
  await shop.handleShopInteraction(interaction);
  assert.equal(log.followUps.length, 0);
  assert.equal(fake.count('mc_claims'), 0);
  assert.equal((await D.getPlayer(U)).gold, 1000);
});

test('showModal lỗi (interaction hết hạn) không làm sập handler', async () => {
  const interaction = { customId: 'shop_crystal_townyrpg', user: { id: U }, showModal: async () => { throw new Error('Unknown interaction'); } };
  const real = console.error; console.error = () => {};
  await assert.doesNotReject(() => shop.handleShopInteraction(interaction));
  console.error = real;
});

test('server lạ trong customId bị bỏ qua', async () => {
  const { interaction, log } = fakeInteractions('khongco', '1');
  await shop.handleShopInteraction(interaction);
  assert.equal(log.modals.length, 0);
});

test('view: hiện đúng nhãn chu kỳ (tuần/tháng) và mốc làm mới dạng thời gian Discord', async () => {
  const saved = { a: { ...X.OFFERS.townyrpg }, b: { ...X.OFFERS.crystalsmp } };
  Object.assign(X.OFFERS.townyrpg,   { limit: 40, limitPeriod: 'week' });
  Object.assign(X.OFFERS.crystalsmp, { limit: 300, limitPeriod: 'month' });
  try {
    await link('townyrpg'); await link('crystalsmp');
    const view = shop.buildCrystalView(await D.getPlayer(U), await X.getShopStatus(U));
    const f = view.embed.toJSON().fields;
    assert.match(f[0].value, /Tuần này: \*\*0\/40\*\* · còn \*\*40\*\* · làm mới <t:\d{10}:R>/);
    assert.match(f[1].value, /Tháng này: \*\*0\/300\*\* · còn \*\*300\*\* · làm mới <t:\d{10}:R>/);
  } finally { Object.assign(X.OFFERS.townyrpg, saved.a); Object.assign(X.OFFERS.crystalsmp, saved.b); }
});

test('view: hạn mức vô hạn không hiện mốc làm mới', async () => {
  const old = X.OFFERS.townyrpg.limit;
  X.OFFERS.townyrpg.limit = Infinity;
  try {
    await link('townyrpg');
    const f = shop.buildCrystalView(await D.getPlayer(U), await X.getShopStatus(U)).embed.toJSON().fields;
    assert.match(f[0].value, /0\/∞/);
    assert.doesNotMatch(f[0].value, /làm mới/);
  } finally { X.OFFERS.townyrpg.limit = old; }
});
