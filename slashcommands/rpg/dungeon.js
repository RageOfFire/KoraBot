const {
  SlashCommandBuilder, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder,
} = require('discord.js');
const { getPlayer, updatePlayer, addItem } = require('../../util/supabase');
const { supabase }                         = require('../../util/supabase');
const { getDungeon, DUNGEONS }             = require('../../util/dungeonData');

const MAX_MEMBERS    = 4;
const LOBBY_TIMEOUT  = 5 * 60 * 1000; // 5 phút chờ party

module.exports = {
  data: new SlashCommandBuilder()
    .setName('dungeon')
    .setDescription('⚔️ Vào dungeon cùng party!')
    .addSubcommand((s) =>
      s.setName('create')
        .setDescription('🏰 Tạo party dungeon mới')
        .addStringOption((o) =>
          o.setName('type')
            .setDescription('Chọn dungeon (để trống = random)')
            .setRequired(false)
            .addChoices(...DUNGEONS.map((d) => ({ name: d.name, value: d.id })))
        )
    )
    .addSubcommand((s) =>
      s.setName('join')
        .setDescription('🚪 Vào party dungeon của người khác')
    )
    .addSubcommand((s) =>
      s.setName('leave')
        .setDescription('🚶 Rời party (chưa bắt đầu)')
    ),

  async execute(interaction) {
    const sub    = interaction.options.getSubcommand();
    const userId = interaction.user.id;

    if (sub === 'create') return handleCreate(interaction, userId);
    if (sub === 'join')   return handleJoin(interaction, userId);
    if (sub === 'leave')  return handleLeave(interaction, userId);
  },
};

// ── CREATE ────────────────────────────────────────────────────────────────────

async function handleCreate(interaction, userId) {
  await interaction.deferReply();

  const player = await getPlayer(userId);
  if (!player) return interaction.editReply({ content: '❌ Bạn chưa có nhân vật!' });
  if (player.hp <= 0) return interaction.editReply({ content: '💀 HP = 0! Hãy `/heal` trước.' });

  // Kiểm tra đã trong session chưa
  const existing = await getActiveMember(userId);
  if (existing) return interaction.editReply({ content: '❌ Bạn đang trong một dungeon party rồi!' });

  const dungeonId = interaction.options.getString('type');
  const dungeon   = getDungeon(dungeonId);

  // Tạo session
  const { data: session } = await supabase
    .from('dungeon_sessions')
    .insert({
      leader_id:  userId,
      channel_id: interaction.channelId,
      status:     'waiting',
      state:      { dungeonId: dungeon.id },
    })
    .select()
    .single();

  // Thêm leader vào members
  await supabase.from('dungeon_members').insert({
    session_id: session.id,
    user_id:    userId,
    username:   interaction.user.username,
    hp:         player.hp,
    max_hp:     player.max_hp,
    attack:     player.attack + (player.equip_weapon ? getEquipBonus(player, 'attack') : 0),
    defense:    player.defense + (player.equip_armor ? getEquipBonus(player, 'defense') : 0),
  });

  const embed = await buildLobbyEmbed(session.id, dungeon);
  const row   = buildLobbyButtons(session.id, true);
  const msg   = await interaction.editReply({ embeds: [embed], components: [row] });

  // Lưu message_id
  await supabase.from('dungeon_sessions').update({ message_id: msg.id }).eq('id', session.id);

  // Auto-cancel sau 5 phút nếu chưa start
  setTimeout(async () => {
    const { data: s } = await supabase
      .from('dungeon_sessions').select('status').eq('id', session.id).maybeSingle();
    if (s?.status === 'waiting') {
      await supabase.from('dungeon_sessions').delete().eq('id', session.id);
      await interaction.editReply({
        embeds: [new EmbedBuilder().setColor(0x95a5a6).setTitle('⏰ Party đã hết thời gian chờ!').setDescription('Không đủ người — dungeon bị huỷ.')],
        components: [],
      }).catch(() => {});
    }
  }, LOBBY_TIMEOUT);
}

// ── JOIN ──────────────────────────────────────────────────────────────────────

async function handleJoin(interaction, userId) {
  await interaction.deferReply({ ephemeral: true });

  const player = await getPlayer(userId);
  if (!player) return interaction.editReply({ content: '❌ Bạn chưa có nhân vật!' });
  if (player.hp <= 0) return interaction.editReply({ content: '💀 HP = 0! Hãy `/heal` trước.' });

  const existing = await getActiveMember(userId);
  if (existing) return interaction.editReply({ content: '❌ Bạn đang trong một dungeon party rồi!' });

  // Tìm session đang chờ trong channel này
  const { data: session } = await supabase
    .from('dungeon_sessions')
    .select('*')
    .eq('channel_id', interaction.channelId)
    .eq('status', 'waiting')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!session) {
    return interaction.editReply({ content: '❌ Không có party nào đang chờ trong channel này!\nDùng `/dungeon create` để tạo party mới.' });
  }

  // Kiểm tra số lượng
  const { data: members } = await supabase
    .from('dungeon_members').select('user_id').eq('session_id', session.id);

  if (members.length >= MAX_MEMBERS) {
    return interaction.editReply({ content: `❌ Party đã đủ ${MAX_MEMBERS} người!` });
  }

  // Thêm vào party
  await supabase.from('dungeon_members').insert({
    session_id: session.id,
    user_id:    userId,
    username:   interaction.user.username,
    hp:         player.hp,
    max_hp:     player.max_hp,
    attack:     player.attack + (player.equip_weapon ? getEquipBonus(player, 'attack') : 0),
    defense:    player.defense + (player.equip_armor ? getEquipBonus(player, 'defense') : 0),
  });

  await interaction.editReply({ content: `✅ Đã vào party dungeon! Chờ leader start nhé.` });

  // Refresh lobby embed
  const dungeon = getDungeon(session.state?.dungeonId);
  const embed   = await buildLobbyEmbed(session.id, dungeon);
  const row     = buildLobbyButtons(session.id, session.leader_id === userId);

  try {
    const ch  = await interaction.client.channels.fetch(session.channel_id);
    const msg = await ch.messages.fetch(session.message_id);
    await msg.edit({ embeds: [embed], components: [row] });
  } catch (e) { /* silent */ }
}

