/**
 * GUILD BUTTON HANDLER
 * guild_accept_<guildId>_<userId>
 * guild_decline_<guildId>_<userId>
 */

const { EmbedBuilder }                       = require('discord.js');
const { supabase, updatePlayer, getPlayer }  = require('../util/supabase');
const { safeDefer }                          = require('../util/safeDefer');
const { getGuild, getGuildMembers, getGuildLevel } = require('../util/guildManager');

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('guild_accept_') &&
        !interaction.customId.startsWith('guild_decline_')) return;

    const parts   = interaction.customId.split('_');
    const action  = parts[1];                      // accept | decline
    const guildId = parseInt(parts[2], 10);
    const tarId   = parts[3];

    // Chỉ người được invite mới bấm được
    if (interaction.user.id !== tarId) {
      return interaction.reply({ content: '❌ Đây không phải lời mời của bạn!', ephemeral: true });
    }

    const ok = await safeDefer(interaction, { update: true }); if (!ok) return;

    // Kiểm tra invite còn hiệu lực không
    const { data: invite } = await supabase
      .from('guild_invites')
      .select('*')
      .eq('guild_id', guildId)
      .eq('user_id', tarId)
      .maybeSingle();

    if (!invite) {
      return interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x95a5a6).setDescription('❌ Lời mời đã hết hạn hoặc bị thu hồi!')],
        components: [],
      });
    }

    if (new Date(invite.expires_at) < new Date()) {
      await supabase.from('guild_invites').delete().eq('id', invite.id);
      return interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x95a5a6).setDescription('❌ Lời mời đã hết hạn!')],
        components: [],
      });
    }

    // Xoá invite dù accept hay decline
    await supabase.from('guild_invites').delete().eq('id', invite.id);

    if (action === 'decline') {
      return interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x95a5a6).setDescription('❌ Đã từ chối lời mời guild.')],
        components: [],
      });
    }

    // ── ACCEPT ────────────────────────────────────────────────────────────────
    const guild = await getGuild(guildId);
    if (!guild) {
      return interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0xe74c3c).setDescription('❌ Guild không còn tồn tại!')],
        components: [],
      });
    }

    // Kiểm tra max members
    const members = await getGuildMembers(guildId);
    const lvlInfo = getGuildLevel(guild.exp);
    if (members.length >= lvlInfo.maxMembers) {
      return interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0xe74c3c).setDescription(`❌ Guild đã đầy (${members.length}/${lvlInfo.maxMembers})!`)],
        components: [],
      });
    }

    // Kiểm tra đã có guild chưa
    const { data: existingMember } = await supabase
      .from('guild_members')
      .select('guild_id')
      .eq('user_id', tarId)
      .maybeSingle();

    if (existingMember) {
      return interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0xe74c3c).setDescription('❌ Bạn đã có guild rồi!')],
        components: [],
      });
    }

    // Thêm vào guild
    await supabase.from('guild_members').insert({
      guild_id: guildId,
      user_id:  tarId,
      username: interaction.user.username,
      role:     'member',
    });
    await updatePlayer(tarId, { guild_id: guildId });

    return interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setTitle('🏰 Tham Gia Guild!')
          .setColor(0xf1c40f)
          .setDescription(
            `✅ Chào mừng bạn đến với **[${guild.tag}] ${guild.name}**!\n\n` +
            `⚡ Buff hiện tại:\n` +
            `⚔️ ATK +${guild.buff_atk} | 🛡️ DEF +${guild.buff_def} | ✨ EXP x${guild.buff_exp.toFixed(2)}\n\n` +
            `Dùng \`/guild info\` để xem thông tin guild.`
          ),
      ],
      components: [],
    });
  },
};
