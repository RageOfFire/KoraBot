const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, ComponentType,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const { getPlayer, updatePlayer, addItem } = require('../../util/db');
const { ITEMS }                            = require('../../util/items');
const { EQUIPMENT, BY_TYPE, TYPE_LABEL, TIER_LABEL } = require('../../util/equipment');
const { buyEquipment, hasEquipItem, getEquipInventory } = require('../../util/equipManager');
const X = require('../../util/exchange');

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
  const tabButtons = buildTabRow(tab);

  if (tab === 'crystal') {
    if (!isMinecraftBridgeEnabled()) {
      const embed = buildConsumableEmbed(player);
      embed.setFooter({ text: 'Crystal Minecraft đang tắt (chưa đặt MC_SECRET_TOWNYRPG / MC_SECRET_CRYSTALSMP).' });
      return interaction.editReply({ embeds: [embed], components: [tabButtons] });
    }

    const statuses = await X.getShopStatus(player.user_id);
    const view = buildCrystalView(player, statuses);
    return interaction.editReply({ embeds: [view.embed], components: [tabButtons, view.row] });
  }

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

// ── Hàng nút chọn tab (Discord cho tối đa 5 nút / hàng) ───────────────────────

function isMinecraftBridgeEnabled() {
  return Object.keys(X.OFFERS).some((id) => X.isEnabled(id));
}

function buildTabRow(tab) {
  const tabs = [
    ['consumable', '🧪 Vật phẩm'],
    ['weapon',     '⚔️ Vũ khí'],
    ['armor',      '🛡️ Áo giáp'],
    ['accessory',  '📿 Phụ kiện'],
  ];

  if (isMinecraftBridgeEnabled()) {
    tabs.push(['crystal', '💎 Crystal']);
  }

  return new ActionRowBuilder().addComponents(
    ...tabs.map(([id, label]) =>
      new ButtonBuilder()
        .setCustomId(`shop_tab_${id}`)
        .setLabel(label)
        .setStyle(tab === id ? ButtonStyle.Primary : ButtonStyle.Secondary)
    )
  );
}

// ── Tab Crystal Minecraft ─────────────────────────────────────────────────────

function buildCrystalView(player, statuses) {
  const fields = statuses.map(({ offer, enabled, link, used, remaining, label, resetAt }) => {
    const limit = Number.isFinite(offer.limit) ? offer.limit : '∞';
    let value;
    if (!enabled)    value = '🚧 Chưa kết nối server';
    else if (!link)  value = '❌ Chưa liên kết DiscordSRV\nGõ `/discord link` trong game';
    else {
      value = `✅ Liên kết: **${link.name ?? 'đã liên kết'}**\n📅 ${label}: **${used}/${limit}**` +
              (Number.isFinite(remaining) ? ` · còn **${remaining}**` : '') +
              (Number.isFinite(offer.limit) ? ` · làm mới <t:${Math.floor(resetAt / 1000)}:R>` : '');
    }
    return { name: `${offer.emoji} ${offer.name} — ${offer.goldPerCrystal} Gold = 1 Crystal`, value, inline: false };
  });

  const embed = new EmbedBuilder()
    .setTitle('🏪 Cửa Hàng — 💎 Crystal Minecraft')
    .setColor(0x1abc9c)
    .setDescription('Đổi Gold kiếm được trong bot lấy **Crystal** trên server Minecraft.\nCần liên kết tài khoản qua DiscordSRV (`/discord link` trong game).')
    .addFields(...fields, { name: '💰 Gold của bạn', value: `**${player.gold.toLocaleString()}**` })
    .setFooter({ text: 'Bấm nút để chọn số lượng · Đơn không giao được sau 24 giờ sẽ được hoàn Gold' });

  const row = new ActionRowBuilder().addComponents(
    ...statuses.map(({ offer, enabled, link }) =>
      new ButtonBuilder()
        .setCustomId(`shop_crystal_${offer.id}`)
        .setLabel(`${offer.emoji} Mua Crystal ${offer.name}`)
        .setStyle(link ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(!enabled)
    )
  );
  return { embed, row };
}

function buildCrystalModal(offer) {
  return new ModalBuilder()
    .setCustomId(`shop_crystal_modal_${offer.id}`)
    .setTitle(`Mua Crystal ${offer.name}`.slice(0, 45))
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('amount')
          .setLabel(`Số Crystal (${offer.goldPerCrystal} Gold/Crystal, tối đa ${offer.maxPerOrder})`.slice(0, 45))
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMinLength(1)
          .setMaxLength(4)
          .setPlaceholder('1')
          .setValue('1')
      )
    );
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

  // Mua Crystal Minecraft: mở popup nhập số lượng → tạo đơn
  if (customId.startsWith('shop_crystal_')) {
    try {
      const server = customId.replace('shop_crystal_', '');
      const offer  = X.OFFERS[server];
      if (!offer) return;

      await interaction.showModal(buildCrystalModal(offer));
      const submit = await interaction.awaitModalSubmit({
        time: 120_000,
        filter: (m) => m.customId === `shop_crystal_modal_${server}` && m.user.id === user.id,
      }).catch(() => null);
      if (!submit) return;

      await submit.deferUpdate();
      const raw    = submit.fields.getTextInputValue('amount').trim();
      const amount = /^\d+$/.test(raw) ? Number(raw) : NaN;

      const result = await X.purchaseCrystals({ userId: user.id, server, amount });

      const player = await require('../../util/db').getPlayer(user.id);
      if (player) await showShopTab(submit, player, 'crystal');          // làm mới Gold/hạn mức trên shop
      return submit.followUp({ content: X.purchaseMessage(result, server, amount), ephemeral: true });
    } catch (err) {
      console.error('[Shop] lỗi mua Crystal:', err.message);
      return;
    }
  }

  // Tab switch
  if (customId.startsWith('shop_tab_')) {
    const { safeDefer } = require('../../util/safeDefer');
    const ok = await safeDefer(interaction, { update: true });
    if (!ok) return;
    const tab    = customId.replace('shop_tab_', '');
    const player = await (require('../../util/db')).getPlayer(user.id);
    return showShopTab(interaction, player, tab);
  }

  // Mua consumable
  if (customId.startsWith('shop_buy_item_')) {
    const { safeDefer } = require('../../util/safeDefer');
    const ok = await safeDefer(interaction, { ephemeral: true });
    if (!ok) return;

    const itemId      = customId.replace('shop_buy_item_', '');
    const item        = ITEMS[itemId];
    const { getPlayer, updatePlayer, addItem } = require('../../util/db');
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

module.exports.buildCrystalView  = buildCrystalView;
module.exports.buildCrystalModal = buildCrystalModal;
module.exports.buildTabRow       = buildTabRow;
