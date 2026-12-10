/**
 * Chạy: npm test
 * Test các hàm thật của bot (addExp, addItem, startExplore, ...) trên Firestore giả,
 * để bắt lỗi logic dữ liệu mà không cần kết nối Firebase.
 */
'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

const firestore = require('../util/firestore');
const FakeFirestore = require('./fake-firestore');
const D = require('../util/db');
const { db } = D;

// Tắt log lỗi DB trong test (các test cố tình gây lỗi)
const realError = console.error;
function quiet(fn) { return async () => { console.error = () => {}; try { await fn(); } finally { console.error = realError; } }; }

let fake;
test.beforeEach(() => {
  fake = new FakeFirestore();
  firestore._setFirestore(fake);
  D.resetLeaderboardCache();
});

// ─── players ──────────────────────────────────────────────────────────────────

test('getPlayer trả null khi chưa có, createPlayer điền đủ default', async () => {
  assert.equal(await D.getPlayer('111'), null);

  const p = await D.createPlayer('111', 'Alice');
  assert.equal(p.user_id, '111');
  assert.equal(p.hp, 100);
  assert.equal(p.gold, 50);
  assert.equal(p.stat_kills, 0);
  assert.equal(p.equip_weapon, null);
  assert.equal(p.guild_id, null);
  assert.equal((await D.getPlayer('111')).username, 'Alice');
});

test('getPlayer chỉ tốn đúng 1 lượt đọc document', async () => {
  await D.createPlayer('111', 'Alice');
  fake.resetStats();
  await D.getPlayer('111');
  assert.deepEqual(fake.stats, { reads: 1, writes: 0 });
});

test('createPlayer trùng user_id → lỗi unique, trả null (không ghi đè)', quiet(async () => {
  await D.createPlayer('111', 'Alice');
  await db.from('players').update({ gold: 999 }).eq('user_id', '111');
  assert.equal(await D.createPlayer('111', 'Bob'), null);
  const p = await D.getPlayer('111');
  assert.equal(p.username, 'Alice');
  assert.equal(p.gold, 999);
}));

test('updatePlayer merge field, bỏ qua undefined, cập nhật updated_at', async () => {
  const p = await D.createPlayer('111', 'Alice');
  await new Promise((r) => setTimeout(r, 5));
  const up = await D.updatePlayer('111', { gold: 200, stat_gold_earned: undefined });
  assert.equal(up.gold, 200);
  assert.equal(up.username, 'Alice');
  assert.ok(up.updated_at > p.updated_at);
  assert.equal(fake.dump('players')['111'].stat_gold_earned, 0);
});

test('updatePlayer lên người chưa tồn tại → null, KHÔNG tạo doc rác', async () => {
  assert.equal(await D.updatePlayer('999', { gold: 1 }), null);
  assert.equal(fake.count('players'), 0);
});

test('update không cần trả dữ liệu thì không tốn lượt đọc', async () => {
  await D.createPlayer('111', 'Alice');
  fake.resetStats();
  await db.from('players').update({ last_fight: 'x' }).eq('user_id', '111');
  assert.deepEqual(fake.stats, { reads: 0, writes: 1 });
});

test('addExp: lên nhiều level, exp_needed tăng 1.4x, HP không vượt max', async () => {
  await D.createPlayer('111', 'Alice');
  const { player, levelUpMessages } = await D.addExp('111', 250);
  assert.equal(player.level, 3);
  assert.equal(player.exp, 10);
  assert.equal(player.exp_needed, 196);
  assert.equal(player.max_hp, 130);
  assert.equal(levelUpMessages.length, 2);
});

// ─── inventory ────────────────────────────────────────────────────────────────

test('inventory: cộng dồn số lượng, trừ, xoá khi về 0', async () => {
  await D.createPlayer('111', 'Alice');
  await D.addItem('111', 'potion', 1);
  await D.addItem('111', 'potion', 2);
  await D.addItem('111', 'smoke_bomb', 1);

  let inv = await D.getInventory('111');
  assert.equal(inv.length, 2);
  assert.equal(inv.find((i) => i.item_id === 'potion').quantity, 3);

  assert.equal(await D.removeItem('111', 'potion', 1), true);
  assert.equal(await D.removeItem('111', 'potion', 2), true);
  assert.equal(await D.removeItem('111', 'potion', 1), false);
  inv = await D.getInventory('111');
  assert.deepEqual(inv.map((i) => i.item_id), ['smoke_bomb']);
});

test('inventory của người khác không bị lẫn', async () => {
  await D.addItem('111', 'potion', 1);
  await D.addItem('222', 'potion', 5);
  assert.equal((await D.getInventory('111'))[0].quantity, 1);
  assert.equal((await D.getInventory('222'))[0].quantity, 5);
});

// ─── id số, default, cascade ──────────────────────────────────────────────────

