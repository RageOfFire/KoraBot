const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

// ─── Player ───────────────────────────────────────────────────────────────────

async function getPlayer(userId) {
  const { data, error } = await supabase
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
  const { data, error } = await supabase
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
  const { data, error } = await supabase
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
  const { data } = await supabase
    .from('inventory')
    .select('*')
    .eq('user_id', userId);
  return data || [];
}

async function addItem(userId, itemId, quantity = 1) {
  // Check xem đã có chưa
  const { data: existing } = await supabase
    .from('inventory')
    .select('*')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .single();

  if (existing) {
    await supabase
      .from('inventory')
      .update({ quantity: existing.quantity + quantity })
      .eq('user_id', userId)
      .eq('item_id', itemId);
  } else {
    await supabase
      .from('inventory')
      .insert({ user_id: userId, item_id: itemId, quantity });
  }
}

async function removeItem(userId, itemId, quantity = 1) {
  const { data: existing } = await supabase
    .from('inventory')
    .select('*')
    .eq('user_id', userId)
    .eq('item_id', itemId)
    .single();

  if (!existing || existing.quantity < quantity) return false;

  if (existing.quantity === quantity) {
    await supabase
      .from('inventory')
      .delete()
      .eq('user_id', userId)
      .eq('item_id', itemId);
  } else {
    await supabase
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

module.exports = {
  supabase,
  getPlayer, createPlayer, updatePlayer,
  getInventory, addItem, removeItem,
  addExp,
};
