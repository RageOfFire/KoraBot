const { SKILLS } = require('./skills');

function isSkillLocked(state, skillId) {
  return !state?.unlockedSkills?.has?.(skillId);
}

function buildSkillContext({ caster, target, buffs, logs, combat }) {
  return { caster, target, buffs, logs, combat };
}

async function applyCombatSkill({ skillId, caster, target, state, logs, combat }) {
  const skill = SKILLS[skillId];
  if (!skill) return { applied: false, reason: 'skill-not-found' };

  const equipped = state?.equippedSkillId ?? state?.equipped_skill_id ?? state?.equippedSkillId;
  if (equipped !== skillId) return { applied: false, reason: 'not-equipped' };

  const ctx = buildSkillContext({ caster, target, buffs: state.buffs ?? buffs ?? {}, logs, combat });

  skill.use({ ...ctx, caster, target });
  return { applied: true };
}

module.exports = { applyCombatSkill };
