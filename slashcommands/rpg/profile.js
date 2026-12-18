const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ComponentType,
} = require('discord.js');
const { getPlayer, createPlayer, getInventory } = require('../../util/db');
const { ITEMS }                                  = require('../../util/items');
const { EQUIPMENT, TYPE_LABEL, TIER_LABEL }      = require('../../util/equipment');
const { getEquipInventory, equipItem, unequipItem } = require('../../util/equipManager');
const { hpBar }                                  = require('../../util/combatEmbed');
const { safeDefer }                              = require('../../util/safeDefer');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('profile')
    .setDescription('📊 Xem thông tin nhân vật của bạn'),

  async execute(interaction) {
    await interaction.deferReply();

    const userId   = interaction.user.id;
    const username = interaction.user.username;

    let player = await getPlayer(userId);
    if (!player) {
      player = await createPlayer(userId, username);
      if (!player) return interaction.editReply({ content: '❌ Lỗi kết nối database!' });
    }

    let cachedPlayer = player;

    const { embed, components } = await buildProfile(player, interaction.user);
    const msg = await interaction.editReply({ embeds: [embed], components });

    // Collector cho equip buttons
    const collector = msg.createMessageComponentCollector({ time: 120_000 });

    collector.on('collect', async (i) => {
      if (i.user.id !== userId) {
        return i.reply({ content: '❌ Đây không phải profile của bạn!', ephemeral: true });
      }

      // ── Mở menu equip theo slot ──────────────────────────────────────────
      if (i.customId.startsWith('profile_equip_')) {
        const ok = await safeDefer(i, { update: true });
        if (!ok) return;

        const type     = i.customId.replace('profile_equip_', '');
        const owned    = await getEquipInventory(userId);
        const typeItems = owned
          .map((e) => EQUIPMENT[e.item_id])
          .filter((e) => e && e.type === type);

        if (typeItems.length === 0) {
          return i.editReply({ content: `❌ Bạn chưa có **${TYPE_LABEL[type]}** nào! Mua ở \`/shop\`.` });
        }

        const currentSlot = cachedPlayer[`equip_${type}`];
        const options = typeItems.slice(0, 25).map((item) => ({
          label:       `${TIER_LABEL[item.tier]} ${item.name}`,
          value:       item.id,
          description: Object.entries(item.stat_bonus)
            .map(([k, v]) => `+${v} ${k === 'attack' ? 'ATK' : k === 'defense' ? 'DEF' : 'HP Max'}`)
            .join(', '),
          default:     item.id === currentSlot,
        }));

        // Thêm option tháo đồ nếu đang mặc
        if (currentSlot) {
          options.unshift({
            label:       '❌ Tháo ra',
            value:       '__unequip__',
            description: `Tháo ${EQUIPMENT[currentSlot]?.name ?? 'trang bị hiện tại'}`,
          });
        }

        const row = new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(`profile_do_equip_${type}`)
            .setPlaceholder(`Chọn ${TYPE_LABEL[type]} để mặc...`)
            .addOptions(options)
        );

        return i.message.edit({ content: `⚔️ **Chọn ${TYPE_LABEL[type]} muốn mặc:**`, components: [row] });
      }

      // ── Xử lý equip / unequip ────────────────────────────────────────────
      if (i.customId.startsWith('profile_do_equip_')) {
        const ok = await safeDefer(i, { update: true });
        if (!ok) return;

        const type   = i.customId.replace('profile_do_equip_', '');
        const itemId = i.values?.[0];

        let result;
        if (itemId === '__unequip__') {
           result = await unequipItem(userId, type);
           if (result.error) return i.message.edit({ content: `❌ ${result.error}`, components: [] });
           await i.message.edit({ content: `✅ Đã tháo **${result.item?.name}**!`, components: [] });
        } else {
           result = await equipItem(userId, itemId);
           if (result.error) return i.message.edit({ content: `❌ ${result.error}`, components: [] });

          const statStr = Object.entries(result.item.stat_bonus)
            .map(([k, v]) => `+${v} ${k === 'attack' ? 'ATK' : k === 'defense' ? 'DEF' : 'HP Max'}`)
            .join(', ');
          const oldStr  = result.oldItem ? ` (thay **${result.oldItem.name}**)` : '';
           await i.message.edit({ content: `✅ Đã mặc **${result.item.name}**${oldStr}!\n> ${statStr}`, components: [] });
        }

        // Refresh profile embed
        const freshPlayer = await getPlayer(userId);
        cachedPlayer = freshPlayer;
        const { embed: newEmbed, components: newComp } = await buildProfile(freshPlayer, interaction.user);
        await i.message.edit({ embeds: [newEmbed], components: newComp });
      }
    });

    collector.on('end', () => {
      interaction.editReply({ components: [] }).catch(() => {});
    });
  },
};

