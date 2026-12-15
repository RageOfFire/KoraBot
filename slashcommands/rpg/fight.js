const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayer, createPlayer, getInventory, addItem, updatePlayer, addExp } = require('../../util/db');
const { getRandomEnemy, getRandomTreasure, rollGold } = require('../../util/enemies');
const { startCombat, isInCombat, getCombat, updateCombat } = require('../../util/combatManager');
const { buildCombatEmbed, buildCombatButtons, buildResultEmbed } = require('../../util/combatEmbed');

const FIGHT_COOLDOWN = 30_000;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('fight')
    .setDescription('🗺️ Khám phá và phiêu lưu — gặp quái hoặc tìm kho báu!'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const userId   = interaction.user.id;
    const username = interaction.user.username;

    // ── Đang trong combat rồi ──────────────────────────────────────────────
    const inCombat = await isInCombat(userId);
    if (inCombat) {
      return interaction.editReply({
        content: '⚠️ Bạn đang trong một trận chiến! Hãy hoàn thành trận đó trước.',
      });
    }

    // ── Lấy / tạo player ──────────────────────────────────────────────────
    let player = await getPlayer(userId);
    if (!player) {
      player = await createPlayer(userId, username);
      if (!player) {
        return interaction.editReply({
          content: '❌ Không thể tạo nhân vật — lỗi kết nối database!',
        });
      }
      await interaction.editReply({
        content: `✨ Chào mừng **${username}** đến với thế giới phiêu lưu! Nhân vật đã được tạo — bắt đầu ngay!`,
      });
      await new Promise((r) => setTimeout(r, 1000));
    }

    // ── Cooldown (DB-based, restart-safe) ─────────────────────────────────
    const lastFight = player.last_fight ? new Date(player.last_fight).getTime() : 0;
    const remaining = FIGHT_COOLDOWN - (Date.now() - lastFight);
    if (remaining > 0) {
      return interaction.editReply({
        content: `⏳ Bạn cần nghỉ ngơi! Còn **${Math.ceil(remaining / 1000)}s** nữa mới có thể phiêu lưu.`,
      });
    }

    // ── Kiểm tra HP ───────────────────────────────────────────────────────
    if (player.hp <= 0) {
      return interaction.editReply({
        content: '💀 Bạn đang bất tỉnh! Hãy dùng `/heal` trước.',
      });
    }

    // Ghi last_fight vào DB
    await updatePlayer(userId, { last_fight: new Date().toISOString() });

    // ── Khám phá: 20% kho báu, 80% gặp quái ──────────────────────────────
    const isTreasure = Math.random() < 0.20;
    if (isTreasure) {
      return handleTreasure(interaction, player);
    } else {
      return handleCombat(interaction, player);
    }
  },
};

// ─── Treasure Handler ─────────────────────────────────────────────────────────

async function handleTreasure(interaction, player) {
  const treasure  = getRandomTreasure();
  const goldFound = rollGold(treasure.gold);
  const expFound  = rollGold(treasure.exp);

  let rewardText = `💰 **+${goldFound} Gold**`;
  if (expFound > 0) rewardText += `\n✨ **+${expFound} EXP**`;

  const droppedItems = [];
  for (const drop of treasure.items) {
    if (Math.random() < drop.chance) {
      await addItem(player.user_id, drop.item_id, 1);
      const { ITEMS } = require('../../util/items');
      droppedItems.push(ITEMS[drop.item_id]?.name || drop.item_id);
    }
  }
  if (droppedItems.length > 0) rewardText += `\n🎁 **Item:** ${droppedItems.join(', ')}`;

  const { player: updated, levelUpMessages } = await addExp(player.user_id, expFound);
  await updatePlayer(player.user_id, {
    gold:             updated.gold + goldFound,
    stat_gold_earned: (player.stat_gold_earned ?? 0) + goldFound,
  });

  const embed = buildResultEmbed('treasure', {
    description: treasure.flavor,
    rewards:     rewardText,
    levelUp:     levelUpMessages.length > 0 ? levelUpMessages.join('\n') : null,
  });

  return interaction.editReply({ embeds: [embed] });
}

// ─── Combat Handler ───────────────────────────────────────────────────────────

async function handleCombat(interaction, player) {
  const enemy      = getRandomEnemy(player.level);
  const inventory  = await getInventory(player.user_id);
  const goldReward = rollGold(enemy.goldReward);

  await startCombat(player.user_id, {
    userId:    player.user_id,
    player:    { ...player },
    enemy:     { ...enemy, maxHp: enemy.hp },
    inventory,
    expReward:  enemy.expReward,
    goldReward,
    itemDrops:  enemy.dropItems || [],
    messageId:  null,
    channelId:  interaction.channelId,
  });

  const exploreEmbed = new EmbedBuilder()
    .setTitle('🗺️ Đang Khám Phá...')
    .setDescription(enemy.flavorText)
    .setColor(0xe67e22)
    .setFooter({ text: 'Chuẩn bị chiến đấu!' });

  const msg = await interaction.editReply({ embeds: [exploreEmbed] });
  await new Promise((r) => setTimeout(r, 1200));

  const state = await getCombat(player.user_id);
  await updateCombat(player.user_id, { messageId: msg.id });

  await interaction.editReply({
    embeds:     [buildCombatEmbed(state, `> ${enemy.flavorText}`)],
    components: [buildCombatButtons()],
  });
}
