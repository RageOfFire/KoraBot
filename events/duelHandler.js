const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { safeDefer } = require('../util/safeDefer');
const { db, updatePlayer, addExp, getInventory, removeItem } = require('../util/db');
const { ITEMS } = require('../util/items');

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('duel_')) return;

    const parts = interaction.customId.split('_');
    let action = parts[1];
    let chalId = parts[2];
    let tarId = parts[3];
    let itemIdNormalized = parts[4];

    if (action === 'use' && parts[2] === 'item') {
      action = 'use_item';
      chalId = parts[3];
      tarId = parts[4];
      itemIdNormalized = parts[5];
    }

    const { data: session } = await db
      .from('duel_sessions')
      .select('*')
      .eq('challenger_id', chalId)
      .eq('target_id', tarId)
      .maybeSingle();

    if (!session) {
      return interaction.reply({ content: '❌ Không tìm thấy trận đấu này!', ephemeral: true });
    }

    if (action === 'accept' || action === 'decline') {
      if (interaction.user.id !== tarId) {
        return interaction.reply({ content: '❌ Chỉ người được thách đấu mới có thể phản hồi!', ephemeral: true });
      }
      if (session.status !== 'pending') {
        return interaction.reply({ content: '❌ Lời thách đấu đã xử lý rồi!', ephemeral: true });
      }

      const ok = await safeDefer(interaction, { update: true });
      if (!ok) return;

      if (action === 'decline') {
        await db.from('duel_sessions').delete().eq('id', session.id);
        const embed = new EmbedBuilder()
          .setTitle('❌ Từ Chối Thách Đấu')
          .setColor(0x95a5a6)
          .setDescription(`**${session.state?.target?.username ?? 'người chơi'}** đã từ chối lời thách đấu.`);

        return interaction.editReply({ embeds: [embed], components: [] });
      }

      await db
        .from('duel_sessions')
        .update({ status: 'active' })
        .eq('id', session.id);

      const state = session.state ?? {};
      if (!state.buffs) state.buffs = { challenger: {}, target: {} };
      if (!Array.isArray(state.log)) state.log = [];

      const embed = buildDuelEmbed({ ...state, turnNumber: state.turnNumber ?? 1 }, '⚔️ Trận đấu bắt đầu! Lượt của **' + (state.challenger?.username ?? 'người chơi') + '**');
      const row = buildDuelButtons(chalId, tarId, false);
      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    if (session.status !== 'active') {
      return interaction.reply({ content: '❌ Trận đấu đã kết thúc!', ephemeral: true });
    }

    if (!['atk', 'def', 'run', 'item', 'back', 'use_item'].includes(action)) return;

    const state = session.state ?? {};
    if (!state.challenger || !state.target) {
      return interaction.reply({ content: '❌ Trận duel bị lỗi dữ liệu, thử `/duel` lại.', ephemeral: true });
    }

    if (!state.buffs) state.buffs = { challenger: {}, target: {} };
    if (!Array.isArray(state.log)) state.log = [];

    const currentTurn = state.turn;
    const actorKey = currentTurn;
    const opponentKey = currentTurn === 'challenger' ? 'target' : 'challenger';

    const actor = state[actorKey];
    const opponent = state[opponentKey];

    const actorId = actorKey === 'challenger' ? chalId : tarId;
    if (interaction.user.id !== actorId) {
      return interaction.reply({
        content: `⏳ Chưa đến lượt bạn! Đang đợi **${actor.username}** hành động.`,
        ephemeral: true,
      });
    }

    const ok = await safeDefer(interaction, { update: true });
    if (!ok) return;

    const logs = [];

    if (action === 'item') {
      const actorInventory = await getInventory(actorId);
      const embed = buildDuelEmbed(state, `${state.log.join('\n')}\n\n🎒 Chọn item muốn dùng:`);
      const components = buildDuelItemButtons({ actorInventory, chalId, tarId, allowBack: true });
      return interaction.editReply({ embeds: [embed], components });
    }

    if (action === 'back') {
      const embed = buildDuelEmbed(state, `${state.log.join('\n')}\n\nLượt của **${actor.username}**`);
      const row = buildDuelButtons(chalId, tarId, false);
      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    if (action === 'run') {
      const winner = actorKey === 'challenger' ? state.target : state.challenger;
      const loser = actorKey === 'challenger' ? state.challenger : state.target;
      logs.push(`🏳️ **${loser.username}** đã đầu hàng!`);
      return resolveDuelEnd(interaction, session, state, winner, loser, logs);
    }

    if (action === 'use_item') {
      if (!itemIdNormalized) return interaction.followUp({ content: '❌ Item không hợp lệ!', ephemeral: true });

      const itemId = String(itemIdNormalized).replace(/-/g, '_');
      const item = ITEMS[itemId];
      if (!item || !item.usable_in_combat) {
        return interaction.followUp({ content: '❌ Item không dùng được trong duel!', ephemeral: true });
      }

      const removed = await removeItem(actorId, itemId, 1);
      if (!removed) return interaction.followUp({ content: '❌ Bạn không có item này!', ephemeral: true });

      const sideBuffs = state.buffs[actorKey] ?? (state.buffs[actorKey] = {});
      const enemyBuffs = state.buffs[opponentKey] ?? (state.buffs[opponentKey] = {});

      const result = item.use(actor);
      if (Number.isFinite(result.newHp)) {
        actor.hp = Math.min(result.newHp, actor.max_hp);
      }
      logs.push(result.message);

      if (result.buffKey) {
        const buffTarget = result.buffKey.endsWith('_enemy') ? enemyBuffs : sideBuffs;
        buffTarget[result.buffKey] = result.buffValue;
      }

      const status = applyDuelTurnEffects(opponent, enemyBuffs, state, opponentKey, logs);
      if (!status.stunned) {
        const actorDefEffective = getDuelEffectiveDefense(state.buffs, actorKey, actor.defense);
        const counterDmg = calcDmg(opponent.attack, actorDefEffective);
        actor.hp = Math.max(0, actor.hp - counterDmg);
        logs.push(`👹 **${opponent.username}** phản công gây **${counterDmg}** sát thương!`);
      }

      state[actorKey] = actor;
      state[opponentKey] = opponent;

      if (actor.hp <= 0) {
        const winner = opponent;
        const loser = actor;
        return resolveDuelEnd(interaction, session, state, winner, loser, logs);
      }

      state.turn = opponentKey;
      state.turnNumber = (state.turnNumber || 1) + 1;
      state.log = [...(state.log || []), ...logs].slice(-6);

      await db.from('duel_sessions').update({ state }).eq('id', session.id);

      const nextActor = state.turn === 'challenger' ? state.challenger : state.target;
      const embed = buildDuelEmbed(state, `${state.log.join('\n')}\n\nLượt của **${nextActor.username}**`);
      const row = buildDuelButtons(chalId, tarId, false);
      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    if (action === 'atk' || action === 'def') {
      const actorBuffs = state.buffs[actorKey] ?? (state.buffs[actorKey] = {});
      const combatStatus = applyDuelTurnEffects(actor, actorBuffs, state, actorKey, logs);

      if (actor.hp <= 0) {
        const winner = opponent;
        const loser = actor;
        return resolveDuelEnd(interaction, session, state, winner, loser, logs);
      }

      if (combatStatus.stunned) {
        state[actorKey] = actor;
        state[opponentKey] = opponent;
        state.turn = opponentKey;
        state.turnNumber = (state.turnNumber || 1) + 1;
        state.log = [...(state.log || []), ...logs].slice(-6);

        await db.from('duel_sessions').update({ state }).eq('id', session.id);

        const nextActor = state.turn === 'challenger' ? state.challenger : state.target;
        const embed = buildDuelEmbed(state, `${state.log.join('\n')}\n\nLượt của **${nextActor.username}**`);
        const row = buildDuelButtons(chalId, tarId, false);
        return interaction.editReply({ embeds: [embed], components: [row] });
      }

      if (action === 'atk') {
        let dmg = calcDmg(actor.attack, getDuelEffectiveDefense(state.buffs, opponentKey, opponent.defense));
        if (actorBuffs.attack_buff) {
          dmg = Math.floor(dmg * actorBuffs.attack_buff.multiplier);
          logs.push('⚗️ Attack Brew tăng sát thương!');
          actorBuffs.attack_buff.turnsLeft--;
          if (actorBuffs.attack_buff.turnsLeft <= 0) delete actorBuffs.attack_buff;
        }
        opponent.hp = Math.max(0, opponent.hp - dmg);
        logs.push(`⚔️ **${actor.username}** tấn công gây **${dmg}** sát thương cho **${opponent.username}**!`);

        if (opponent.hp <= 0) {
          const winner = actor;
          const loser = opponent;
          return resolveDuelEnd(interaction, session, state, winner, loser, logs);
        }
      } else {
        const incoming = calcDmg(opponent.attack, getDuelEffectiveDefense(state.buffs, actorKey, actor.defense));
        const blocked = Math.max(1, Math.floor(incoming * 0.5));
        actor.hp = Math.max(0, actor.hp - blocked);
        logs.push(`🛡️ **${actor.username}** phòng thủ — chỉ nhận **${blocked}** sát thương (giảm 50%)!`);

        if (actor.hp <= 0) {
          const winner = opponent;
          const loser = actor;
          return resolveDuelEnd(interaction, session, state, winner, loser, logs);
        }

        if (actorBuffs.attack_buff) {
          actorBuffs.attack_buff.turnsLeft--;
          if (actorBuffs.attack_buff.turnsLeft <= 0) {
            delete actorBuffs.attack_buff;
            logs.push('⚗️ Attack Brew đã hết hiệu lực.');
          }
        }
      }

      state[actorKey] = actor;
      state[opponentKey] = opponent;

      state.turn = opponentKey;
      state.turnNumber = (state.turnNumber || 1) + 1;
      state.log = [...(state.log || []), ...logs].slice(-6);

      await db.from('duel_sessions').update({ state }).eq('id', session.id);

      const nextActor = state.turn === 'challenger' ? state.challenger : state.target;
      const embed = buildDuelEmbed(state, `${state.log.join('\n')}\n\nLượt của **${nextActor.username}**`);
      const row = buildDuelButtons(chalId, tarId, false);
      return interaction.editReply({ embeds: [embed], components: [row] });
    }
  },
};

async function resolveDuelEnd(interaction, session, state, winner, loser, logs) {
  await db.from('duel_sessions').delete().eq('id', session.id);

  const expReward = 40 + (loser.level ?? 1) * 5;
  await Promise.all([
    updatePlayer(winner.id, { hp: Math.max(1, winner.hp) }),
    updatePlayer(loser.id, { hp: 1 }),
    addExp(winner.id, expReward),
  ]);

  const embed = new EmbedBuilder()
    .setTitle(`🏆 ${winner.username} Chiến Thắng!`)
    .setColor(0xf1c40f)
    .setDescription(`${logs.join('\n')}\n\n💀 **${loser.username}** đã ngã xuống!`)
    .addFields({
      name: '🎁 Phần thưởng',
      value: `✨ **+${expReward} EXP** cho **${winner.username}**`,
    })
    .setFooter({ text: 'Dùng /duel để thách đấu lại!' });

  return interaction.editReply({ embeds: [embed], components: [] });
}

function calcDmg(atk, def) {
  const base = Math.max(1, atk - def);
  const factor = 0.8 + Math.random() * 0.4;
  return Math.max(1, Math.floor(base * factor));
}

function getDuelEffectiveDefense(buffs, sideKey, baseDefense) {
  const d = buffs?.[sideKey]?.def_buff?.addDefense;
  return d ? baseDefense + d : baseDefense;
}

function applyDuelTurnEffects(actor, actorBuffs, state, actorKey, logs) {
  const status = { stunned: false };

  const poison = actorBuffs.poison_enemy;
  if (poison && Number.isFinite(poison.damagePerTurn) && poison.damagePerTurn > 0) {
    const poisonDmg = Math.max(1, Math.floor(poison.damagePerTurn));
    actor.hp = Math.max(0, actor.hp - poisonDmg);
    logs.push(`☠️ **${actor.username}** bị nhiễm độc, mất **${poisonDmg} HP**!`);
    poison.turnsLeft -= 1;
    if (poison.turnsLeft <= 0) {
      delete actorBuffs.poison_enemy;
      logs.push('☠️ Nhiễm độc đã hết hiệu lực.');
    }
  }

  const stun = actorBuffs.stun_enemy;
  if (stun && Number.isFinite(stun.turnsLeft) && stun.turnsLeft > 0) {
    status.stunned = true;
    stun.turnsLeft -= 1;
    if (stun.turnsLeft <= 0) {
      delete actorBuffs.stun_enemy;
      logs.push(`⛔ **${actor.username}** đã hết bị cấm hành động.`);
    } else {
      logs.push(`⛔ **${actor.username}** bị cấm hành động!`);
    }
  }

  actor.hp = Math.max(0, actor.hp);
  return status;
}

function hpBar(current, max) {
  const ratio = Math.max(0, current / Math.max(1, max));
  const filled = Math.round(ratio * 8);
  const icon = ratio > 0.5 ? '🟩' : ratio > 0.25 ? '🟨' : '🟥';
  return icon.repeat(filled) + '⬛'.repeat(8 - filled);
}

function buildDuelEmbed(state, logText) {
  const { challenger: c, target: t, turnNumber } = state;
  const cBuffs = state.buffs?.challenger ?? {};
  const tBuffs = state.buffs?.target ?? {};

  const buffLines = [];
  if (cBuffs.attack_buff) buffLines.push(`⚔️ ${c.username}: Attack Brew (${cBuffs.attack_buff.turnsLeft} lượt)`);
  if (cBuffs.def_buff) buffLines.push(`🛡️ ${c.username}: DEF +${cBuffs.def_buff.addDefense} (${cBuffs.def_buff.turnsLeft} lượt)`);
  if (cBuffs.poison_enemy) buffLines.push(`☠️ ${c.username}: Nhiễm độc (${cBuffs.poison_enemy.turnsLeft} lượt)`);
  if (cBuffs.stun_enemy) buffLines.push(`⛔ ${c.username}: Cấm hành động (${cBuffs.stun_enemy.turnsLeft} lượt)`);

  if (tBuffs.attack_buff) buffLines.push(`⚔️ ${t.username}: Attack Brew (${tBuffs.attack_buff.turnsLeft} lượt)`);
  if (tBuffs.def_buff) buffLines.push(`🛡️ ${t.username}: DEF +${tBuffs.def_buff.addDefense} (${tBuffs.def_buff.turnsLeft} lượt)`);
  if (tBuffs.poison_enemy) buffLines.push(`☠️ ${t.username}: Nhiễm độc (${tBuffs.poison_enemy.turnsLeft} lượt)`);
  if (tBuffs.stun_enemy) buffLines.push(`⛔ ${t.username}: Cấm hành động (${tBuffs.stun_enemy.turnsLeft} lượt)`);

  return new EmbedBuilder()
    .setTitle(`⚔️ Duel — Lượt ${turnNumber ?? 1}`)
    .setColor(0xe74c3c)
    .addFields(
      {
        name: `${c.username} (Lv.${c.level})`,
        value: `HP: **${c.hp}/${c.max_hp}**\n${hpBar(c.hp, c.max_hp)}`,
        inline: true,
      },
      { name: 'VS', value: '⚡', inline: true },
      {
        name: `${t.username} (Lv.${t.level})`,
        value: `HP: **${t.hp}/${t.max_hp}**\n${hpBar(t.hp, t.max_hp)}`,
        inline: true,
      },
      { name: '📜 Diễn biến', value: logText || '\u200b' },
      ...(buffLines.length > 0 ? [{ name: '✨ Buff', value: buffLines.join('\n') }] : []),
    );
}

function buildDuelButtons(chalId, tarId, disabled) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`duel_atk_${chalId}_${tarId}`)
      .setLabel('⚔️ Tấn công')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`duel_def_${chalId}_${tarId}`)
      .setLabel('🛡️ Phòng thủ')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`duel_item_${chalId}_${tarId}`)
      .setLabel('🎒 Item')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`duel_run_${chalId}_${tarId}`)
      .setLabel('🏳️ Đầu hàng')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