// ── LEAVE ─────────────────────────────────────────────────────────────────────

async function handleLeave(interaction, userId) {
  await interaction.deferReply({ ephemeral: true });

  const memberInfo = await getActiveMember(userId);
  if (!memberInfo) return interaction.editReply({ content: '❌ Bạn không trong party nào!' });

  const { data: session } = await supabase
    .from('dungeon_sessions').select('*').eq('id', memberInfo.session_id).maybeSingle();

  if (session?.status !== 'waiting') {
    return interaction.editReply({ content: '❌ Dungeon đã bắt đầu, không thể rời!' });
  }

  await supabase.from('dungeon_members').delete()
    .eq('session_id', session.id).eq('user_id', userId);

  // Nếu là leader → chuyển cho người tiếp theo hoặc xóa session
  if (session.leader_id === userId) {
    const { data: remaining } = await supabase
      .from('dungeon_members').select('user_id').eq('session_id', session.id);

    if (!remaining?.length) {
      await supabase.from('dungeon_sessions').delete().eq('id', session.id);
    } else {
      await supabase.from('dungeon_sessions')
        .update({ leader_id: remaining[0].user_id }).eq('id', session.id);
    }
  }

  await interaction.editReply({ content: '✅ Đã rời party!' });

  // Refresh lobby
  const dungeon = getDungeon(session.state?.dungeonId);
  const embed   = await buildLobbyEmbed(session.id, dungeon);
  const { data: newSession } = await supabase
    .from('dungeon_sessions').select('*').eq('id', session.id).maybeSingle();

  if (newSession) {
    try {
      const ch  = await interaction.client.channels.fetch(session.channel_id);
      const msg = await ch.messages.fetch(session.message_id);
      await msg.edit({ embeds: [embed], components: [buildLobbyButtons(session.id, false)] });
    } catch (e) { /* silent */ }
  }
}

// ── Lobby embed ───────────────────────────────────────────────────────────────

async function buildLobbyEmbed(sessionId, dungeon) {
  const { data: members } = await supabase
    .from('dungeon_members').select('*').eq('session_id', sessionId);

  const memberList = (members ?? []).map((m, i) =>
    `${i === 0 ? '👑' : '⚔️'} **${m.username}** — HP: ${m.hp}/${m.max_hp} | ATK: ${m.attack} | DEF: ${m.defense}`
  ).join('\n');

  return new EmbedBuilder()
    .setTitle(`${dungeon.emoji ?? '⚔️'} ${dungeon.name} — Lobby`)
    .setColor(dungeon.color)
    .setDescription(dungeon.desc)
    .addFields(
      { name: `👥 Party (${(members ?? []).length}/${MAX_MEMBERS})`, value: memberList || '_Chưa có ai_' },
      { name: '📋 Dungeon', value: `3 phòng quái + Boss **${dungeon.boss.name}**` },
    )
    .setFooter({ text: 'Leader bấm Start khi sẵn sàng! Tối thiểu 2 người.' });
}

function buildLobbyButtons(sessionId, isLeader) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`dungeon_join_${sessionId}`)
      .setLabel('🚪 Tham gia')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`dungeon_start_${sessionId}`)
      .setLabel('⚔️ Bắt đầu!')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`dungeon_leave_${sessionId}`)
      .setLabel('🚶 Rời party')
      .setStyle(ButtonStyle.Danger),
  );
  return row;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function getActiveMember(userId) {
  const { data } = await supabase
    .from('dungeon_members')
    .select('session_id')
    .eq('user_id', userId)
    .maybeSingle();
  return data;
}

function getEquipBonus(player, stat) {
  const { EQUIPMENT } = require('../../util/equipment');
  let bonus = 0;
  if (player.equip_weapon    && EQUIPMENT[player.equip_weapon])    bonus += EQUIPMENT[player.equip_weapon].stat_bonus[stat]    ?? 0;
  if (player.equip_armor     && EQUIPMENT[player.equip_armor])     bonus += EQUIPMENT[player.equip_armor].stat_bonus[stat]     ?? 0;
  if (player.equip_accessory && EQUIPMENT[player.equip_accessory]) bonus += EQUIPMENT[player.equip_accessory].stat_bonus[stat] ?? 0;
  return bonus;
}

module.exports.getActiveMember = getActiveMember;
module.exports.buildLobbyEmbed = buildLobbyEmbed;
module.exports.buildLobbyButtons = buildLobbyButtons;