test('id số tự tăng, kể cả khi insert song song (không trùng id)', async () => {
  const results = await Promise.all(
    ['A', 'B', 'C', 'D', 'E'].map((n) =>
      db.from('guilds').insert({ name: n, tag: n, owner_id: '1' }).select().single())
  );
  const ids = results.map((r) => r.data.id).sort((a, b) => a - b);
  assert.deepEqual(ids, [1, 2, 3, 4, 5]);
  assert.equal(results[0].data.buff_exp, 1.0);   // default — nếu thiếu, guild.buff_exp.toFixed() sẽ crash
  assert.equal(results[0].data.bank, 0);
  assert.equal(results[0].data.level, 1);
});

test('xoá guild → thành viên + lời mời bị xoá theo (ON DELETE CASCADE)', async () => {
  const { data: g } = await db.from('guilds').insert({ name: 'G', tag: 'G', owner_id: '1' }).select().single();
  await db.from('guild_members').insert({ guild_id: g.id, user_id: '1', username: 'a', role: 'owner' });
  await db.from('guild_members').insert({ guild_id: g.id, user_id: '2', username: 'b' });
  await db.from('guild_invites').upsert({ guild_id: g.id, user_id: '3', invited_by: '1' }, { onConflict: 'guild_id,user_id' });

  await db.from('guilds').delete().eq('id', g.id);
  assert.equal(fake.count('guilds'), 0);
  assert.equal(fake.count('guild_members'), 0);
  assert.equal(fake.count('guild_invites'), 0);
});

test('xoá dungeon session → thành viên bị xoá theo (nếu sót sẽ kẹt "đang trong party")', async () => {
  const { data: s } = await db.from('dungeon_sessions').insert({ leader_id: '1', channel_id: 'c' }).select().single();
  for (const u of ['1', '2']) {
    await db.from('dungeon_members').insert({ session_id: s.id, user_id: u, username: u, hp: 1, max_hp: 1, attack: 1, defense: 1 });
  }
  assert.equal(s.status, 'waiting');
  await db.from('dungeon_sessions').delete().eq('id', s.id);
  assert.equal(fake.count('dungeon_members'), 0);
  const { data } = await db.from('dungeon_members').select('session_id').eq('user_id', '1').maybeSingle();
  assert.equal(data, null);
});

test('eq("id", "3") dạng chuỗi vẫn khớp id số 3', async () => {
  for (let i = 0; i < 3; i++) await db.from('guilds').insert({ name: `g${i}`, tag: `t${i}`, owner_id: '1' });
  const { data } = await db.from('guilds').select('name').eq('id', '3').maybeSingle();
  assert.equal(data.name, 'g2');
});

// ─── single / maybeSingle ─────────────────────────────────────────────────────

test('single(): 0 dòng → data null + lỗi PGRST116 (addItem dựa vào điều này)', async () => {
  const r = await db.from('inventory').select('*').eq('user_id', 'x').eq('item_id', 'y').single();
  assert.equal(r.data, null);
  assert.equal(r.error.code, 'PGRST116');
});

test('maybeSingle(): 0 dòng → null không lỗi; nhiều dòng → lỗi', async () => {
  assert.deepEqual(await db.from('guilds').select('*').eq('name', 'zz').maybeSingle(), { data: null, error: null, count: null });
  await db.from('guilds').insert({ name: 'a', tag: 'a', owner_id: '1' });
  await db.from('guilds').insert({ name: 'b', tag: 'b', owner_id: '1' });
  const r = await db.from('guilds').select('*').eq('owner_id', '1').maybeSingle();
  assert.equal(r.error.code, 'PGRST116');
});

// ─── các kiểu query đặc biệt đang dùng trong code ─────────────────────────────

test('or(): duel đang diễn ra của một người (cả vai thách đấu lẫn bị thách)', async () => {
  await db.from('duel_sessions').insert({ challenger_id: 'A', target_id: 'B', channel_id: 'c', status: 'active' });
  await db.from('duel_sessions').insert({ challenger_id: 'C', target_id: 'D', channel_id: 'c', status: 'pending' });
  const q = (u) => db.from('duel_sessions').select('id').or(`challenger_id.eq.${u},target_id.eq.${u}`).eq('status', 'active').maybeSingle();
  assert.ok((await q('A')).data);
  assert.ok((await q('B')).data);
  assert.equal((await q('C')).data, null);     // pending, không phải active
  assert.equal((await q('Z')).data, null);
});

test('not(col, "is", null): chỉ lấy guild đang có buff', async () => {
  await db.from('guilds').insert({ name: 'a', tag: 'a', owner_id: '1', buff_expires_at: '2030-01-01T00:00:00.000Z' });
  await db.from('guilds').insert({ name: 'b', tag: 'b', owner_id: '1' });
  const { data } = await db.from('guilds').select('*').not('buff_expires_at', 'is', null);
  assert.deepEqual(data.map((g) => g.name), ['a']);
});

