const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayer, updatePlayer } = require('../../util/db');

const HEAL_COST_PER_HP = 2; // 2 gold / 1 HP hồi

module.exports = {
  data: new SlashCommandBuilder()
    .setName('heal')
    .setDescription('💊 Hồi phục HP tại quán trọ (tốn Gold)')
    .addIntegerOption((opt) =>
      opt
        .setName('amount')
        .setDescription('Số HP muốn hồi (mặc định: full)')
        .setMinValue(1)
        .setRequired(false)
    ),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const userId = interaction.user.id;
    const player = await getPlayer(userId);

    if (!player) {
      return interaction.editReply({ content: '⚠️ Bạn chưa có nhân vật! Dùng `/fight` để tạo nhân vật.' });
    }

    const missingHp = player.max_hp - player.hp;

    if (missingHp === 0) {
      return interaction.editReply({ content: '✅ HP của bạn đã đầy rồi!' });
    }

    const requested = interaction.options.getInteger('amount') ?? missingHp;
    const healAmt   = Math.min(requested, missingHp);
    const cost      = healAmt * HEAL_COST_PER_HP;

    if (player.gold < cost) {
      return interaction.editReply({
        content: `❌ Không đủ Gold!\nHồi **${healAmt} HP** tốn **${cost} Gold** nhưng bạn chỉ có **${player.gold} Gold**.`,
      });
    }

    const newHp   = player.hp + healAmt;
    const newGold = player.gold - cost;

    await updatePlayer(userId, {
      hp:              newHp,
      gold:            newGold,
      stat_gold_spent: (player.stat_gold_spent ?? 0) + cost,
    });

    const embed = new EmbedBuilder()
      .setTitle('💊 Hồi Phục Tại Quán Trọ')
      .setColor(0x2ecc71)
      .setDescription(`Bạn nghỉ ngơi và hồi phục **${healAmt} HP**!`)
      .addFields(
        { name: '❤️ HP', value: `${player.hp} → **${newHp}/${player.max_hp}**`, inline: true },
        { name: '💰 Gold', value: `${player.gold} → **${newGold}** (-${cost})`, inline: true },
      )
      .setFooter({ text: `${HEAL_COST_PER_HP} Gold / 1 HP` });

    await interaction.editReply({ embeds: [embed] });
  },
};
