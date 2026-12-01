const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { getPlayer, updatePlayer } = require('../../util/supabase');
const { generateQuestion, TOPICS } = require('../../util/triviaGen');

const TRIVIA_COOLDOWN  = 60_000;   // 60s cooldown người tạo câu hỏi
const ANSWER_TIME      = 30_000;   // 30s để trả lời
const BASE_REWARD      = 100;      // gold thưởng base
const TOPIC_CHOICES    = TOPICS.slice(0, 10).map((t) => ({ name: t, value: t }));

// Track channel đang có trivia để tránh 2 trivia cùng lúc
const activeTrivia = new Map(); // channelId → true
const hostCooldown = new Map(); // userId → timestamp

const OPTION_LABELS  = ['🅰️', '🅱️', '🇨', '🇩'];
const OPTION_BUTTONS = ['trivia_a', 'trivia_b', 'trivia_c', 'trivia_d'];

module.exports = {
  data: new SlashCommandBuilder()
    .setName('trivia')
    .setDescription('🧠 Câu hỏi trivia cho cả channel — ai trả lời đúng trước nhận gold!')
    .addStringOption((o) =>
      o.setName('topic')
        .setDescription('Chủ đề câu hỏi (để trống = random)')
        .setRequired(false)
        .addChoices(...TOPIC_CHOICES)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const userId    = interaction.user.id;
    const channelId = interaction.channelId;

    // Cooldown người tạo
    const lastUsed  = hostCooldown.get(userId) ?? 0;
    const remaining = TRIVIA_COOLDOWN - (Date.now() - lastUsed);
    if (remaining > 0) {
      return interaction.editReply({
        content: `⏳ Còn **${Math.ceil(remaining / 1000)}s** nữa mới mở trivia được!`,
      });
    }

    // Chỉ 1 trivia / channel cùng lúc
    if (activeTrivia.has(channelId)) {
      return interaction.editReply({
        content: '❌ Channel này đang có trivia rồi! Chờ xong rồi mở cái mới.',
      });
    }

    const player = await getPlayer(userId);
    if (!player) {
      return interaction.editReply({ content: '❌ Bạn chưa có nhân vật! Dùng `/fight` để tạo.' });
    }

    // Ghi cooldown + mark channel
    hostCooldown.set(userId, Date.now());
    activeTrivia.set(channelId, true);

    // Sinh câu hỏi
    const topic = interaction.options.getString('topic');

    const loadingEmbed = new EmbedBuilder()
      .setTitle('🧠 Trivia đang chuẩn bị...')
      .setColor(0xf39c12)
      .setDescription(`${topic ? `📚 Chủ đề: **${topic}**` : '📚 Đang chọn chủ đề ngẫu nhiên...'}\n\n⏳ AI đang sinh câu hỏi, chờ xíu!`);

    await interaction.editReply({ embeds: [loadingEmbed] });

    let question;
    try {
      question = await generateQuestion(topic ?? null);
    } catch (err) {
      activeTrivia.delete(channelId);
      console.error('[Trivia] Generate error:', err.message);
      return interaction.editReply({
        content: `❌ Không sinh được câu hỏi: ${err.message}\nThử lại sau hoặc kiểm tra AI settings.`,
      });
    }

    // Reward dựa trên số người trong channel (khuyến khích tham gia)
    const reward = BASE_REWARD + Math.floor(Math.random() * 100); // 100-200 gold

    // Build embed + buttons
    const endTime   = Math.floor((Date.now() + ANSWER_TIME) / 1000);
    const questionEmbed = buildTriviaEmbed(question, reward, endTime, null);
    const row           = buildAnswerButtons(false);

    await interaction.editReply({
      embeds:     [questionEmbed],
      components: [row],
    });

    const msg = await interaction.fetchReply();

    // Track người đã trả lời (tránh spam nhiều lần)
    const answered = new Set();
    let winner     = null;

    // Collector — nhận button bất kỳ ai trong channel
    const collector = msg.createMessageComponentCollector({
      time:   ANSWER_TIME,
      filter: (i) => OPTION_BUTTONS.includes(i.customId),
    });

    collector.on('collect', async (i) => {
      // Đã trả lời rồi
      if (answered.has(i.user.id)) {
        return i.reply({ content: '❌ Bạn đã trả lời rồi!', ephemeral: true });
      }
      answered.add(i.user.id);

      const chosenIdx = OPTION_BUTTONS.indexOf(i.customId);
      const isCorrect = chosenIdx === question.correct;

      if (isCorrect && !winner) {
        // Người đầu tiên trả lời đúng
        winner = { user: i.user, idx: chosenIdx };
        collector.stop('answered');

        // Thưởng gold
        const winPlayer = await getPlayer(i.user.id);
        if (winPlayer) {
          await updatePlayer(i.user.id, {
            gold:             winPlayer.gold + reward,
            stat_trivia_win:  (winPlayer.stat_trivia_win ?? 0) + 1,
            stat_trivia_gold: (winPlayer.stat_trivia_gold ?? 0) + reward,
            stat_gold_earned: (winPlayer.stat_gold_earned ?? 0) + reward,
          });
        }

        await i.reply({ content: `✅ Chính xác! Bạn nhận **+${reward} Gold**! 🎉`, ephemeral: true });
      } else if (isCorrect && winner) {
        // Đúng nhưng chậm hơn
        await i.reply({ content: `✅ Đúng rồi! Nhưng **${winner.user.username}** đã trả lời trước bạn.`, ephemeral: true });
      } else {
        // Sai
        const correctLabel = OPTION_LABELS[question.correct];
        await i.reply({
          content: `❌ Sai rồi! Đáp án đúng là **${correctLabel} ${question.options[question.correct]}**.`,
          ephemeral: true,
        });
      }
    });

    collector.on('end', async (_, reason) => {
      activeTrivia.delete(channelId);

      const resultEmbed = buildTriviaEmbed(question, reward, endTime, winner);
      await interaction.editReply({
        embeds:     [resultEmbed],
        components: [buildAnswerButtons(true)],
      });
    });
  },
};

