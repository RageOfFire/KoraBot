const SKILLS = {
  overcharge: {
    id: 'overcharge',
    name: 'Overcharge',
    description: 'Gây thêm sát thương lên kẻ địch (+30% damage).',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs, combat }) => {
      const dmg = combat.calcDamage(caster.attack, target.defense);
      const extra = Math.floor(dmg * 0.3);
      const total = dmg + extra;
      target.hp -= total;
      logs.push(`⚡ **${caster.username}** dùng **Overcharge** gây **${total}** sát thương!`);
      return { changed: true };
    },
  },

  vampire_strike: {
    id: 'vampire_strike',
    name: 'Vampire Strike',
    description: 'Gây sát thương và hồi **50%** lượng sát thương đã gây.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs, combat }) => {
      const dmg = combat.calcDamage(caster.attack, target.defense);
      target.hp -= dmg;
      const healed = Math.max(1, Math.floor(dmg * 0.5));
      caster.hp = Math.min(caster.max_hp, caster.hp + healed);
      logs.push(`🩸 **${caster.username}** dùng **Vampire Strike** gây **${dmg}** và hồi **${healed}** HP!`);
      return { changed: true };
    },
  },

  guard_focus: {
    id: 'guard_focus',
    name: 'Guard Focus',
    description: 'Tăng DEF thêm cho bản thân trong vài lượt.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs }) => {
      buffs.def_buff = { addDefense: 6, turnsLeft: 2 };
      logs.push(`🛡️ **${caster.username}** dùng **Guard Focus** (DEF +6 trong 2 lượt)!`);
      return { changed: true };
    },
  },

  enemy_burn: {
    id: 'enemy_burn',
    name: 'Enemy Burn',
    description: 'Nhiễm độc kẻ địch: mỗi lượt trừ máu trong 3 lượt.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs }) => {
      buffs.poison_enemy = { damagePerTurn: 10, turnsLeft: 3 };
      logs.push(`🔥 **${caster.username}** dùng **Enemy Burn**! Kẻ địch bị nhiễm độc 3 lượt.`);
      return { changed: true };
    },
  },

  enemy_stun: {
    id: 'enemy_stun',
    name: 'Enemy Stun',
    description: 'Cấm hành động kẻ địch 1 lượt.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs }) => {
      buffs.stun_enemy = { turnsLeft: 1 };
      logs.push(`⛔ **${caster.username}** dùng **Enemy Stun**! Kẻ địch bị cấm 1 lượt.`);
      return { changed: true };
    },
  },

  frostbolt: {
    id: 'frostbolt',
    name: 'Frostbolt',
    description: 'Đòn băng sát thương cố định, ít phụ thuộc phòng thủ.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs, combat }) => {
      const dmg = Math.floor(25 + (caster.level ?? 1) * 3);
      target.hp -= dmg;
      logs.push(`❄️ **${caster.username}** dùng **Frostbolt** gây **${dmg}** sát thương!`);
      return { changed: true };
    },
  },

  heal_pulse: {
    id: 'heal_pulse',
    name: 'Heal Pulse',
    description: 'Hồi máu cho bản thân 25% máu tối đa.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs }) => {
      const healed = Math.max(1, Math.floor(caster.max_hp * 0.25));
      caster.hp = Math.min(caster.max_hp, caster.hp + healed);
      logs.push(`✨ **${caster.username}** dùng **Heal Pulse** hồi **${healed}** HP!`);
      return { changed: true };
    },
  },

  attack_boost: {
    id: 'attack_boost',
    name: 'Attack Boost',
    description: 'Tăng sát thương: multiplier 1.4 trong 3 lượt.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs }) => {
      buffs.attack_buff = { multiplier: 1.4, turnsLeft: 3 };
      logs.push(`⚔️ **${caster.username}** dùng **Attack Boost**! (×1.4 trong 3 lượt)`);
      return { changed: true };
    },
  },

  defense_boost: {
    id: 'defense_boost',
    name: 'Defense Boost',
    description: 'Tăng DEF +5 trong 3 lượt.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs }) => {
      buffs.def_buff = { addDefense: 5, turnsLeft: 3 };
      logs.push(`🛡️ **${caster.username}** dùng **Defense Boost**! (DEF +5 trong 3 lượt)`);
      return { changed: true };
    },
  },

  final_breach: {
    id: 'final_breach',
    name: 'Final Breach',
    description: 'Đòn mạnh (+40% damage) và có 40% chớp cơ hội cấm 1 lượt.',
    usable_in_combat: true,
    use: ({ caster, target, buffs, logs, combat }) => {
      const dmg = combat.calcDamage(caster.attack, target.defense);
      const extra = Math.floor(dmg * 0.4);
      const total = dmg + extra;
      target.hp -= total;
      const rolled = Math.random() < 0.4;
      logs.push(`💥 **${caster.username}** dùng **Final Breach** gây **${total}** sát thương!`);
      if (rolled) {
        buffs.stun_enemy = { turnsLeft: 1 };
        logs.push(`⛔ Cơ hội phát tác: kẻ địch bị cấm 1 lượt!`);
      }
      return { changed: true };
    },
  },
};

function getSkill(skillId) {
  return SKILLS[skillId] ?? null;
}

function getAllSkills() {
  return Object.values(SKILLS);
}

module.exports = { SKILLS, getSkill, getAllSkills };
