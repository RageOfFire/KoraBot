const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

/**
 * Tạo HP bar dạng [████████░░] 10 ô
 */
function hpBar(current, max, size = 10) {
  const ratio = Math.max(0, current / max);
  const filled = Math.round(ratio * size);
  const empty = size - filled;
  const color = ratio > 0.5 ? '🟩' : ratio > 0.25 ? '🟨' : '🟥';
  return color.repeat(filled) + '⬛'.repeat(empty);
}

/**
 * Build embed cho màn hình combat chính
 */
function buildCombatEmbed(state, logMessage = '') {
  const { player, enemy, turn, buffs } = state;

  const playerHpBar = hpBar(player.hp, player.max_hp);
  const enemyHpBar  = hpBar(enemy.hp, enemy.maxHp);

  // Active buffs display
  const buffLines = [];
  if (buffs.attack_buff) buffLines.push(`⚗️ Attack Buff (${buffs.attack_buff.turnsLeft} lượt còn lại)`);
  if (buffs.def_buff) buffLines.push(`🛡️ Defense Buff (+${buffs.def_buff.addDefense}, ${buffs.def_buff.turnsLeft} lượt còn lại)`);
  if (buffs.def_counter_cd) buffLines.push(`🛡️ Phản đòn hồi chiêu: ${buffs.def_counter_cd.turnsLeft} lượt`);
  if (buffs.smoke_active) buffLines.push(`💨 Smoke Bomb sẵn sàng!`);

  const embed = new EmbedBuilder()
    .setTitle(`⚔️ Khám Phá — Lượt ${turn}`)
    .setColor(0xe74c3c)
    .addFields(
      {
        name: `${enemy.emoji || '👾'} ${enemy.name}`,
        value: `HP: **${enemy.hp}/${enemy.maxHp}**\n${enemyHpBar}`,
        inline: true,
      },
      { name: '\u200b', value: '\u200b', inline: true },
      {
        name: `🧑 Bạn (Lv.${player.level})`,
        value: `HP: **${player.hp}/${player.max_hp}**\n${playerHpBar}`,
        inline: true,
      }
    );

  if (buffLines.length > 0) {
    embed.addFields({ name: '✨ Buff đang hoạt động', value: buffLines.join('\n') });
  }

  if (logMessage) {
    embed.addFields({ name: '📜 Diễn biến', value: logMessage });
  }

  embed.setFooter({ text: 'Chọn hành động của bạn bên dưới!' });

  return embed;
}

/**
 * Build action row buttons
 * disableAll: true khi combat kết thúc
 */
function buildCombatButtons(disableAll = false, disableDefend = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('combat_attack')
      .setLabel('⚔️ Tấn công')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disableAll),

    new ButtonBuilder()
      .setCustomId('combat_defend')
      .setLabel('🛡️ Phòng thủ')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disableAll || disableDefend),

    new ButtonBuilder()
      .setCustomId('combat_run')
      .setLabel('👟 Chạy trốn')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disableAll),

    new ButtonBuilder()
      .setCustomId('combat_item')
      .setLabel('🎒 Dùng Item')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disableAll),
  );
}

/**
 * Build item selection row (hiện sau khi bấm Dùng Item)
 * inventory: array từ DB
 */
function buildItemButtons(inventory) {
  const { ITEMS } = require('./items');
  const combatItems = inventory.filter(
    (slot) => ITEMS[slot.item_id]?.usable_in_combat && slot.quantity > 0
  );

  if (combatItems.length === 0) {
    return [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('item_none')
          .setLabel('Không có item')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId('combat_back')
          .setLabel('↩️ Quay lại')
          .setStyle(ButtonStyle.Secondary)
      ),
    ];
  }

  const rows = [];
  let i = 0;
  while (i < combatItems.length) {
    const row = new ActionRowBuilder();
    const slice = combatItems.slice(i, i + 5);

    slice.forEach((slot) => {
      const item = ITEMS[slot.item_id];
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`use_item_${slot.item_id}`)
          .setLabel(`${item.name} (${slot.quantity})`)
          .setStyle(ButtonStyle.Success)
      );
    });

    rows.push(row);
    i += 5;
  }

  if (combatItems.length % 5 !== 0) {
    rows[rows.length - 1].addComponents(
      new ButtonBuilder()
        .setCustomId('combat_back')
        .setLabel('↩️ Quay lại')
        .setStyle(ButtonStyle.Secondary)
    );
  } else {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('combat_back')
          .setLabel('↩️ Quay lại')
          .setStyle(ButtonStyle.Secondary)
      )
    );
  }

  return rows;
}

/**
 * Build embed kết thúc combat (thắng/thua/chạy)
 */
function buildResultEmbed(outcome, details) {
  const colors = { win: 0x2ecc71, lose: 0x95a5a6, run: 0xf39c12, treasure: 0xf1c40f };
  const titles = {
    win: '🏆 Chiến Thắng!',
    lose: '💀 Bạn đã ngã xuống...',
    run: '💨 Thoát thành công!',
    treasure: '💰 Kho Báu!',
  };

  const embed = new EmbedBuilder()
    .setTitle(titles[outcome])
    .setColor(colors[outcome])
    .setDescription(details.description);

  if (details.rewards) {
    embed.addFields({ name: '🎁 Phần thưởng', value: details.rewards });
  }

  if (details.levelUp) {
    embed.addFields({ name: '🎉 Level Up!', value: details.levelUp });
  }

  return embed;
}

module.exports = { buildCombatEmbed, buildCombatButtons, buildItemButtons, buildResultEmbed, hpBar };