// ── Build profile embed + components ─────────────────────────────────────────

async function buildProfile(player, discordUser) {
  const inventory = await getInventory(player.user_id);

  // Consumable inventory
  const invLines = inventory
    .filter((s) => s.quantity > 0)
    .map((s) => `${ITEMS[s.item_id]?.name ?? s.item_id} x**${s.quantity}**`);

  // Gear đang mặc
  const weaponItem    = player.equip_weapon    ? EQUIPMENT[player.equip_weapon]    : null;
  const armorItem     = player.equip_armor     ? EQUIPMENT[player.equip_armor]     : null;
  const accessoryItem = player.equip_accessory ? EQUIPMENT[player.equip_accessory] : null;

  const gearLines = [
    `⚔️ **Vũ khí:** ${weaponItem    ? `${weaponItem.name} (+${weaponItem.stat_bonus.attack} ATK)` : '_Trống_'}`,
    `🛡️ **Áo giáp:** ${armorItem    ? `${armorItem.name} (+${armorItem.stat_bonus.defense} DEF)` : '_Trống_'}`,
    `📿 **Phụ kiện:** ${accessoryItem ? `${accessoryItem.name} (+${accessoryItem.stat_bonus.max_hp} HP)` : '_Trống_'}`,
  ].join('\n');

  // EXP bar
  const expFilled  = Math.floor((player.exp / player.exp_needed) * 10);
  const expBar     = '🟦'.repeat(expFilled) + '⬛'.repeat(10 - expFilled);

  const embed = new EmbedBuilder()
    .setTitle(`📊 ${player.username} — Lv.${player.level}`)
    .setColor(0x3498db)
    .setThumbnail(discordUser.displayAvatarURL())
    .addFields(
      { name: '❤️ HP',          value: `${player.hp}/${player.max_hp}\n${hpBar(player.hp, player.max_hp)}`, inline: false },
      { name: '✨ EXP',         value: `${player.exp}/${player.exp_needed}\n${expBar}`,                     inline: false },
      { name: '⚔️ Tấn công',   value: `**${player.attack}**`,  inline: true },
      { name: '🛡️ Phòng thủ',  value: `**${player.defense}**`, inline: true },
      { name: '💰 Gold',        value: `**${player.gold.toLocaleString()}**`, inline: true },
      { name: '🎽 Trang Bị',   value: gearLines, inline: false },
      { name: '🎒 Túi đồ',     value: invLines.length > 0 ? invLines.join(' · ') : '_Trống_', inline: false },
    )
    .setFooter({ text: 'Dùng nút bên dưới để thay trang bị' })
    .setTimestamp();

  // Buttons thay trang bị
  const equipRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('profile_equip_weapon')
      .setLabel(`⚔️ ${weaponItem ? weaponItem.name : 'Vũ Khí'}`)
      .setStyle(weaponItem ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('profile_equip_armor')
      .setLabel(`🛡️ ${armorItem ? armorItem.name : 'Áo Giáp'}`)
      .setStyle(armorItem ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('profile_equip_accessory')
      .setLabel(`📿 ${accessoryItem ? accessoryItem.name : 'Phụ Kiện'}`)
      .setStyle(accessoryItem ? ButtonStyle.Success : ButtonStyle.Secondary),
  );

  return { embed, components: [equipRow] };
}
