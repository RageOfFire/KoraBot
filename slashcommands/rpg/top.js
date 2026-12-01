const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { supabase } = require('../../util/supabase');

const PAGE_SIZE = 10;

const RANK_MEDALS = ['🥇', '🥈', '🥉'];
const RANK_EMOJI  = (i) => RANK_MEDALS[i] ?? `**#${i + 1}**`;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('top')
    .setDescription('🏆 Bảng xếp hạng người chơi')
    .addStringOption((opt) =>
      opt
        .setName('sort')
        .setDescription('Xếp theo tiêu chí nào?')
        .setRequired(false)
        .addChoices(
          { name: '⚔️ Level', value: 'level' },
          { name: '💰 Gold',  value: 'gold'  },
        )
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const sort = interaction.options.getString('sort') ?? 'level';
    await sendLeaderboard(interaction, sort, 0);
  },
};

// ─── Build + send leaderboard ─────────────────────────────────────────────────

async function sendLeaderboard(interaction, sort, page) {
  const sortCol  = sort === 'gold' ? 'gold' : 'level';
  const sortCol2 = sort === 'gold' ? 'level' : 'gold'; // secondary sort

  const from = page * PAGE_SIZE;
  const to   = from + PAGE_SIZE - 1;

  const { data: players, error, count } = await supabase
    .from('players')
    .select('user_id, username, level, exp, gold, exp_needed', { count: 'exact' })
    .order(sortCol,  { ascending: false })
    .order(sortCol2, { ascending: false })
    .range(from, to);

  if (error || !players?.length) {
    return interaction.editReply({ content: '❌ Không có dữ liệu leaderboard!' });
  }

  const totalPages = Math.ceil((count ?? PAGE_SIZE) / PAGE_SIZE);
  const userId     = interaction.user.id;

  // Tìm rank của người gọi lệnh
  const { data: selfRank } = await supabase
    .rpc('get_player_rank', { p_user_id: userId, p_sort: sortCol })
    .single();

  // Build rows
  const rows = players.map((p, i) => {
    const rank    = from + i;
    const medal   = RANK_EMOJI(rank);
    const you     = p.user_id === userId ? ' ← bạn' : '';
    const value   = sort === 'gold'
      ? `💰 ${p.gold.toLocaleString()} gold`
      : `⚔️ Lv.${p.level} · ${p.exp}/${p.exp_needed} EXP`;

    return `${medal} **${p.username}**${you}\n> ${value}`;
  });

  const sortLabel = sort === 'gold' ? '💰 Gold' : '⚔️ Level';
  const selfLine  = selfRank
    ? `\n> Rank của bạn: **#${selfRank.rank}**`
    : '';

  const embed = new EmbedBuilder()
    .setTitle(`🏆 Bảng Xếp Hạng — ${sortLabel}`)
    .setColor(0xf1c40f)
    .setDescription(rows.join('\n\n') + selfLine)
    .setFooter({ text: `Trang ${page + 1}/${totalPages} · ${count} người chơi` })
    .setTimestamp();

  // Pagination buttons
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`top_prev_${sort}_${page}`)
      .setLabel('◀ Trước')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page === 0),
    new ButtonBuilder()
      .setCustomId(`top_next_${sort}_${page}`)
      .setLabel('Sau ▶')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page >= totalPages - 1),
    new ButtonBuilder()
      .setCustomId(`top_switch_${sort === 'level' ? 'gold' : 'level'}_0`)
      .setLabel(sort === 'level' ? '💰 Xem theo Gold' : '⚔️ Xem theo Level')
      .setStyle(ButtonStyle.Primary),
  );

  await interaction.editReply({ embeds: [embed], components: [row] });
}

// Export helper cho button handler dùng
module.exports.sendLeaderboard = sendLeaderboard;
