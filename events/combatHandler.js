const { getCombat, updateCombat, endCombat } = require('../util/combatManager');
const { updatePlayer, addExp, addItem, removeItem } = require('../util/db');
const { db } = require('../util/db');
const { ITEMS } = require('../util/items');
const { safeDefer } = require('../util/safeDefer');
const { buildCombatEmbed, buildCombatButtons, buildItemButtons, buildResultEmbed } = require('../util/combatEmbed');
const { addGuildExp } = require('../util/guildManager');
const { applyCombatSkill } = require('../util/combatSkillFacade');

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;

    const { customId, user } = interaction;
    const userId = user.id;

    const combatButtons = ['combat_attack', 'combat_defend', 'combat_run', 'combat_item', 'combat_back'];
    const isItemUse = customId.startsWith('use_item_');
    if (!combatButtons.includes(customId) && !isItemUse) return;

    // getCombat giờ là async
    const state = await getCombat(userId);
    if (!state) {
      return interaction.reply({
        content: '⚠️ Không tìm thấy trận chiến nào. Hãy dùng `/fight` để bắt đầu!',
        ephemeral: true,
      });
    }

    if (state.userId !== userId) {
      return interaction.reply({ content: '❌ Đây không phải trận chiến của bạn!', ephemeral: true });
    }

    const ok = await safeDefer(interaction, { update: true }); if (!ok) return;

    if (customId === 'combat_item') return handleItemMenu(interaction, state);
    if (customId === 'combat_back') return handleBack(interaction, state);
    if (isItemUse) return handleUseItem(interaction, state, customId.replace('use_item_', ''));
    if (customId === 'combat_attack') return handleAttack(interaction, state);
    if (customId === 'combat_defend')  return handleDefend(interaction, state);
    if (customId === 'combat_run')     return handleRun(interaction, state);
  },
};

// ── ATTACK ────────────────────────────────────────────────────────────────────
async function handleAttack(interaction, state) {
  const skillName = state?.equipped_skill_id ? `✨ Skill: ${state.equipped_skill_id}` : '';

  let { player, enemy, buffs } = state;
  const logs = [];

  const effectiveDefense = buffs.def_buff?.addDefense ? player.defense + buffs.def_buff.addDefense : player.defense;

  let playerDmg = calcDamage(player.attack, enemy.defense);
  if (buffs.attack_buff) {
    playerDmg = Math.floor(playerDmg * buffs.attack_buff.multiplier);
    logs.push('⚗️ Attack Brew tăng sát thương!');
    buffs.attack_buff.turnsLeft--;
    if (buffs.attack_buff.turnsLeft <= 0) {
      delete buffs.attack_buff;
      logs.push('⚗️ Attack Brew đã hết hiệu lực.');
    }
  }

  enemy.hp -= playerDmg;
  logs.push(`⚔️ Bạn tấn công **${enemy.name}** gây **${playerDmg}** sát thương!`);

  if (enemy.hp <= 0) {
    enemy.hp = 0;
    return resolveCombatWin(interaction, { ...state, player, enemy, buffs }, logs);
  }

  const status = applyEnemyTurnEffects(enemy, buffs, logs);
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    return resolveCombatWin(interaction, { ...state, player, enemy, buffs }, logs);
  }
  if (status.stunned) {
    const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
    await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
    return;
  }

  const enemyDmg = calcDamage(enemy.attack, effectiveDefense);
  player.hp -= enemyDmg;
  logs.push(`👹 **${enemy.name}** phản công gây **${enemyDmg}** sát thương!`);

  if (player.hp <= 0) {
    player.hp = 0;
    return resolveCombatLose(interaction, { ...state, player, enemy, buffs }, logs);
  }

  const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
  await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
}

