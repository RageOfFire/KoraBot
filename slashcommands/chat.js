const {
  SlashCommandBuilder, EmbedBuilder,
  ChannelType, PermissionFlagsBits,
} = require('discord.js');
const { clearHistory } = require('../util/chatbot');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('chat')
    .setDescription('💬 Mở thread riêng để chat với Kora AI')
    .addSubcommand((s) =>
      s.setName('start')
        .setDescription('💬 Tạo thread riêng chat với Kora (tự xóa sau 3 ngày)')
    )
    .addSubcommand((s) =>
      s.setName('clear')
        .setDescription('🗑️ Xóa lịch sử chat (DM hoặc thread hiện tại)')
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    // ── /chat start ───────────────────────────────────────────────────────────
    if (sub === 'start') {
      // Kiểm tra có thể tạo thread không
      if (!interaction.channel?.threads) {
        return interaction.reply({
          content: '❌ Không thể tạo thread ở đây!\nHãy thử DM trực tiếp với Kora hoặc dùng lệnh này ở channel text.',
          ephemeral: true,
        });
      }

      // Kiểm tra quyền bot
      const botMember = interaction.guild?.members?.me;
      if (botMember && !botMember.permissionsIn(interaction.channel).has(PermissionFlagsBits.CreatePublicThreads)) {
        return interaction.reply({
          content: '❌ Bot không có quyền tạo thread ở channel này!',
          ephemeral: true,
        });
      }

      await interaction.deferReply({ ephemeral: true });

      // Tạo thread riêng
      const threadName = `💬 Kora × ${interaction.user.username}`;
      const thread = await interaction.channel.threads.create({
        name:                 threadName,
        autoArchiveDuration:  60,        // archive sau 1 tiếng không active (Discord tự handle)
        type:                 ChannelType.PublicThread,
        reason:               'KoraBot chatbot thread',
      });

      // Gửi welcome message vào thread
      await thread.send({
        content: `<@${interaction.user.id}>`,
        embeds: [
          new EmbedBuilder()
            .setTitle('💬 Xin chào! Mình là Kora~')
            .setColor(0x5865f2)
            .setDescription(
              `Mình sẵn sàng trò chuyện với bạn!\n\n` +
              `Hãy nhắn bất cứ điều gì bạn muốn hỏi hoặc chia sẻ 😊\n\n` +
              `> 🗑️ Thread này sẽ **tự xóa sau 3 ngày** không có tin nhắn mới.\n` +
              `> Dùng \`/chat clear\` để xóa lịch sử chat.`
            )
            .setFooter({ text: 'Hoặc chat qua DM trực tiếp với bot!' }),
        ],
      });

      return interaction.editReply({
        content: `✅ Thread đã được tạo: ${thread}\nChat với Kora thoải mái nhé!`,
      });
    }

    // ── /chat clear ───────────────────────────────────────────────────────────
    if (sub === 'clear') {
      await interaction.deferReply({ ephemeral: true });

      const userId = interaction.user.id;
      let key;

      // Nếu đang trong thread → clear history thread đó
      if (interaction.channel?.isThread?.() && interaction.channel.ownerId === interaction.client.user.id) {
        key = `thread_${interaction.channel.id}`;
      } else {
        // Clear DM history
        key = `dm_${userId}`;
      }

      await clearHistory(key);

      return interaction.editReply({
        content: '🗑️ Đã xóa lịch sử chat! Kora sẽ không nhớ các cuộc trò chuyện trước nữa.',
      });
    }
  },
};
