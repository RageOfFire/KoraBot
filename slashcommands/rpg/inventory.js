const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType,
} = require('discord.js');
const { getPlayer, getInventory, removeItem, updatePlayer } = require('../../util/supabase');
const { ITEMS }    = require('../../util/items');
const { isInCombat } = require('../../util/combatManager');

// Item dùng được ngoài combat (potion hồi HP, attack brew không có nghĩa ngoài combat)
const OUT_OF_COMBAT_USABLE = ['potion'];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('inventory')
    .setDescription('🎒 Xem túi đồ và dùng item'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const userId = interaction.user.id;
    const player = await getPlayer(userId);
    if (!player) {
      return interaction.editReply({ content: '❌ Bạn chưa có nhân vật! Dùng `/fight` để tạo.' });
    }

    const inventory = await getInventory(userId);

    await showInventory(interaction, player, inventory);
  },
};

async function showInventory(interaction, player, inventory) {
  const userId = player.user_id;
  const inCombat = await isInCombat(userId);

  const rows = inventory.filter((s) => s.quantity > 0).map((slot) => {
    const item   = ITEMS[slot.item_id];
    const usable = OUT_OF_COMBAT_USABLE.includes(slot.item_id) && !inCombat;
    return { slot, item, usable };
  });

  if (rows.length === 0) {
    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle('🎒 Túi Đồ')
          .setColor(0x95a5a6)
          .setDescription('_Túi đồ trống! Mua item tại `/shop` hoặc kiếm từ chiến đấu._'),
      ],
    });
  }

  const itemLines = rows.map(({ slot, item }) =>
    `${item?.name ?? slot.item_id} x**${slot.quantity}**\n> _${item?.description ?? ''}_`
  );

  const embed = new EmbedBuilder()
    .setTitle('🎒 Túi Đồ')
    .setColor(0x3498db)
    .setDescription(itemLines.join('\n\n'))
    .addFields({
      name: '❤️ HP hiện tại',
      value: `**${player.hp}/${player.max_hp}**`,
      inline: true,
    })
    .setFooter({
      text: inCombat
        ? '⚔️ Đang trong combat — dùng item từ nút trong trận chiến!'
        : 'Chọn item muốn dùng bên dưới',
    });

  // Build buttons cho item dùng được ngoài combat
  const usableItems = rows.filter((r) => r.usable);
  const components  = [];

  if (usableItems.length > 0 && !inCombat) {
    const row = new ActionRowBuilder().addComponents(
      ...usableItems.slice(0, 5).map(({ slot, item }) =>
        new ButtonBuilder()
          .setCustomId(`inv_use_${slot.item_id}`)
          .setLabel(`Dùng ${item?.name ?? slot.item_id} (${slot.quantity})`)
          .setStyle(ButtonStyle.Success)
      )
    );
    components.push(row);
  }

  const msg = await interaction.editReply({ embeds: [embed], components });

  if (components.length === 0 || inCombat) return;

  // Collector xử lý dùng item
  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    time: 60_000,
    filter: (i) => i.user.id === userId && i.customId.startsWith('inv_use_'),
  });

  collector.on('collect', async (btn) => {
    await btn.deferUpdate();

    const itemId = btn.customId.replace('inv_use_', '');
    const item   = ITEMS[itemId];

    if (!item || !OUT_OF_COMBAT_USABLE.includes(itemId)) {
      return btn.followUp({ content: '❌ Item này không dùng được ngoài combat!', ephemeral: true });
    }

    // Lấy player fresh
    const freshPlayer = await getPlayer(userId);
    if (freshPlayer.hp >= freshPlayer.max_hp) {
      return btn.followUp({ content: '✅ HP đã đầy rồi, không cần dùng Potion!', ephemeral: true });
    }

    const removed = await removeItem(userId, itemId, 1);
    if (!removed) {
      return btn.followUp({ content: '❌ Không thể dùng item!', ephemeral: true });
    }

    const result = item.use(freshPlayer);
    const newHp  = Math.min(result.newHp, freshPlayer.max_hp);
    await updatePlayer(userId, { hp: newHp });

    // Refresh inventory
    const newInventory = await getInventory(userId);
    const newPlayer    = { ...freshPlayer, hp: newHp };

    // Update embed
    const newRows = newInventory.filter((s) => s.quantity > 0).map((slot) => {
      const itm    = ITEMS[slot.item_id];
      return `${itm?.name ?? slot.item_id} x**${slot.quantity}**\n> _${itm?.description ?? ''}_`;
    });

    const updatedEmbed = new EmbedBuilder()
      .setTitle('🎒 Túi Đồ')
      .setColor(0x2ecc71)
      .setDescription(newRows.length > 0 ? newRows.join('\n\n') : '_Túi đồ trống!_')
      .addFields({
        name: '❤️ HP hiện tại',
        value: `**${newHp}/${freshPlayer.max_hp}** (+${newHp - freshPlayer.hp})`,
        inline: true,
      })
      .setFooter({ text: result.message });

    // Rebuild buttons với số lượng mới
    const newUsable = newInventory
      .filter((s) => s.quantity > 0 && OUT_OF_COMBAT_USABLE.includes(s.item_id))
      .slice(0, 5);

    const newComponents = newUsable.length > 0
      ? [new ActionRowBuilder().addComponents(
          ...newUsable.map((slot) => {
            const itm = ITEMS[slot.item_id];
            return new ButtonBuilder()
              .setCustomId(`inv_use_${slot.item_id}`)
              .setLabel(`Dùng ${itm?.name ?? slot.item_id} (${slot.quantity})`)
              .setStyle(ButtonStyle.Success);
          })
        )]
      : [];

    await btn.editReply({ embeds: [updatedEmbed], components: newComponents });
  });

  collector.on('end', async () => {
    // Disable buttons sau khi hết 60s
    const disabledRow = new ActionRowBuilder().addComponents(
      ...usableItems.slice(0, 5).map(({ slot, item }) =>
        new ButtonBuilder()
          .setCustomId(`inv_use_${slot.item_id}`)
          .setLabel(`Dùng ${item?.name ?? slot.item_id}`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(true)
      )
    );
    await interaction.editReply({ components: [disabledRow] }).catch(() => {});
  });
}
