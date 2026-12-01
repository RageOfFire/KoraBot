const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
} = require('discord.js');
const { supabase, getPlayer, updatePlayer } = require('../../util/supabase');
const {
  getGuild, getGuildByName, getGuildMembers,
  getPlayerGuild, getGuildLevel, getNextLevel, addGuildExp,
  scheduleGuildBuffReset,
} = require('../../util/guildManager');

const GUILD_CREATE_COST = 500; // gold để lập guild

module.exports = {
  data: new SlashCommandBuilder()
    .setName('guild')
    .setDescription('🏰 Hệ thống Guild')
    .addSubcommand((s) =>
      s.setName('create')
        .setDescription('🏰 Lập guild mới (500 Gold)')
        .addStringOption((o) => o.setName('name').setDescription('Tên guild (tối đa 20 ký tự)').setRequired(true).setMaxLength(20))
        .addStringOption((o) => o.setName('tag').setDescription('Tag guild (2-5 ký tự, VD: FIRE)').setRequired(true).setMaxLength(5).setMinLength(2))
    )
    .addSubcommand((s) =>
      s.setName('info')
        .setDescription('📊 Xem thông tin guild')
        .addStringOption((o) => o.setName('name').setDescription('Tên guild (để trống = guild của bạn)').setRequired(false))
    )
    .addSubcommand((s) =>
      s.setName('invite')
        .setDescription('📨 Mời người chơi vào guild')
        .addUserOption((o) => o.setName('user').setDescription('Người muốn mời').setRequired(true))
    )
    .addSubcommand((s) =>
      s.setName('leave')
        .setDescription('🚪 Rời khỏi guild')
    )
    .addSubcommand((s) =>
      s.setName('kick')
        .setDescription('👢 Đuổi thành viên (Owner/Officer)')
        .addUserOption((o) => o.setName('user').setDescription('Người muốn kick').setRequired(true))
    )
    .addSubcommand((s) =>
      s.setName('deposit')
        .setDescription('💰 Góp gold vào quỹ guild')
        .addIntegerOption((o) => o.setName('amount').setDescription('Số gold muốn góp').setRequired(true).setMinValue(1))
    )
    .addSubcommand((s) =>
      s.setName('buff')
        .setDescription('⚡ Kích hoạt buff cho guild (tốn gold ngân quỹ)')
        .addStringOption((o) =>
          o.setName('type')
            .setDescription('Loại buff')
            .setRequired(true)
            .addChoices(
              { name: '⚔️ ATK +5 (200 Gold, 1 giờ)', value: 'atk' },
              { name: '🛡️ DEF +3 (150 Gold, 1 giờ)', value: 'def' },
              { name: '✨ EXP +20% (300 Gold, 1 giờ)', value: 'exp' },
            )
        )
    ),

  async execute(interaction) {
    const sub    = interaction.options.getSubcommand();
    const userId = interaction.user.id;

    // ── CREATE ────────────────────────────────────────────────────────────────
    if (sub === 'create') {
      await interaction.deferReply({ ephemeral: true });

      const player = await getPlayer(userId);
      if (!player) return interaction.editReply({ content: '❌ Bạn chưa có nhân vật!' });

      // Kiểm tra đã có guild chưa
      const existingGuild = await getPlayerGuild(userId);
      if (existingGuild) {
        return interaction.editReply({ content: `❌ Bạn đã là thành viên của **[${existingGuild.tag}] ${existingGuild.name}** rồi!` });
      }

      if (player.gold < GUILD_CREATE_COST) {
        return interaction.editReply({ content: `❌ Cần **${GUILD_CREATE_COST} Gold** để lập guild! Bạn có **${player.gold} Gold**.` });
      }

      const name = interaction.options.getString('name').trim();
      const tag  = interaction.options.getString('tag').trim().toUpperCase();

      // Kiểm tra tên/tag trùng
      const { data: nameCheck } = await supabase.from('guilds').select('id').eq('name', name).maybeSingle();
      if (nameCheck) return interaction.editReply({ content: `❌ Tên **${name}** đã tồn tại!` });

      const { data: tagCheck } = await supabase.from('guilds').select('id').eq('tag', tag).maybeSingle();
      if (tagCheck) return interaction.editReply({ content: `❌ Tag **[${tag}]** đã tồn tại!` });

      // Tạo guild
      const { data: guild, error } = await supabase
        .from('guilds')
        .insert({ name, tag, owner_id: userId })
        .select()
        .single();

      if (error) return interaction.editReply({ content: `❌ Lỗi tạo guild: ${error.message}` });

      // Thêm owner vào members
      await supabase.from('guild_members').insert({
        guild_id: guild.id,
        user_id:  userId,
        username: interaction.user.username,
        role:     'owner',
      });

      // Trừ gold + gán guild_id
      await updatePlayer(userId, {
        gold:     player.gold - GUILD_CREATE_COST,
        guild_id: guild.id,
      });

      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('🏰 Guild Đã Được Thành Lập!')
            .setColor(0xf1c40f)
            .setDescription(`**[${tag}] ${name}** đã ra đời!\nMời thành viên bằng \`/guild invite @user\``)
            .addFields(
              { name: '👑 Owner', value: interaction.user.username, inline: true },
              { name: '💰 Chi phí', value: `-${GUILD_CREATE_COST} Gold`, inline: true },
            ),
        ],
      });
    }

    // ── INFO ──────────────────────────────────────────────────────────────────
    if (sub === 'info') {
      await interaction.deferReply();

      const nameOpt = interaction.options.getString('name');
      let guild;

      if (nameOpt) {
        guild = await getGuildByName(nameOpt);
        if (!guild) return interaction.editReply({ content: `❌ Không tìm thấy guild **${nameOpt}**!` });
      } else {
        guild = await getPlayerGuild(userId);
        if (!guild) return interaction.editReply({ content: '❌ Bạn chưa có guild! Dùng `/guild create` hoặc được invite.' });
      }

      const members    = await getGuildMembers(guild.id);
      const lvlInfo    = getGuildLevel(guild.exp);
      const nextLvl    = getNextLevel(guild.level);
      const expNeeded  = nextLvl ? nextLvl.expNeeded - guild.exp : 0;

      const roleIcon   = { owner: '👑', officer: '⚔️', member: '👤' };
      const memberList = members
        .slice(0, 10)
        .map((m) => `${roleIcon[m.role] ?? '👤'} **${m.username}**`)
        .join('\n');

      const buffText = [
        guild.buff_atk > 0 ? `⚔️ ATK +${guild.buff_atk}` : null,
        guild.buff_def > 0 ? `🛡️ DEF +${guild.buff_def}` : null,
        guild.buff_exp > 1 ? `✨ EXP x${guild.buff_exp.toFixed(2)}` : null,
      ].filter(Boolean).join(' | ') || '_Không có buff đặc biệt_';

      const embed = new EmbedBuilder()
        .setTitle(`🏰 [${guild.tag}] ${guild.name}`)
        .setColor(0xf1c40f)
        .addFields(
          { name: '📊 Cấp độ Guild', value: `**Lv.${guild.level}**${nextLvl ? ` (còn ${expNeeded} EXP lên Lv.${guild.level + 1})` : ' (MAX)'}`, inline: false },
          { name: '💰 Ngân Quỹ',     value: `**${guild.bank.toLocaleString()} Gold**`, inline: true },
          { name: '👥 Thành Viên',   value: `**${members.length}** / ${lvlInfo.maxMembers}`, inline: true },
          { name: '⚡ Guild Buff',   value: buffText, inline: false },
          { name: `👥 Danh Sách${members.length > 10 ? ` (${members.length} người, hiển thị 10)` : ''}`, value: memberList || '_Trống_', inline: false },
        )
        .setFooter({ text: `Owner: ${members.find((m) => m.role === 'owner')?.username ?? '?'}` });

      return interaction.editReply({ embeds: [embed] });
    }

    // ── INVITE ────────────────────────────────────────────────────────────────
    if (sub === 'invite') {
      await interaction.deferReply({ ephemeral: true });

      const target = interaction.options.getUser('user');
      if (target.id === userId) return interaction.editReply({ content: '❌ Không mời chính mình!' });
      if (target.bot)           return interaction.editReply({ content: '❌ Không mời bot!' });

      const guild = await getPlayerGuild(userId);
      if (!guild) return interaction.editReply({ content: '❌ Bạn chưa có guild!' });

      // Kiểm tra role
      const { data: myMember } = await supabase
        .from('guild_members')
        .select('role')
        .eq('guild_id', guild.id)
        .eq('user_id', userId)
        .maybeSingle();

      if (!['owner', 'officer'].includes(myMember?.role)) {
        return interaction.editReply({ content: '❌ Chỉ Owner/Officer mới có thể mời thành viên!' });
      }

      // Kiểm tra target đã có guild chưa
      const targetGuild = await getPlayerGuild(target.id);
      if (targetGuild) {
        return interaction.editReply({ content: `❌ **${target.username}** đã có guild rồi!` });
      }

      // Kiểm tra max members
      const members = await getGuildMembers(guild.id);
      const lvlInfo = getGuildLevel(guild.exp);
      if (members.length >= lvlInfo.maxMembers) {
        return interaction.editReply({ content: `❌ Guild đã đầy! (${members.length}/${lvlInfo.maxMembers})\nNâng cấp guild để mở slot.` });
      }

      // Tạo invite
      const { error } = await supabase
        .from('guild_invites')
        .upsert(
          { guild_id: guild.id, user_id: target.id, invited_by: userId },
          { onConflict: 'guild_id,user_id' }
        );

      if (error) return interaction.editReply({ content: `❌ Lỗi: ${error.message}` });

      // Gửi DM cho target
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`guild_accept_${guild.id}_${target.id}`)
          .setLabel('✅ Chấp nhận')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`guild_decline_${guild.id}_${target.id}`)
          .setLabel('❌ Từ chối')
          .setStyle(ButtonStyle.Danger),
      );

      try {
        await target.send({
          embeds: [
            new EmbedBuilder()
              .setTitle('📨 Lời Mời Guild!')
              .setColor(0xf1c40f)
              .setDescription(
                `**${interaction.user.username}** mời bạn vào guild **[${guild.tag}] ${guild.name}**!\n\n` +
                `⚡ **Buff:** ATK+${guild.buff_atk} | DEF+${guild.buff_def} | EXP x${guild.buff_exp.toFixed(2)}\n` +
                `💰 **Ngân quỹ:** ${guild.bank.toLocaleString()} Gold\n\n` +
                `Lời mời hết hạn sau **10 phút**.`
              ),
          ],
          components: [row],
        });
        return interaction.editReply({ content: `✅ Đã gửi lời mời đến **${target.username}**!` });
      } catch {
        // DM bị chặn → gửi trong channel
        await interaction.editReply({ content: `⚠️ Không thể DM **${target.username}**, gửi lời mời tại đây:` });
        await interaction.followUp({
          content: `<@${target.id}>`,
          embeds: [
            new EmbedBuilder()
              .setTitle('📨 Lời Mời Guild!')
              .setColor(0xf1c40f)
              .setDescription(
                `**${interaction.user.username}** mời bạn vào guild **[${guild.tag}] ${guild.name}**!\n` +
                `Lời mời hết hạn sau 10 phút.`
              ),
          ],
          components: [row],
        });
      }
    }

    // ── DEPOSIT ───────────────────────────────────────────────────────────────
    if (sub === 'deposit') {
      await interaction.deferReply({ ephemeral: true });

      const amount = interaction.options.getInteger('amount');
      const player = await getPlayer(userId);
      if (!player) return interaction.editReply({ content: '❌ Không tìm thấy nhân vật!' });

      const guild = await getPlayerGuild(userId);
      if (!guild) return interaction.editReply({ content: '❌ Bạn chưa có guild!' });

      if (player.gold < amount) {
        return interaction.editReply({ content: `❌ Không đủ gold! Bạn có **${player.gold}** nhưng muốn góp **${amount}**.` });
      }

      await updatePlayer(userId, { gold: player.gold - amount });
      await supabase
        .from('guilds')
        .update({ bank: guild.bank + amount })
        .eq('id', guild.id);

      // Cộng EXP guild
      const result = await addGuildExp(guild.id, Math.floor(amount / 10));

      let reply = `✅ Đã góp **${amount} Gold** vào ngân quỹ **[${guild.tag}] ${guild.name}**!\n💰 Ngân quỹ: **${(guild.bank + amount).toLocaleString()} Gold**`;
      if (result?.levelUp) reply += `\n\n🎉 **GUILD LEVEL UP! → Lv.${result.newLevel}**\n+${result.levelInfo.buffAtk} ATK | +${result.levelInfo.buffDef} DEF | EXP x${result.levelInfo.buffExp.toFixed(2)}`;

      return interaction.editReply({ content: reply });
    }

    // ── BUFF ──────────────────────────────────────────────────────────────────
    if (sub === 'buff') {
      await interaction.deferReply({ ephemeral: true });

      const guild = await getPlayerGuild(userId);
      if (!guild) return interaction.editReply({ content: '❌ Bạn chưa có guild!' });

      const { data: myMember } = await supabase
        .from('guild_members')
        .select('role')
        .eq('guild_id', guild.id)
        .eq('user_id', userId)
        .maybeSingle();

      if (!['owner', 'officer'].includes(myMember?.role)) {
        return interaction.editReply({ content: '❌ Chỉ Owner/Officer mới có thể kích hoạt buff!' });
      }

      const buffType = interaction.options.getString('type');
      const buffCosts = { atk: 200, def: 150, exp: 300 };
      const cost      = buffCosts[buffType];

      if (guild.bank < cost) {
        return interaction.editReply({
          content: `❌ Ngân quỹ không đủ! Cần **${cost} Gold** nhưng chỉ có **${guild.bank} Gold**.`,
        });
      }

      // Trừ ngân quỹ + áp dụng buff (stack lên buff guild base)
      const lvlInfo   = getGuildLevel(guild.exp);
      const updates   = { bank: guild.bank - cost };
      let buffMsg     = '';

      if (buffType === 'atk') {
        updates.buff_atk = lvlInfo.buffAtk + 5;
        buffMsg = '⚔️ ATK +5 cho cả guild trong 1 giờ!';
      } else if (buffType === 'def') {
        updates.buff_def = lvlInfo.buffDef + 3;
        buffMsg = '🛡️ DEF +3 cho cả guild trong 1 giờ!';
      } else if (buffType === 'exp') {
        updates.buff_exp = lvlInfo.buffExp + 0.2;
        buffMsg = '✨ EXP +20% cho cả guild trong 1 giờ!';
      }

      // Lưu thời điểm hết hạn buff vào DB — restart-safe
      updates.buff_expires_at = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      await supabase.from('guilds').update(updates).eq('id', guild.id);

      // Schedule reset (in-memory backup, rescheduleGuildBuffs() lo phần restart)
      scheduleGuildBuffReset(guild.id, lvlInfo, 60 * 60 * 1000);

      return interaction.editReply({
        content: `✅ **${buffMsg}**\n💰 Ngân quỹ còn: **${(guild.bank - cost).toLocaleString()} Gold**`,
      });
    }

    // ── LEAVE ─────────────────────────────────────────────────────────────────
    if (sub === 'leave') {
      await interaction.deferReply({ ephemeral: true });

      const guild = await getPlayerGuild(userId);
      if (!guild) return interaction.editReply({ content: '❌ Bạn chưa có guild!' });

      if (guild.owner_id === userId) {
        return interaction.editReply({ content: '❌ Owner không thể rời guild! Hãy chuyển ownership hoặc giải tán guild.' });
      }

      await supabase.from('guild_members').delete().eq('user_id', userId);
      await updatePlayer(userId, { guild_id: null });

      return interaction.editReply({ content: `✅ Bạn đã rời **[${guild.tag}] ${guild.name}**.` });
    }

    // ── KICK ──────────────────────────────────────────────────────────────────
    if (sub === 'kick') {
      await interaction.deferReply({ ephemeral: true });

      const target = interaction.options.getUser('user');
      const guild  = await getPlayerGuild(userId);
      if (!guild) return interaction.editReply({ content: '❌ Bạn chưa có guild!' });

      const { data: myMember } = await supabase
        .from('guild_members').select('role').eq('guild_id', guild.id).eq('user_id', userId).maybeSingle();
      if (!['owner', 'officer'].includes(myMember?.role)) {
        return interaction.editReply({ content: '❌ Chỉ Owner/Officer mới có thể kick!' });
      }

      const { data: targetMember } = await supabase
        .from('guild_members').select('role').eq('guild_id', guild.id).eq('user_id', target.id).maybeSingle();
      if (!targetMember) return interaction.editReply({ content: `❌ **${target.username}** không có trong guild!` });
      if (targetMember.role === 'owner') return interaction.editReply({ content: '❌ Không thể kick Owner!' });

      await supabase.from('guild_members').delete().eq('user_id', target.id);
      await updatePlayer(target.id, { guild_id: null });

      return interaction.editReply({ content: `✅ Đã kick **${target.username}** khỏi guild.` });
    }
  },
};
