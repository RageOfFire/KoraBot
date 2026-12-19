const { db } = require('./db');

async function getPlayerSkillsState(userId) {
  const { data: row } = await db
    .from('players')
    .select('equipped_skill_id')
    .eq('user_id', userId)
    .maybeSingle();
  return { equippedSkillId: row?.equipped_skill_id ?? null };
}

async function setEquippedSkill(userId, skillId) {
  await db.from('players').update({ equipped_skill_id: skillId ?? null }).eq('user_id', userId);
}

async function unlockSkillsFromChest(userId, { chestType = 'skill_chest', openCount = 1, skillRolls = null } = {}) {
  const { unlockSkill } = require('./skillManager');

  const unlocked = [];
  const unlockRes = [];
  for (let i = 0; i < openCount; i++) {
    const res = await unlockSkillFromChestOnce(userId, { chestType, skillRolls });
    unlockRes.push(res);
    if (res.ok) unlocked.push(res.skill_id);
  }
  return { unlocked, results: unlockRes };
}

async function unlockSkillFromChestOnce(userId, { chestType, skillRolls }) {
  const SKILL_UNLOCK = require('./skills');
  const { getUnlockedSkills, getSkillUnlockableIds } = require('./skillManager');

  const unlockedSet = await getUnlockedSkills(userId);
  const unlockable = getSkillUnlockableIds(unlockedSet);
  if (!unlockable.length) return { ok: false, error: 'all-unlocked' };

  const baseChance = chestType === 'skill_chest' ? 0.15 : 0.08;
  const canDrop = Math.random() < baseChance;
  if (!canDrop) return { ok: true, skill_id: null };

  const skillId = (skillRolls?.[0] ?? unlockable[Math.floor(Math.random() * unlockable.length)]);
  await require('./skillManager').unlockSkill(userId, skillId);
  return { ok: true, skill_id: skillId };
}

module.exports = { getPlayerSkillsState, setEquippedSkill, unlockSkillsFromChest };
