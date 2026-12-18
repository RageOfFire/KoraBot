const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayer, createPlayer }            = require('../../util/db');
const {
  EXPLORE_DURATION_MS,
  startExplore,
  getJob,
  scheduleJob,
} = require('../../util/exploreManager');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('explore')
    .setDescription('🗺️ Gửi nhân vật đi khám phá 2 tiếng — bot DM kết quả khi về!'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    if (!interaction.inGuild()) {
      return interaction.editReply({ content: '❌ Không hỗ trợ chạy `/explore` trong DM. Hãy dùng trong server (channel text) để bot gửi kết quả qua thread/kênh.' });
    }

    const userId   = interaction.user.id;
    const username = interaction.user.username;

    // Lấy / tạo player
    let player = await getPlayer(userId);
    if (!player) {
      player = await createPlayer(userId, username);
      if (!player) {
        return interaction.editReply({ content: '❌ Lỗi kết nối database!' });
      }
    }

    // HP kiểm tra — dưới 20% không nên đi
    if (player.hp < Math.floor(player.max_hp * 0.20)) {
      return interaction.editReply({
        content: `❤️ HP quá thấp (**${player.hp}/${player.max_hp}**)!\nHãy \`/heal\` trước khi đi khám phá.`,
      });
    }

    // Kiểm tra đang có job chưa
    const existing = await getJob(userId);
    if (existing) {
      const finishAt  = new Date(existing.finish_at).getTime();
      const remaining = finishAt - Date.now();

      if (remaining > 0) {
        const h = Math.floor(remaining / 3_600_000);
        const m = Math.floor((remaining % 3_600_000) / 60_000);
        const s = Math.floor((remaining % 60_000) / 1_000);
        const timeStr = h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;

        return interaction.editReply({
          content: `🗺️ Nhân vật đang trên đường khám phá!\nCòn **${timeStr}** nữa mới về — mình sẽ DM bạn khi xong.`,
        });
      }
    }

    // Tạo job mới
    const job = await startExplore(userId, interaction.channelId);
    if (!job) {
      return interaction.editReply({ content: '❌ Không thể bắt đầu khám phá, thử lại sau!' });
    }

    // Schedule timeout
    scheduleJob(interaction.client, job, EXPLORE_DURATION_MS);

    // Tính thời gian về
    const returnTime = Math.floor((Date.now() + EXPLORE_DURATION_MS) / 1000);

    const embed = new EmbedBuilder()
      .setTitle('🗺️ Bắt Đầu Khám Phá!')
      .setColor(0x3498db)
      .setDescription(
        `**${username}** xách ba lô lên đường!\n\n` +
        `Nhân vật sẽ tự động chiến đấu và thu thập trong **2 tiếng**.\n` +
        `Mình sẽ **DM bạn** kết quả khi về lúc <t:${returnTime}:t>.`
      )
      .addFields(
        { name: '❤️ HP lúc đi', value: `${player.hp}/${player.max_hp}`, inline: true },
        { name: '⚔️ ATK',       value: `${player.attack}`,              inline: true },
        { name: '🛡️ DEF',       value: `${player.defense}`,             inline: true },
      )
      .setFooter({ text: '💡 Tip: HP cao hơn → tỷ lệ thắng quái cao hơn!' })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });
  },
};