test('ilike: tìm guild không phân biệt hoa thường', async () => {
  const { getGuildByName } = require('../util/guildManager');
  await db.from('guilds').insert({ name: 'Dragon Slayers', tag: 'DS', owner_id: '1' });
  assert.equal((await getGuildByName('dragon slayers')).tag, 'DS');
  assert.equal(await getGuildByName('khong co'), null);
});

test('like tiền tố: lấy các cuộc chat thread_, bỏ dm_', async () => {
  const { saveHistory } = require('../util/chatbot');
  await saveHistory('dm_1', [{ role: 'user', content: 'hi' }]);
  await saveHistory('thread_5', [{ role: 'user', content: 'hi' }]);
  await saveHistory('thread_6', [{ role: 'user', content: 'hi' }]);
  const { data } = await db.from('chat_history').select('conversation_key, updated_at').like('conversation_key', 'thread_%');
  assert.deepEqual(data.map((r) => r.conversation_key).sort(), ['thread_5', 'thread_6']);
});

test('order + limit + maybeSingle: boss đang active mới nhất', async () => {
  const { getActiveBoss } = require('../util/bossManager');
  await db.from('boss_events').insert({ name: 'Old', hp: 1, max_hp: 1, attack: 1, defense: 1, channel_id: 'c', exp_reward: 1, gold_reward: 1, status: 'dead', created_at: '2026-01-01T00:00:00.000Z' });
  await db.from('boss_events').insert({ name: 'A', hp: 1, max_hp: 1, attack: 1, defense: 1, channel_id: 'c', exp_reward: 1, gold_reward: 1, created_at: '2026-02-01T00:00:00.000Z' });
  await db.from('boss_events').insert({ name: 'B', hp: 1, max_hp: 1, attack: 1, defense: 1, channel_id: 'c', exp_reward: 1, gold_reward: 1, created_at: '2026-03-01T00:00:00.000Z' });
  assert.equal((await getActiveBoss()).name, 'B');
});

test('order nhiều cột (guild members: role rồi joined_at)', async () => {
  await db.from('guild_members').insert({ guild_id: 1, user_id: '1', username: 'm1', role: 'member', joined_at: '2026-01-01T00:00:00.000Z' });
  await db.from('guild_members').insert({ guild_id: 1, user_id: '2', username: 'own', role: 'owner', joined_at: '2026-01-02T00:00:00.000Z' });
  await db.from('guild_members').insert({ guild_id: 1, user_id: '3', username: 'm0', role: 'member', joined_at: '2025-12-01T00:00:00.000Z' });
  const { data } = await db.from('guild_members').select('*').eq('guild_id', 1).order('role').order('joined_at');
  assert.deepEqual(data.map((m) => m.username), ['m0', 'm1', 'own']);
});

// ─── bot_config / AI settings ─────────────────────────────────────────────────

test('AI config: upsert nhiều key + đọc lại bằng in()', async () => {
  const { getAIConfig, setAIConfig } = require('../util/chatbot');
  let cfg = await getAIConfig();
  assert.equal(cfg.provider, 'gemini');          // mặc định
  assert.equal(cfg.fallback, true);

  await setAIConfig({ ai_provider: 'openrouter', ai_fallback: 'false', ai_or_model: 'x/y' });
  cfg = await getAIConfig();
  assert.equal(cfg.provider, 'openrouter');
  assert.equal(cfg.fallback, false);
  assert.equal(cfg.orModel, 'x/y');
  assert.equal(cfg.geminiModel, 'gemini-2.0-flash');

  await setAIConfig({ ai_provider: 'gemini' });  // ghi đè key đã có
  assert.equal((await getAIConfig()).provider, 'gemini');
  assert.equal(fake.count('bot_config'), 3);
});

test('chat history: giữ tối đa 20 tin gần nhất, xoá được', async () => {
  const { saveHistory, getHistory, clearHistory } = require('../util/chatbot');
  const msgs = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  await saveHistory('dm_1', msgs);
  const h = await getHistory('dm_1');
  assert.equal(h.length, 20);
  assert.equal(h[0].content, 'm10');
  await clearHistory('dm_1');
  assert.deepEqual(await getHistory('dm_1'), []);
});

// ─── combat (state lồng nhau) ─────────────────────────────────────────────────

