const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ComponentType,
} = require('discord.js');
const { getPlayer, updatePlayer, addItem } = require('../../util/supabase');
const { ITEMS }                            = require('../../util/items');
const { EQUIPMENT, BY_TYPE, TYPE_LABEL, TIER_LABEL } = require('../../util/equipment');
const { buyEquipment, hasEquipItem, getEquipInventory } = require('../../util/equipManager');

const SHOP_ITEMS = ['potion', 'attack_brew', 'smoke_bomb'];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('🏪 Mua item và trang bị'),

  async execute(interaction) {
    await interaction.deferReply();

    const player = await getPlayer(interaction.user.id);
    if (!player) {
      return interaction.editReply({ content: '⚠️ Bạn chưa có nhân vật! Dùng `/fight` để tạo.' });
    }

    await showShopTab(interaction, player, 'consumable');
  },
};

// ── Render tab ────────────────────────────────────────────────────────────────

async function showShopTab(interaction, player, tab, equipType = 'weapon') {
  const tabButtons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('shop_tab_consumable')
      .setLabel('🧪 Vật phẩm')
      .setStyle(tab === 'consumable' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('shop_tab_weapon')
      .setLabel('⚔️ Vũ khí')
      .setStyle(tab === 'weapon' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('shop_tab_armor')
      .setLabel('🛡️ Áo giáp')
      .setStyle(tab === 'armor' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('shop_tab_accessory')
      .setLabel('📿 Phụ kiện')
      .setStyle(tab === 'accessory' ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );

  if (tab === 'consumable') {
    const embed = buildConsumableEmbed(player);
    const buyRow = buildConsumableBuyRow();
    return interaction.editReply({ embeds: [embed], components: [tabButtons, buyRow] });
  }

  // Equipment tab
  const type    = tab; // 'weapon' | 'armor' | 'accessory'
  const items   = BY_TYPE[type];
  const embed   = await buildEquipEmbed(player, type, items);
  const buyRow  = await buildEquipBuyRow(player, type, items);

  return interaction.editReply({ embeds: [embed], components: [tabButtons, buyRow] });
}

// ── Consumable embed ──────────────────────────────────────────────────────────

function buildConsumableEmbed(player) {
  const lines = SHOP_ITEMS.map((id) => {
    const item = ITEMS[id];
    return `${item.name}\n> ${item.description}\n> 💰 **${item.price} Gold**`;
  }).join('\n\n');

  return new EmbedBuilder()
    .setTitle('🏪 Cửa Hàng — Vật Phẩm')
    .setColor(0xf39c12)
    .setDescription(lines)
    .addFields({ name: '💰 Gold của bạn', value: `**${player.gold.toLocaleString()}**` })
    .setFooter({ text: 'Chọn tab ở trên để xem trang bị!' });
}

function buildConsumableBuyRow() {
  return new ActionRowBuilder().addComponents(
    ...SHOP_ITEMS.map((id) =>
      new ButtonBuilder()
        .setCustomId(`shop_buy_item_${id}`)
        .setLabel(`Mua ${ITEMS[id].name}`)
        .setStyle(ButtonStyle.Success)
    )
  );
}

// ── Equipment embed ───────────────────────────────────────────────────────────

async function buildEquipEmbed(player, type, items) {
  // Fetch tất cả owned items 1 lần thay vì N lần
  const ownedList = await getEquipInventory(player.user_id);
  const ownedSet  = new Set(ownedList.map((e) => e.item_id));

  const lines = items.map((item) => {
    if (!item) return null;
    const owned    = ownedSet.has(item.item_id);
    const locked   = player.level < item.level_req;
    const equipped = player[`equip_${type}`] === item.item_id;

    const status = equipped ? ' ✅ **[Đang mặc]**'
      : owned    ? ' 📦 **[Sở hữu]**'
      : locked   ? ` 🔒 **[Lv.${item.level_req}]**`
      : '';

    const priceStr = owned ? '~~đã mua~~' : `💰 **${item.price.toLocaleString()} Gold**`;
    const statStr  = item.stat_bonus
      ? Object.entries(item.stat_bonus)
          .map(([k, v]) => `+${v} ${k === 'attack' ? 'ATK' : k === 'defense' ? 'DEF' : 'HP'}`)
          .join(', ')
      : '';

    return `${TIER_LABEL[item.tier]} ${item.name}${status}\n> ${item.description}\n> ${statStr} · ${priceStr}`;
  }).filter(Boolean);

  return new EmbedBuilder()
    .setTitle(`🏪 Cửa Hàng — ${TYPE_LABEL[type]}`)
    .setColor(type === 'weapon' ? 0xe74c3c : type === 'armor' ? 0x3498db : 0x9b59b6)
    .setDescription(lines.join('\n\n') || '_Không có item_')
    .addFields(
      { name: '💰 Gold của bạn', value: `**${player.gold.toLocaleString()}**`, inline: true },
      { name: '⚔️ Level hiện tại', value: `**${player.level}**`, inline: true },
    )
    .setFooter({ text: '🔒 = chưa đủ level · 📦 = đã sở hữu · ✅ = đang mặc' });
}

async function buildEquipBuyRow(player, type, items) {
  // Fetch tất cả owned items 1 lần
  const ownedList = await getEquipInventory(player.user_id);
  const ownedSet  = new Set(ownedList.map((e) => e.item_id));

  const options = items
    .filter((item) => item && item.item_id)
    .map((item) => {
      const owned    = ownedSet.has(item.item_id);
      const locked   = player.level < item.level_req;
      const equipped = player[`equip_${type}`] === item.item_id;

      const label = owned
        ? `${TIER_LABEL[item.tier]} ${item.name} ${equipped ? '[Đang mặc]' : '[Sở hữu]'}`
        : locked
          ? `🔒 ${item.name} (Lv.${item.level_req})`
          : `${TIER_LABEL[item.tier]} ${item.name} — ${item.price.toLocaleString()}g`;

      const statDesc = item.stat_bonus
        ? Object.entries(item.stat_bonus)
            .map(([k, v]) => `+${v} ${k === 'attack' ? 'ATK' : k === 'defense' ? 'DEF' : 'HP Max'}`)
            .join(', ')
        : 'No stats';

      return {
        label:       label.slice(0, 100),
        value:       item.item_id,
        description: statDesc.slice(0, 100),
      };
    })
    .slice(0, 25); // Discord max 25 options

  // Discord không cho phép select menu có 0 options → fallback button
  if (options.length === 0) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('shop_no_items')
        .setLabel('Không có item nào khả dụng')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true)
    );
  }

  // Discord giới hạn tối đa 25 options
  const safeOptions = options.slice(0, 25);

  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`shop_buy_equip_${type}`)
      .setPlaceholder(`Chọn ${TYPE_LABEL[type]} để mua...`)
      .addOptions(safeOptions)
  );
}

