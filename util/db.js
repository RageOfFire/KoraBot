/**
 * DB HELPERS — dữ liệu người chơi, túi đồ, EXP, bảng xếp hạng.
 * Lưu trữ: Firebase Firestore (xem util/firestore.js).
 * `db` có cú pháp query giống supabase-js nên toàn bộ command/event dùng chung.
 */

const { db, init } = require('./firestore');

// ─── Player ───────────────────────────────────────────────────────────────────

async function getPlayer(userId) {
  const { data, error } = await db
    .from('players')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle(); // trả null nếu không có row, không throw error
  if (error) {
    console.error('[DB] getPlayer error:', error.message);
    return null;
  }
  return data;
}

async function createPlayer(userId, username) {
  const { data, error } = await db
    .from('players')
    .insert({
      user_id: userId,
      username,
      hp: 100,
      max_hp: 100,
      attack: 12,
      defense: 5,
      level: 1,
      exp: 0,
      exp_needed: 100,
      gold: 50,
    })
    .select()
    .single();
  if (error) {
    console.error('[DB] createPlayer error:', error.message);
    return null;
  }
  return data;
}

async function updatePlayer(userId, updates) {
  const { data, error } = await db
    .from('players')
    .update(updates)
    .eq('user_id', userId)
    .select()
    .maybeSingle();
  if (error) {
    console.error('[DB] updatePlayer error:', error.message);
    return null;
  }
  return data;
}

// ─── Inventory ────────────────────────────────────────────────────────────────

async function getInventory(userId) {
  const { data } = await db
    .from('inventory')
    .select('*')
    .eq('user_id', userId);
  return data || [];
}

async function addItem(userId, itemId, quantity = 1) {
  // Check xem đã có chưa
  const { data: existing } = await db
    .from('inventory')
    .select('*')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .single();

  if (existing) {
    await db
      .from('inventory')
      .update({ quantity: existing.quantity + quantity })
      .eq('user_id', userId)
      .eq('item_id', itemId);
  } else {
    await db
      .from('inventory')
      .insert({ user_id: userId, item_id: itemId, quantity });
  }
}

async function removeItem(userId, itemId, quantity = 1) {
  const { data: existing } = await db
    .from('inventory')
    .select('*')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .single();

  if (!existing || existing.quantity < quantity) return false;

  if (existing.quantity === quantity) {
    await db
      .from('inventory')
      .delete()
      .eq('user_id', userId)
      .eq('item_id', itemId);
  } else {
    await db
      .from('inventory')
      .update({ quantity: existing.quantity - quantity })
      .eq('user_id', userId)
      .eq('item_id', itemId);
  }
  return true;
}

// ─── Level up helper ──────────────────────────────────────────────────────────

async function addExp(userId, expGain) {
  const player = await getPlayer(userId);
  if (!player) return null;

  let { exp, exp_needed, level, max_hp, attack, defense } = player;
  exp += expGain;

  const messages = [];

  while (exp >= exp_needed) {
    exp -= exp_needed;
    level += 1;
    max_hp += 15;
    attack += 3;
    defense += 2;
    exp_needed = Math.floor(exp_needed * 1.4);
    messages.push(`🎉 **LEVEL UP!** Bạn đã lên **Level ${level}**! (+15 HP, +3 ATK, +2 DEF)`);
  }

  const updated = await updatePlayer(userId, {
    exp, exp_needed, level, max_hp, attack, defense,
    hp: Math.min(player.hp, max_hp), // không vượt max_hp mới
  });

  return { player: updated, levelUpMessages: messages };
}

// ─── Leaderboard ──────────────────────────────────────────────────────────────
// Firestore tính tiền theo số document đọc, nên đọc toàn bộ players mỗi lần bấm
// "trang sau" là phí. Cache 60 giây: mọi lần /top + phân trang trong 1 phút chỉ tốn 1 lượt đọc.

const LB_TTL = 60_000;
let lbCache = { at: 0, rows: null };

async function loadLeaderboardRows() {
  if (lbCache.rows && Date.now() - lbCache.at < LB_TTL) return lbCache.rows;
  const { data } = await db
    .from('players')
    .select('user_id, username, level, exp, gold, exp_needed');
  lbCache = { at: Date.now(), rows: data ?? [] };
  return lbCache.rows;
}

function resetLeaderboardCache() { lbCache = { at: 0, rows: null }; }

/**
 * @param {'level'|'gold'} sort
 * @returns {{ rows: object[], total: number, selfRank: {rank:number}|null }}
 */
async function getLeaderboard(sort, page, pageSize, userId) {
  const rows = [...(await loadLeaderboardRows())];
  rows.sort(sort === 'gold'
    ? (a, b) => (b.gold - a.gold) || (b.level - a.level) || (b.exp - a.exp)
    : (a, b) => (b.level - a.level) || (b.exp - a.exp) || (b.gold - a.gold));

  const idx = rows.findIndex((r) => r.user_id === userId);
  return {
    rows: rows.slice(page * pageSize, page * pageSize + pageSize),
    total: rows.length,
    selfRank: idx >= 0 ? { rank: idx + 1 } : null,
  };
}

module.exports = {
  db, init,
  getPlayer, createPlayer, updatePlayer,
  getInventory, addItem, removeItem,
  addExp,
  getLeaderboard, resetLeaderboardCache,
};
