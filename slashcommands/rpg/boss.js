const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { getActiveBoss, spawnBoss, BOSS_POOL, scheduleBossExpiry } = require('../../util/bossManager');
const { buildBossEmbed, buildBossButtons }     = require('../../util/bossEmbed');
const { supabase }                             = require('../../util/supabase');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('boss')
    .setDescription('👹 Quản lý Boss Raid')
    .addSubcommand((sub) =>
      sub
        .setName('spawn')
        .setDescription('👹 [Admin] Spawn boss ngay lập tức')
        .addStringOption((opt) =>
          opt
            .setName('name')
            .setDescription('Tên boss muốn spawn (để trống = random)')
            .setRequired(false)
            .addChoices(...BOSS_POOL.map((b) => ({ name: `${b.emoji} ${b.name}`, value: b.name })))
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('status')
        .setDescription('📊 Xem trạng thái boss hiện tại')
    )
    .addSubcommand((sub) =>
      sub
        .setName('setchannel')
        .setDescription('📢 [Admin] Đặt channel announce boss')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Channel để announce boss').setRequired(true)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();

    // ── /boss setchannel ──────────────────────────────────────────────────
    if (sub === 'setchannel') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Chỉ Admin mới dùng được lệnh này!', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });

      const channel = interaction.options.getChannel('channel');
      await supabase
        .from('bot_config')
        .upsert({ key: 'boss_channel_id', value: channel.id }, { onConflict: 'key' });

      return interaction.editReply({
        content: `✅ Boss sẽ announce vào ${channel}!\n💡 Auto-spawn mỗi **6 tiếng** (bot cần restart để áp dụng).`,
      });
    }

    // ── /boss status ──────────────────────────────────────────────────────
    if (sub === 'status') {
      await interaction.deferReply();
      const boss = await getActiveBoss();

      if (!boss) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setTitle('😴 Không có Boss nào đang hoạt động')
              .setColor(0x95a5a6)
              .setDescription('Chờ boss tiếp theo xuất hiện hoặc admin dùng `/boss spawn`!'),
          ],
        });
      }

      const { data: participants } = await supabase
        .from('boss_participants')
        .select('*')
        .eq('boss_id', boss.id)
        .order('damage', { ascending: false });

      return interaction.editReply({
        embeds:     [buildBossEmbed(boss, participants ?? [])],
        components: [buildBossButtons(boss.id)],
      });
    }

    // ── /boss spawn ───────────────────────────────────────────────────────
    if (sub === 'spawn') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Chỉ Admin mới dùng được lệnh này!', ephemeral: true });
      }
      await interaction.deferReply();

      const bossName    = interaction.options.getString('name');
      const specificBoss = bossName ? BOSS_POOL.find((b) => b.name === bossName) : null;

      // Lấy boss channel
      const { data: channelCfg } = await supabase
        .from('bot_config')
        .select('value')
        .eq('key', 'boss_channel_id')
        .maybeSingle();

      const channelId = channelCfg?.value ?? interaction.channelId;
      const { boss, flavor, error } = await spawnBoss(channelId, specificBoss);

      if (error) {
        return interaction.editReply({ content: `❌ ${error}` });
      }

      // Announce vào boss channel
      let announceMsg;
      try {
        const ch = await interaction.client.channels.fetch(channelId);
        announceMsg = await ch.send({
          content:    `@everyone\n${flavor}`,
          embeds:     [buildBossEmbed(boss, [])],
          components: [buildBossButtons(boss.id)],
        });

        await supabase
          .from('boss_events')
          .update({ message_id: announceMsg.id })
          .eq('id', boss.id);

        // Schedule boss tự hết sau 6 tiếng
        scheduleBossExpiry(interaction.client, { ...boss, message_id: announceMsg.id }, 6 * 60 * 60 * 1000);
      } catch (e) {
        console.error('[Boss] Announce error:', e.message);
      }

      const replyText = channelId !== interaction.channelId
        ? `✅ **${boss.emoji} ${boss.name}** đã được spawn vào <#${channelId}>!`
        : `✅ Boss đã spawn!`;

      return interaction.editReply({ content: replyText });
    }
  },
};
