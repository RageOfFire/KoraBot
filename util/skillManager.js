const { db, getPlayer, updatePlayer } = require('./db');
const { SKILLS } = require('./skills');

async function getUnlockedSkills(userId) {
  const { data } = await db
    .from('skill_unlocks')
    .select('skill_id')
    .eq('user_id', userId);
  return new Set((data ?? []).map((r) => r.skill_id));
}

async function unlockSkill(userId, skillId) {
  if (!SKILLS[skillId]) return { ok: false, error: 'Skill không tồn tại' };

  const unlocked = await getUnlockedSkills(userId);
  if (unlocked.has(skillId)) return { ok: true, already: true };

  await db.from('skill_unlocks').insert({ user_id: userId, skill_id: skillId, unlocked_at: new Date().toISOString() });

  const player = await getPlayer(userId);
  if (player && !player.equipped_skill_id) {
    await updatePlayer(userId, { equipped_skill_id: skillId });
  }

  return { ok: true, already: false };
}

function getSkillUnlockableIds(unlockedSet) {
  const ids = Object.keys(SKILLS);
  return ids.filter((id) => !unlockedSet.has(id));
}

module.exports = { getUnlockedSkills, unlockSkill, getSkillUnlockableIds };
