'use strict';

const test   = require('node:test');
const assert = require('node:assert/strict');

const firestore = require('../util/firestore');
const FakeFirestore = require('./fake-firestore');
const { migrate } = require('../scripts/migrate-supabase-to-firestore');
const D = require('../util/db');

const DATA = {
  players: [
    { user_id: '100000000000000001', username: 'A', hp: 80, max_hp: 130, attack: 20, defense: 9, level: 3, exp: 10, exp_needed: 196, gold: 500,
      created_at: '2026-07-15T10:00:00.123456+00:00', updated_at: '2026-07-16T10:00:00.5+00:00', last_daily: null, daily_streak: 4, guild_id: 7,
      stat_kills: 12, equip_weapon: 'iron_sword', equip_armor: null, equip_accessory: null },
    { user_id: '100000000000000002', username: 'B', hp: 100, max_hp: 100, attack: 12, defense: 5, level: 1, exp: 0, exp_needed: 100, gold: 50, guild_id: null },
    { user_id: '100000000000000003', username: 'C', hp: 100, max_hp: 100, attack: 12, defense: 5, level: 1, exp: 0, exp_needed: 100, gold: 50, guild_id: null },
  ],
  inventory: [
    { id: 4, user_id: '100000000000000001', item_id: 'potion', quantity: 3 },
    { id: 9, user_id: '100000000000000001', item_id: 'smoke_bomb', quantity: 1 },
    { id: 11, user_id: '100000000000000002', item_id: 'potion', quantity: 2 },
  ],
  equipment_inventory: [{ id: 2, user_id: '100000000000000001', item_id: 'iron_sword', obtained_at: '2026-07-20T00:00:00+00:00' }],
  guilds: [
    { id: 7, name: 'Alpha', tag: 'ALP', owner_id: '100000000000000001', bank: 250, buff_atk: 2, buff_def: 1, buff_exp: 1.05, level: 2, exp: 600, buff_expires_at: null },
    { id: 9, name: 'Beta', tag: 'BET', owner_id: '100000000000000002', bank: 0, buff_atk: 0, buff_def: 0, buff_exp: 1, level: 1, exp: 0, buff_expires_at: null },
  ],
  guild_members: [
    { id: 1, guild_id: 7, user_id: '100000000000000001', username: 'A', role: 'owner' },
    { id: 2, guild_id: 9, user_id: '100000000000000002', username: 'B', role: 'owner' },
  ],
  explore_jobs: [{ id: 5, user_id: '100000000000000001', channel_id: 'c1', finish_at: '2026-12-01T00:00:00+00:00', collected: false, result: null }],
  bot_config: [
    { key: 'boss_channel_id', value: '555' },
    { key: 'ai_provider', value: 'openrouter' },
  ],
  chat_history: [{ conversation_key: 'dm_100000000000000001', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'chào' }], updated_at: '2026-08-01T00:00:00+00:00' }],
};

function makeFetch(calls) {
  return async (url, opts) => {
    const u = new URL(url);
    calls.push({ table: u.pathname.split('/').pop(), headers: opts.headers });
    const rows = DATA[u.pathname.split('/').pop()] ?? [];
    const off = Number(u.searchParams.get('offset'));
    const lim = Number(u.searchParams.get('limit'));
    return { ok: true, status: 200, json: async () => rows.slice(off, off + lim), text: async () => '' };
  };
}

let fake;
test.beforeEach(() => { fake = new FakeFirestore(); firestore._setFirestore(fake); D.resetLeaderboardCache(); });

const run = (extra = {}) => migrate({ url: 'https://x.supabase.co/', key: 'k', pageSize: 2, log: () => {}, ...extra });

test('migrate: chuyển đủ mọi bảng, phân trang đúng (pageSize=2 < 3 players)', async () => {
  const calls = [];
  const summary = await run({ fetchImpl: makeFetch(calls) });
  assert.deepEqual(summary, { players: 3, inventory: 3, equipment_inventory: 1, guilds: 2, guild_members: 2, explore_jobs: 1, bot_config: 2, chat_history: 1 });
  assert.equal(fake.count('players'), 3);
  assert.equal(calls[0].headers.apikey, 'k');
  assert.equal(calls[0].headers.Authorization, 'Bearer k');
});

test('migrate: dữ liệu giữ nguyên, bot đọc lại được bằng các hàm thật', async () => {
  await run({ fetchImpl: makeFetch([]) });

  const a = await D.getPlayer('100000000000000001');
  assert.equal(a.gold, 500);
  assert.equal(a.guild_id, 7);
  assert.equal(a.equip_weapon, 'iron_sword');
  assert.equal(a.created_at, '2026-07-15T10:00:00.123456+00:00');     // chuỗi thời gian giữ nguyên

  const inv = await D.getInventory('100000000000000001');
  assert.deepEqual(inv.map((i) => [i.item_id, i.quantity]).sort(), [['potion', 3], ['smoke_bomb', 1]]);

  const { getAIConfig } = require('../util/chatbot');
  assert.equal((await getAIConfig()).provider, 'openrouter');

  const { getHistory } = require('../util/chatbot');
  assert.equal((await getHistory('dm_100000000000000001'))[1].content, 'chào');

  const { getJob } = require('../util/exploreManager');
  assert.equal((await getJob('100000000000000001')).id, 5);
});

test('migrate: id cũ được giữ, và bộ đếm được đẩy lên để id mới không đè', async () => {
  await run({ fetchImpl: makeFetch([]) });

  const { data: g7 } = await D.db.from('guilds').select('name').eq('id', 7).single();
  assert.equal(g7.name, 'Alpha');

  const { data: fresh } = await D.db.from('guilds').insert({ name: 'Gamma', tag: 'GAM', owner_id: '1' }).select().single();
  assert.equal(fresh.id, 10);                               // sau id lớn nhất cũ (9)
  assert.equal(fake.count('guilds'), 3);

  const { data: members } = await D.db.from('guild_members').select('*').eq('guild_id', 7);
  assert.equal(members.length, 1);
});

test('migrate: chạy lại 2 lần không nhân đôi dữ liệu', async () => {
  await run({ fetchImpl: makeFetch([]) });
  const before = ['players', 'inventory', 'guilds', 'guild_members', 'bot_config'].map((c) => fake.count(c));
  await run({ fetchImpl: makeFetch([]) });
  assert.deepEqual(['players', 'inventory', 'guilds', 'guild_members', 'bot_config'].map((c) => fake.count(c)), before);
});

test('migrate --dry-run: đếm nhưng không ghi gì', async () => {
  const summary = await run({ dryRun: true, fetchImpl: makeFetch([]) });
  assert.equal(summary.players, 3);
  assert.equal(fake.stats.writes, 0);
});

test('migrate: Supabase trả lỗi HTTP → báo lỗi rõ ràng, không ghi dở', async () => {
  const bad = async () => ({ ok: false, status: 401, text: async () => 'Invalid API key', json: async () => ({}) });
  await assert.rejects(() => run({ fetchImpl: bad }), /players.*401.*Invalid API key/);
  assert.equal(fake.count('players'), 0);
});

test('migrate: thiếu SUPABASE_URL/KEY → lỗi dễ hiểu', async () => {
  await assert.rejects(() => migrate({ url: '', key: '' }), /Thiếu SUPABASE_URL/);
});
