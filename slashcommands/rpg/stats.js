const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayer }        = require('../../util/db');
const { getPlayerGuild }   = require('../../util/guildManager');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('stats')
    .setDescription('📈 Xem lịch sử chiến đấu của bạn')
    .addUserOption((o) =>
      o.setName('user').setDescription('Xem stats của người khác (để trống = bạn)').setRequired(false)
    ),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const target = interaction.options.getUser('user') ?? interaction.user;
    const player = await getPlayer(target.id);

    if (!player) {
      return interaction.editReply({
        content: target.id === interaction.user.id
          ? '❌ Bạn chưa có nhân vật! Dùng `/fight` để tạo.'
          : `❌ **${target.username}** chưa có nhân vật!`,
      });
    }

    const guild = await getPlayerGuild(target.id);

    // Tính win rate duel
    const duelTotal   = (player.stat_duel_wins ?? 0) + (player.stat_duel_loss ?? 0);
    const winRate     = duelTotal > 0
      ? Math.round((player.stat_duel_wins / duelTotal) * 100)
      : 0;

    // K/D ratio
    const kills  = player.stat_kills  ?? 0;
    const deaths = player.stat_deaths ?? 0;
    const kd     = deaths > 0 ? (kills / deaths).toFixed(2) : kills > 0 ? '∞' : '0.00';

    const embed = new EmbedBuilder()
      .setTitle(`📈 Stats — ${player.username}`)
      .setThumbnail(target.displayAvatarURL())
      .setColor(0x9b59b6)
      .addFields(
        {
          name: '⚔️ Chiến đấu',
          value: [
            `👾 Quái đã giết:  **${kills.toLocaleString()}**`,
            `💀 Lần chết:       **${deaths.toLocaleString()}**`,
            `📊 K/D:            **${kd}**`,
          ].join('\n'),
          inline: true,
        },
        {
          name: '🏆 Duel PvP',
          value: [
            `✅ Thắng:  **${(player.stat_duel_wins ?? 0).toLocaleString()}**`,
            `❌ Thua:   **${(player.stat_duel_loss ?? 0).toLocaleString()}**`,
            `📊 Win rate: **${winRate}%**`,
          ].join('\n'),
          inline: true,
        },
        {
          name: '💰 Kinh tế',
          value: [
            `💰 Gold đang có:    **${player.gold.toLocaleString()}**`,
            `📈 Tổng gold kiếm:  **${(player.stat_gold_earned ?? 0).toLocaleString()}**`,
            `📉 Tổng gold tiêu:  **${(player.stat_gold_spent  ?? 0).toLocaleString()}**`,
          ].join('\n'),
          inline: false,
        },
        {
          name: '👹 Boss Raid',
          value: `Số lần tấn công boss: **${(player.stat_boss_hits ?? 0).toLocaleString()}**`,
          inline: true,
        },
        {
          name: '🏰 Guild',
          value: guild ? `**[${guild.tag}] ${guild.name}** (Lv.${guild.level})` : '_Chưa có guild_',
          inline: true,
        },
      )
      .setFooter({ text: `Level ${player.level} · ${player.exp}/${player.exp_needed} EXP` })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
