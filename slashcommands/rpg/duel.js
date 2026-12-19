const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { getPlayer, createPlayer } = require('../../util/db');
const { db }                = require('../../util/db');

// Timeout chấp nhận duel: 60 giây
const ACCEPT_TIMEOUT_MS = 60_000;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('duel')
    .setDescription('⚔️ Thách đấu người chơi khác!')
    .addUserOption((opt) =>
      opt.setName('target').setDescription('Người muốn thách đấu').setRequired(true)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const challenger = interaction.user;
    const target     = interaction.options.getUser('target');

    // ── Validate ────────────────────────────────────────────────────────
    if (target.id === challenger.id) {
      return interaction.editReply({ content: '❌ Bạn không thể tự đấu với chính mình!' });
    }
    if (target.bot) {
      return interaction.editReply({ content: '❌ Không thể thách đấu bot!' });
    }

    // Kiểm tra đang trong duel chưa
    const { data: existingDuel } = await db
      .from('duel_sessions')
      .select('id')
      .or(`challenger_id.eq.${challenger.id},target_id.eq.${challenger.id}`)
      .eq('status', 'active')
      .maybeSingle();

    if (existingDuel) {
      return interaction.editReply({ content: '⚔️ Bạn đang trong một trận đấu khác!' });
    }

    // Lấy data cả 2
    const [chalPlayer, targetPlayer] = await Promise.all([
      getPlayer(challenger.id),
      getPlayer(target.id),
    ]);

    if (!chalPlayer) {
      return interaction.editReply({ content: '❌ Bạn chưa có nhân vật! Dùng `/fight` để tạo.' });
    }
    if (!targetPlayer) {
      return interaction.editReply({
        content: `❌ **${target.username}** chưa có nhân vật! Họ cần dùng \`/fight\` trước.`,
      });
    }
    if (chalPlayer.hp <= 10) {
      return interaction.editReply({ content: `❤️ HP quá thấp! Hãy \`/heal\` trước khi duel.` });
    }

    // ── Gửi lời thách đấu ────────────────────────────────────────────────
    const challengeEmbed = new EmbedBuilder()
      .setTitle('⚔️ Lời Thách Đấu!')
      .setColor(0xe74c3c)
      .setDescription(
        `**${challenger.username}** (Lv.${chalPlayer.level}) thách đấu **${target.username}** (Lv.${targetPlayer.level})!\n\n` +
        `<@${target.id}> có muốn chấp nhận không?`
      )
      .addFields(
        {
          name: `⚔️ ${challenger.username}`,
          value: `HP: ${chalPlayer.hp}/${chalPlayer.max_hp}\nATK: ${chalPlayer.attack} | DEF: ${chalPlayer.defense}`,
          inline: true,
        },
        { name: 'VS', value: '⚡', inline: true },
        {
          name: `⚔️ ${target.username}`,
          value: `HP: ${targetPlayer.hp}/${targetPlayer.max_hp}\nATK: ${targetPlayer.attack} | DEF: ${targetPlayer.defense}`,
          inline: true,
        },
      )
      .setFooter({ text: `Hết hạn sau 60 giây` });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`duel_accept_${challenger.id}_${target.id}`)
        .setLabel('✅ Chấp nhận')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`duel_decline_${challenger.id}_${target.id}`)
        .setLabel('❌ Từ chối')
        .setStyle(ButtonStyle.Danger),
    );

    const msg = await interaction.editReply({ embeds: [challengeEmbed], components: [row] });

    // Auto-expire sau 60s
    setTimeout(async () => {
      // Kiểm tra duel có bị accept chưa
      const { data: session } = await db
        .from('duel_sessions')
        .select('status')
        .eq('challenger_id', challenger.id)
        .eq('target_id', target.id)
        .maybeSingle();

      if (!session || session.status === 'pending') {
        const expiredEmbed = EmbedBuilder.from(challengeEmbed)
          .setColor(0x95a5a6)
          .setDescription(`Lời thách đấu đã **hết hạn**. ${target.username} không phản hồi.`)
          .setFooter({ text: 'Hết hạn' });

        await interaction.editReply({ embeds: [expiredEmbed], components: [] }).catch(() => {});

        // Cleanup
        await db
          .from('duel_sessions')
          .delete()
          .eq('challenger_id', challenger.id)
          .eq('status', 'pending');
      }
    }, ACCEPT_TIMEOUT_MS);

    // Lưu pending session
    await db.from('duel_sessions').insert({
      challenger_id: challenger.id,
      target_id:     target.id,
      channel_id:    interaction.channelId,
      message_id:    msg.id,
      status:        'pending',
      state: {
        challenger: {
          id:       challenger.id,
          username: challenger.username,
          hp:       chalPlayer.hp,
          max_hp:   chalPlayer.max_hp,
          attack:   chalPlayer.attack,
          defense:  chalPlayer.defense,
          level:    chalPlayer.level,
        },
        target: {
          id:       target.id,
          username: target.username,
          hp:       targetPlayer.hp,
          max_hp:   targetPlayer.max_hp,
          attack:   targetPlayer.attack,
          defense:  targetPlayer.defense,
          level:    targetPlayer.level,
        },
        turn:       'challenger',
        turnNumber: 1,
        log:        [],
        buffs:      { challenger: {}, target: {} },
      },
    });
  },
};