// ── DEFEND ────────────────────────────────────────────────────────────────────
async function handleDefend(interaction, state) {
  let { player, enemy, buffs } = state;
  const logs = [];

  if (buffs.def_counter_cd?.turnsLeft) {
    buffs.def_counter_cd.turnsLeft -= 1;
    if (buffs.def_counter_cd.turnsLeft <= 0) delete buffs.def_counter_cd;
  }

  const status = applyEnemyTurnEffects(enemy, buffs, logs);
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    return resolveCombatWin(interaction, { ...state, player, enemy, buffs }, logs);
  }
  if (status.stunned) {
    const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
    await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
    return;
  }

  const defendingDefense = buffs.def_buff?.addDefense ? player.defense + buffs.def_buff.addDefense : player.defense;
  const reducedDmg = Math.max(1, Math.floor(calcDamage(enemy.attack, defendingDefense) * 0.5));

  logs.push('🛡️ Bạn vào thế phòng thủ!');

  const canCounter = !buffs.def_counter_cd;
  const counterChance = 0.15;
  const counterRoll = Math.random() < counterChance;

  if (canCounter && counterRoll) {
    const counterDmg = Math.max(1, Math.floor(calcDamage(player.attack, enemy.defense) * 0.5));
    enemy.hp -= counterDmg;
    logs.push(`🛡️ **Phản đòn thành công!** Né **100%** sát thương.`);
    logs.push(`⚔️ Bạn phản công gây **${counterDmg}** sát thương (50% sát thương bản thân)!`);

    buffs.def_counter_cd = { turnsLeft: 3 };

    enemy.hp = Math.max(0, enemy.hp);
    if (enemy.hp <= 0) {
      enemy.hp = 0;
      return resolveCombatWin(interaction, { ...state, player, enemy, buffs }, logs);
    }

    const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
    await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
    return;
  }

  player.hp -= reducedDmg;
  logs.push(`👹 **${enemy.name}** tấn công nhưng chỉ gây **${reducedDmg}** sát thương (giảm 50%)!`);

  if (player.hp <= 0) {
    player.hp = 0;
    return resolveCombatLose(interaction, { ...state, player, enemy, buffs }, logs);
  }

  if (buffs.attack_buff) {
    buffs.attack_buff.turnsLeft--;
    if (buffs.attack_buff.turnsLeft <= 0) {
      delete buffs.attack_buff;
      logs.push('⚗️ Attack Brew đã hết hiệu lực.');
    }
  }

  const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
  await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
}

// ── RUN ───────────────────────────────────────────────────────────────────────
async function handleRun(interaction, state) {
  let { player, enemy, buffs } = state;
  const logs = [];

  const escapeChance = buffs.smoke_active ? 0.95 : 0.45;
  const escaped = Math.random() < escapeChance;

  if (buffs.smoke_active) {
    delete buffs.smoke_active;
    logs.push('💨 Smoke Bomb bùng lên!');
  }

  if (escaped) {
    await endCombat(state.userId);
    return interaction.editReply({
      embeds: [buildResultEmbed('run', {
        description: `💨 Bạn tung khói và **thoát khỏi ${enemy.name}** thành công!\n_Không có phần thưởng khi bỏ chạy._`,
      })],
      components: [],
    });
  }

  const effectiveDefense = buffs.def_buff?.addDefense ? player.defense + buffs.def_buff.addDefense : player.defense;

  const status = applyEnemyTurnEffects(enemy, buffs, logs);
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    return resolveCombatWin(interaction, { ...state, player, enemy, buffs }, logs);
  }
  if (status.stunned) {
    const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
    await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
    return;
  }

  const enemyDmg = calcDamage(enemy.attack, effectiveDefense);
  player.hp -= enemyDmg;
  logs.push('👟 Bạn cố chạy nhưng **thất bại!**');
  logs.push(`👹 **${enemy.name}** tấn công khi bạn quay lưng gây **${enemyDmg}** sát thương!`);

  if (player.hp <= 0) {
    player.hp = 0;
    return resolveCombatLose(interaction, { ...state, player, enemy, buffs }, logs);
  }

  const newState = await updateCombat(state.userId, { player, enemy, buffs, turn: state.turn + 1 });
  await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
}

// ── ITEM MENU ─────────────────────────────────────────────────────────────────
async function handleItemMenu(interaction, state) {
    await interaction.editReply({
    embeds: [buildCombatEmbed(state, '🎒 **Chọn item muốn dùng:**')],
    components: buildItemButtons(state.inventory),
  });
}

async function handleBack(interaction, state) {
  await interaction.editReply({
    embeds: [buildCombatEmbed(state, '↩️ Bạn quyết định chưa dùng item.')],
    components: [buildCombatButtons()],
  });
}

async function handleUseItem(interaction, state, itemId) {
  const item = ITEMS[itemId];
  if (!item) return interaction.followUp({ content: '❌ Item không tồn tại!', ephemeral: true });

  let { player, buffs, inventory } = state;
  const slot = inventory.find((s) => s.item_id === itemId && s.quantity > 0);
  if (!slot) return interaction.followUp({ content: '❌ Bạn không có item này!', ephemeral: true });

  const removed = await removeItem(state.userId, itemId, 1);
  if (!removed) return interaction.followUp({ content: '❌ Lỗi khi dùng item!', ephemeral: true });

  slot.quantity -= 1;

  const result = item.use(player);
  player.hp = Math.min(result.newHp, player.max_hp);
  const logs = [result.message];

  if (result.buffKey) buffs[result.buffKey] = result.buffValue;

  const enemy = state.enemy;
  const effectiveDefense = buffs.def_buff?.addDefense ? player.defense + buffs.def_buff.addDefense : player.defense;

  const status = enemy.hp > 0 ? applyEnemyTurnEffects(enemy, buffs, logs) : { stunned: false };
  if (enemy.hp <= 0) {
    enemy.hp = 0;
    return resolveCombatWin(interaction, { ...state, player, enemy, buffs }, logs);
  }
  if (!status.stunned) {
    const enemyDmg = calcDamage(enemy.attack, effectiveDefense);
    player.hp -= enemyDmg;
    logs.push(`👹 **${enemy.name}** tấn công gây **${enemyDmg}** sát thương!`);
  }

  if (player.hp <= 0) {
    player.hp = 0;
    return resolveCombatLose(interaction, { ...state, player, buffs, inventory }, logs);
  }

  const newState = await updateCombat(state.userId, { player, buffs, inventory, turn: state.turn + 1 });
  await interaction.editReply({ embeds: [buildCombatEmbed(newState, logs.join('\n'))], components: [buildCombatButtons()] });
}