function buildDuelItemButtons({ actorInventory, chalId, tarId, allowBack }) {
  const combatItems = (actorInventory ?? []).filter((slot) => ITEMS[slot.item_id]?.usable_in_combat && slot.quantity > 0);

  if (combatItems.length === 0) {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('duel_item_none')
          .setLabel('Không có item')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        ...(allowBack
          ? [
            new ButtonBuilder()
              .setCustomId(`duel_back_${chalId}_${tarId}`)
              .setLabel('↩️ Quay lại')
              .setStyle(ButtonStyle.Secondary),
          ]
          : []),
      ),
    ];
  }

  const perRow = 5;
  const rows = [];
  let i = 0;
  while (i < combatItems.length) {
    const row = new ActionRowBuilder();
    const slice = combatItems.slice(i, i + perRow);
    for (const slot of slice) {
      const item = ITEMS[slot.item_id];
      const normalizedItemId = slot.item_id.replace(/_/g, '-');
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`duel_use_item_${chalId}_${tarId}_${normalizedItemId}`)
          .setLabel(`${item.name} (${slot.quantity})`)
          .setStyle(ButtonStyle.Success),
      );
    }
    rows.push(row);
    i += perRow;
  }

  if (allowBack) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`duel_back_${chalId}_${tarId}`)
          .setLabel('↩️ Quay lại')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  }

  return rows;
}
