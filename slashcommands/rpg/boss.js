const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { getActiveBoss, spawnBoss, BOSS_POOL, scheduleBossExpiry } = require('../../util/bossManager');
const { buildBossEmbed, buildBossButtons }     = require('../../util/bossEmbed');
const { db }                             = require('../../util/db');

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
        .setName('setchannel')
        .setDescription('📢 [Admin] Đặt channel announce boss')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Channel để announce boss').setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('setpingrole')
        .setDescription('📢 [Admin] Role được ping khi spawn boss')
        .addRoleOption((opt) =>
          opt.setName('role').setDescription('Role cần ping (trống = không ping ai)')
            .setRequired(true)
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
      await db
        .from('bot_config')
        .upsert({ key: 'boss_channel_id', value: channel.id }, { onConflict: 'key' });

      return interaction.editReply({
        content: `✅ Boss sẽ announce vào ${channel}!\n💡 Auto-spawn mỗi **6 tiếng** (bot cần restart để áp dụng).`,
      });
    }

    // ── /boss setpingrole ──────────────────────────────────────────────────
    if (sub === 'setpingrole') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Chỉ Admin mới dùng được lệnh này!', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });

      const role = interaction.options.getRole('role');
      await db
        .from('bot_config')
        .upsert({ key: 'boss_ping_role_id', value: role.id }, { onConflict: 'key' });

      return interaction.editReply({
        content: `✅ Boss khi spawn sẽ ping role ${role}.
📌 Nếu muốn không ping ai, xoá key boss_ping_role_id trong DB hoặc set role trống (chưa hỗ trợ UI).`,
      });
    }

    // ── /boss spawn ───────────────────────────────────────────────────────
    if (sub === 'spawn') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Chỉ Admin mới dùng được lệnh này!', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });

      const bossName    = interaction.options.getString('name');
      const specificBoss = bossName ? BOSS_POOL.find((b) => b.name === bossName) : null;

      // Lấy boss channel
      const { data: channelCfg } = await db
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
        const { data: pingRoleCfg } = await db
          .from('bot_config')
          .select('value')
          .eq('key', 'boss_ping_role_id')
          .maybeSingle();
        const pingRoleId = pingRoleCfg?.value ?? null;
        const ping = pingRoleId ? `<@&${pingRoleId}> ` : '';

        announceMsg = await ch.send({
          content:    `${ping}${flavor}`,
          embeds:     [buildBossEmbed(boss, [])],
          components: [buildBossButtons(boss.id)],
        });
        await announceMsg.pin().catch((e) => console.error('[Boss] Failed to pin announce message:', e?.message ?? e));

        await db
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
