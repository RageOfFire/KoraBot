/**
 * COMBAT MANAGER — Supabase persistent (restart-safe)
 * Thay thế in-memory Map bằng bảng combat_sessions
 */

const { supabase } = require('./supabase');

async function startCombat(userId, state) {
  await supabase
    .from('combat_sessions')
    .upsert({ user_id: userId, state: { ...state, turn: 1, buffs: {} } },
             { onConflict: 'user_id' });
}

async function getCombat(userId) {
  const { data } = await supabase
    .from('combat_sessions')
    .select('state')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.state ?? null;
}

async function updateCombat(userId, updates) {
  const current = await getCombat(userId);
  if (!current) return null;
  const updated = { ...current, ...updates };
  await supabase
    .from('combat_sessions')
    .update({ state: updated })
    .eq('user_id', userId);
  return updated;
}

async function endCombat(userId) {
  await supabase
    .from('combat_sessions')
    .delete()
    .eq('user_id', userId);
}

async function isInCombat(userId) {
  const { data } = await supabase
    .from('combat_sessions')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle();
  return !!data;
}

module.exports = { startCombat, getCombat, updateCombat, endCombat, isInCombat };