// ── Builders ──────────────────────────────────────────────────────────────────

function buildTriviaEmbed(question, reward, endTime, winner) {
  const optionLines = question.options.map((opt, i) =>
    `${OPTION_LABELS[i]} ${opt}`
  );

  const color = winner ? 0x2ecc71 : !endTime ? 0xf39c12 : 0x3498db;

  const embed = new EmbedBuilder()
    .setTitle(`🧠 Trivia — ${question.topic}`)
    .setColor(color)
    .setDescription(`## ${question.question}`)
    .addFields({ name: '📝 Đáp án', value: optionLines.join('\n') });

  if (!winner) {
    // Đang chờ trả lời
    embed.addFields(
      { name: '💰 Phần thưởng', value: `**${reward} Gold** cho người đầu tiên trả lời đúng!`, inline: true },
      { name: '⏰ Hết giờ',     value: `<t:${endTime}:R>`, inline: true },
    );
    embed.setFooter({ text: 'Bấm nút bên dưới để chọn đáp án!' });
  } else {
    // Có người thắng
    embed.addFields(
      {
        name:  '🏆 Người thắng',
        value: `**${winner.user.username}** chọn ${OPTION_LABELS[winner.idx]} — +**${reward} Gold**!`,
      },
      {
        name:  '💡 Giải thích',
        value: question.explanation || `Đáp án đúng: **${OPTION_LABELS[question.correct]}** ${question.options[question.correct]}`,
      },
    );
    embed.setFooter({ text: 'Dùng /trivia để chơi câu tiếp theo!' });
  }

  return embed;
}

function buildAnswerButtons(disabled) {
  const labels = ['A', 'B', 'C', 'D'];
  const styles = [ButtonStyle.Primary, ButtonStyle.Success, ButtonStyle.Danger, ButtonStyle.Secondary];

  return new ActionRowBuilder().addComponents(
    ...OPTION_BUTTONS.map((id, i) =>
      new ButtonBuilder()
        .setCustomId(id)
        .setLabel(`${OPTION_LABELS[i]} ${labels[i]}`)
        .setStyle(styles[i])
        .setDisabled(disabled)
    )
  );
}
