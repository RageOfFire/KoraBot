/**
 * EQUIP MANAGER
 * Xử lý mua, equip, unequip trang bị
 * Cộng/trừ stat trực tiếp vào players table
 */

const { db, getPlayer, updatePlayer } = require('./db');
const { EQUIPMENT, SLOT_FIELD }             = require('./equipment');

// ── Lấy equipment inventory của player ───────────────────────────────────────
async function getEquipInventory(userId) {
  const { data } = await db
    .from('equipment_inventory')
    .select('item_id, obtained_at')
    .eq('user_id', userId)
    .order('obtained_at');
  return data ?? [];
}

// ── Kiểm tra player đã có item này chưa ──────────────────────────────────────
async function hasEquipItem(userId, itemId) {
  const { data } = await db
    .from('equipment_inventory')
    .select('id')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .maybeSingle();
  return !!data;
}

// ── Mua equipment ─────────────────────────────────────────────────────────────
async function buyEquipment(userId, itemId) {
  const item   = EQUIPMENT[itemId];
  if (!item) return { error: 'Item không tồn tại!' };

  const player = await getPlayer(userId);
  if (!player) return { error: 'Không tìm thấy nhân vật!' };

  // Đã có chưa
  const owned = await hasEquipItem(userId, itemId);
  if (owned) return { error: `Bạn đã có **${item.name}** rồi!` };

  // Level check (chỉ enforce khi level_req hợp lệ)
  if (Number.isFinite(item.level_req) && player.level < item.level_req) {
    return { error: `Cần **Level ${item.level_req}** để mua! (Bạn đang Level ${player.level})` };
  }

  // Đủ gold không
  if (player.gold < item.price) {
    return { error: `Không đủ Gold! Cần **${item.price.toLocaleString()}** nhưng bạn có **${player.gold.toLocaleString()}**.` };
  }

  // Trừ gold + thêm vào equipment_inventory
  await updatePlayer(userId, {
    gold:            player.gold - item.price,
    stat_gold_spent: (player.stat_gold_spent ?? 0) + item.price,
  });

  await db
    .from('equipment_inventory')
    .insert({ user_id: userId, item_id: itemId });

  return { success: true, item, newGold: player.gold - item.price };
}

// ── Equip item ─────────────────────────────────────────────────────────────────
async function equipItem(userId, itemId) {
  const item = EQUIPMENT[itemId];
  if (!item) return { error: 'Item không tồn tại!' };

  const owned = await hasEquipItem(userId, itemId);
  if (!owned) return { error: `Bạn chưa có **${item.name}**! Mua ở \`/shop\` trước.` };

  const player  = await getPlayer(userId);
  const slotKey = SLOT_FIELD[item.type]; // 'equip_weapon' | 'equip_armor' | 'equip_accessory'
  const current = player[slotKey];       // item_id đang mặc (hoặc null)

  // Tính stat delta
  const updates = { [slotKey]: itemId };

  // Trừ stat của item cũ
  if (current && EQUIPMENT[current]) {
    const old = EQUIPMENT[current];
    for (const [stat, val] of Object.entries(old.stat_bonus)) {
      updates[stat] = (player[stat] ?? 0) - val;
    }
  }

  // Cộng stat của item mới
  for (const [stat, val] of Object.entries(item.stat_bonus)) {
    updates[stat] = (updates[stat] ?? player[stat] ?? 0) + val;
  }

  // Nếu tăng max_hp thì cũng tăng hp hiện tại (cảm giác tốt hơn)
  if (item.stat_bonus.max_hp) {
    updates.hp = Math.min(
      (player.hp ?? 0) + item.stat_bonus.max_hp,
      updates.max_hp ?? player.max_hp
    );
  }

  // Nếu unequip item cũ làm max_hp giảm → clamp hp
  if (current && EQUIPMENT[current]?.stat_bonus?.max_hp) {
    const newMaxHp = updates.max_hp ?? player.max_hp;
    updates.hp = Math.min(player.hp, newMaxHp);
  }

  await updatePlayer(userId, updates);

  return {
    success:    true,
    item,
    oldItem:    current ? EQUIPMENT[current] : null,
  };
}

// ── Unequip item (tháo ra, không xóa khỏi inventory) ─────────────────────────
async function unequipItem(userId, type) {
  const slotKey = SLOT_FIELD[type];
  if (!slotKey) return { error: 'Loại trang bị không hợp lệ!' };

  const player  = await getPlayer(userId);
  const current = player[slotKey];
  if (!current) return { error: 'Bạn không mặc gì ở slot này!' };

  const item    = EQUIPMENT[current];
  const updates = { [slotKey]: null };

  // Trừ stat
  for (const [stat, val] of Object.entries(item?.stat_bonus ?? {})) {
    updates[stat] = Math.max(0, (player[stat] ?? 0) - val);
  }

  // Clamp HP nếu max_hp giảm
  if (item?.stat_bonus?.max_hp) {
    updates.hp = Math.min(player.hp, updates.max_hp ?? player.max_hp);
  }

  await updatePlayer(userId, updates);

  return { success: true, item };
}

module.exports = { getEquipInventory, hasEquipItem, buyEquipment, equipItem, unequipItem };