test('combat: state lồng nhau được thay hẳn, buff đã xoá không "sống lại"', async () => {
  const C = require('../util/combatManager');
  await C.startCombat('1', { userId: '1', player: { hp: 10 }, enemy: { hp: 5 }, inventory: [{ item_id: 'potion', quantity: 1 }], itemDrops: [] });
  assert.equal(await C.isInCombat('1'), true);

  await C.updateCombat('1', { buffs: { attack_buff: { multiplier: 1.5, turnsLeft: 2 } } });
  assert.equal((await C.getCombat('1')).buffs.attack_buff.turnsLeft, 2);

  await C.updateCombat('1', { buffs: {} });
  assert.deepEqual((await C.getCombat('1')).buffs, {});

  await C.endCombat('1');
  assert.equal(await C.isInCombat('1'), false);
  assert.equal(await C.getCombat('1'), null);
});

// ─── explore ──────────────────────────────────────────────────────────────────

test('explore: /explore lần 2 sau khi lần 1 đã nhận thưởng phải chạy được', async () => {
  const E = require('../util/exploreManager');
  await D.createPlayer('111', 'Alice');

  const j1 = await E.startExplore('111', 'chan');
  assert.ok(j1 && j1.id);
  assert.equal((await E.getJob('111')).id, j1.id);

  await E.markCollected(j1.id);
  assert.equal(await E.getJob('111'), null);

  const j2 = await E.startExplore('111', 'chan');   // trước đây vi phạm UNIQUE(user_id)
  assert.ok(j2);
  assert.equal(j2.collected, false);
  assert.equal(j2.result, null);
  assert.equal((await E.getJob('111')).id, j2.id);
  assert.equal(fake.count('explore_jobs'), 1);
});

// ─── boss ─────────────────────────────────────────────────────────────────────

test('boss: spawn → đánh nhiều lần → damage cộng dồn, 1 participant / người', async () => {
  const B = require('../util/bossManager');
  await D.createPlayer('111', 'Alice');
  const { boss } = await B.spawnBoss('chan', B.BOSS_POOL[0]);
  assert.equal(boss.status, 'active');
  assert.equal(boss.hp, B.BOSS_POOL[0].hp);
  assert.ok(boss.expires_at);

  const r1 = await B.attackBoss(boss.id, '111', 100, 10);
  const r2 = await B.attackBoss(boss.id, '111', 100, 10);
  assert.ok(r1.damage > 0 && r2.damage > 0);

  const { data: parts } = await db.from('boss_participants').select('*').eq('boss_id', boss.id);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].damage, r1.damage + r2.damage);
  assert.equal(parts[0].username, 'Alice');

  // Không cho spawn boss thứ 2 khi đang có boss
  assert.ok((await B.spawnBoss('chan')).error);
});

// ─── leaderboard ──────────────────────────────────────────────────────────────

test('leaderboard: xếp theo level rồi exp / theo gold, có rank của người gọi', async () => {
  const mk = async (id, name, level, exp, gold) => { await D.createPlayer(id, name); await D.updatePlayer(id, { level, exp, gold }); };
  await mk('1', 'A', 5, 10, 100);
  await mk('2', 'B', 5, 50, 900);
  await mk('3', 'C', 9, 0, 10);

  const byLevel = await D.getLeaderboard('level', 0, 10, '1');
  assert.deepEqual(byLevel.rows.map((r) => r.username), ['C', 'B', 'A']);
  assert.equal(byLevel.selfRank.rank, 3);
  assert.equal(byLevel.total, 3);

  const byGold = await D.getLeaderboard('gold', 0, 10, '2');
  assert.deepEqual(byGold.rows.map((r) => r.username), ['B', 'A', 'C']);
  assert.equal(byGold.selfRank.rank, 1);

  const page2 = await D.getLeaderboard('level', 1, 2, '1');
  assert.deepEqual(page2.rows.map((r) => r.username), ['A']);
  assert.equal((await D.getLeaderboard('level', 0, 10, '999')).selfRank, null);
});

test('leaderboard: cache 60s — bấm phân trang liên tục chỉ đọc players 1 lần', async () => {
  for (let i = 0; i < 5; i++) await D.createPlayer(String(i), `P${i}`);
  fake.resetStats();
  await D.getLeaderboard('level', 0, 2, '1');
  const after1 = fake.stats.reads;
  await D.getLeaderboard('level', 1, 2, '1');
  await D.getLeaderboard('gold', 0, 2, '1');
  assert.equal(fake.stats.reads, after1);
});

// ─── guild EXP (dùng update lồng nhau + level up) ────────────────────────────

test('guild: addGuildExp lên cấp và cập nhật buff theo bảng cấp', async () => {
  const { addGuildExp } = require('../util/guildManager');
  const { data: g } = await db.from('guilds').insert({ name: 'G', tag: 'G', owner_id: '1' }).select().single();
  const r = await addGuildExp(g.id, 600);
  assert.equal(r.levelUp, true);
  const { data: after } = await db.from('guilds').select('*').eq('id', g.id).single();
  assert.equal(after.level, 2);
  assert.equal(after.buff_atk, 2);
});