// ── Button/Select handler — export để dùng trong event handler ────────────────
module.exports.handleShopInteraction = async (interaction) => {
  const { customId, user } = interaction;

  // Tab switch
  if (customId.startsWith('shop_tab_')) {
    const { safeDefer } = require('../../util/safeDefer');
    const ok = await safeDefer(interaction, { update: true });
    if (!ok) return;
    const tab    = customId.replace('shop_tab_', '');
    const player = await (require('../../util/supabase')).getPlayer(user.id);
    return showShopTab(interaction, player, tab);
  }

  // Mua consumable
  if (customId.startsWith('shop_buy_item_')) {
    const { safeDefer } = require('../../util/safeDefer');
    const ok = await safeDefer(interaction, { ephemeral: true });
    if (!ok) return;

    const itemId      = customId.replace('shop_buy_item_', '');
    const item        = ITEMS[itemId];
    const { getPlayer, updatePlayer, addItem } = require('../../util/supabase');
    const freshPlayer = await getPlayer(user.id);

    if (freshPlayer.gold < item.price) {
      return interaction.editReply({ content: `❌ Không đủ Gold! Cần **${item.price}** nhưng bạn có **${freshPlayer.gold}**.` });
    }

    await updatePlayer(user.id, {
      gold:            freshPlayer.gold - item.price,
      stat_gold_spent: (freshPlayer.stat_gold_spent ?? 0) + item.price,
    });
    await addItem(user.id, itemId, 1);

    return interaction.editReply({ content: `✅ Mua **${item.name}** thành công! 💰 Còn **${(freshPlayer.gold - item.price).toLocaleString()} Gold**.` });
  }

  // Mua equipment
  if (customId.startsWith('shop_buy_equip_')) {
    const { safeDefer } = require('../../util/safeDefer');
    const ok = await safeDefer(interaction, { ephemeral: true });
    if (!ok) return;

    const itemId = interaction.values?.[0];
    if (!itemId) return;

    const result = await buyEquipment(user.id, itemId);
    if (result.error) {
      return interaction.editReply({ content: `❌ ${result.error}` });
    }

    const statStr = Object.entries(result.item.stat_bonus)
      .map(([k, v]) => `+${v} ${k === 'attack' ? 'ATK' : k === 'defense' ? 'DEF' : 'HP Max'}`)
      .join(', ');

    return interaction.editReply({
      content: `✅ Mua **${result.item.name}** thành công!\n> ${statStr}\n💰 Còn **${result.newGold.toLocaleString()} Gold**\n\nDùng \`/profile\` → **Trang Bị** để equip!`,
    });
  }
};

// Ghi đè execute để cũng setup collector
const originalExecute = module.exports.execute;
module.exports.execute = async (interaction) => {
  await originalExecute(interaction);

  // Setup collector cho buttons/selects của shop
  const msg = await interaction.fetchReply().catch(() => null);
  if (!msg) return;

  const collector = msg.createMessageComponentCollector({ time: 120_000 });
  collector.on('collect', async (i) => {
    if (i.user.id !== interaction.user.id) {
      return i.reply({ content: '❌ Đây không phải shop của bạn!', ephemeral: true });
    }
    await module.exports.handleShopInteraction(i);
  });
  collector.on('end', () => {
    interaction.editReply({ components: [] }).catch(() => {});
  });
};