// ── RESOLVE WIN ───────────────────────────────────────────────────────────────
async function resolveCombatWin(interaction, state, logs = []) {
  const { player, enemy, expReward, goldReward, itemDrops, userId } = state;
  await endCombat(userId);

  // Lấy player fresh để tránh stale data
  const { getPlayer } = require('../util/db');
  const freshPlayer = await getPlayer(userId);

  await updatePlayer(userId, {
    hp:               player.hp,
    gold:             (freshPlayer?.gold ?? player.gold) + goldReward,
    stat_kills:       (freshPlayer?.stat_kills ?? 0) + 1,
    stat_gold_earned: (freshPlayer?.stat_gold_earned ?? 0) + goldReward,
  });

  const { levelUpMessages } = await addExp(userId, expReward);

  // Guild EXP khi thắng — feature #7
  if (freshPlayer?.guild_id) {
    await addGuildExp(freshPlayer.guild_id, Math.floor(expReward / 10));
  }

  const droppedItems = [];
  for (const drop of itemDrops) {
    if (Math.random() < drop.chance) {
      await addItem(userId, drop.item_id, 1);
      droppedItems.push(ITEMS[drop.item_id]?.name || drop.item_id);
    }
  }

  let rewardText = `💰 **+${goldReward} Gold**\n✨ **+${expReward} EXP**`;
  if (droppedItems.length > 0) rewardText += `\n🎁 **Drop:** ${droppedItems.join(', ')}`;

  await interaction.editReply({
    embeds: [buildResultEmbed('win', {
      description: `${logs.join('\n')}\n\n💥 **${enemy.name}** đã bị đánh bại!`,
      rewards:     rewardText,
      levelUp:     levelUpMessages.length > 0 ? levelUpMessages.join('\n') : null,
    })],
    components: [],
  });
}

// ── RESOLVE LOSE ──────────────────────────────────────────────────────────────
async function resolveCombatLose(interaction, state, logs = []) {
  const { enemy, userId } = state;
  await endCombat(userId);

  await updatePlayer(userId, {
    hp:           0,
    stat_deaths:  (state.player?.stat_deaths ?? 0) + 1,
  });

  await interaction.editReply({
    embeds: [buildResultEmbed('lose', {
      description: `${logs.join('\n')}\n\n💀 Bạn đã bị **${enemy.name}** đánh bại!\n_Dùng \`/heal\` để hồi phục!_`,
    })],
    components: [],
  });
}

function applyEnemyTurnEffects(enemy, buffs, logs) {
  const status = { stunned: false };

  const poison = buffs.poison_enemy;
  if (poison && Number.isFinite(poison.damagePerTurn) && poison.damagePerTurn > 0) {
    const poisonDmg = Math.max(1, Math.floor(poison.damagePerTurn));
    enemy.hp -= poisonDmg;
    logs.push(`☠️ **${enemy.name}** bị nhiễm độc, mất **${poisonDmg} HP**!`);

    poison.turnsLeft -= 1;
    if (poison.turnsLeft <= 0) {
      delete buffs.poison_enemy;
      logs.push(`☠️ Nhiễm độc đã hết hiệu lực.`);
    }
  }

  const stun = buffs.stun_enemy;
  if (stun && Number.isFinite(stun.turnsLeft) && stun.turnsLeft > 0) {
    status.stunned = true;
    stun.turnsLeft -= 1;
    if (stun.turnsLeft <= 0) {
      delete buffs.stun_enemy;
      logs.push(`⛔ **${enemy.name}** đã hết bị cấm hành động.`);
    } else {
      logs.push(`⛔ **${enemy.name}** bị cấm hành động!`);
    }
  }

  enemy.hp = Math.max(0, enemy.hp);
  return status;
}

function calcDamage(attack, defense) {
  const base   = Math.max(1, attack - defense);
  const factor = 0.8 + Math.random() * 0.4;
  return Math.max(1, Math.floor(base * factor));
}
