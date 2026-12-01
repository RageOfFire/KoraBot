const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayer, updatePlayer }           = require('../../util/supabase');

const GAMBLE_COOLDOWN = 30_000; // 30 giây

// ── Card definitions ──────────────────────────────────────────────────────────
// Mỗi suit có 4 rank — tổng 16 lá, phân bố xác suất tự nhiên
const CARDS = [
  // [emoji, id, weight] — weight càng cao càng hay ra
  { emoji: '🃏', id: 'joker',   weight: 1  }, // Joker — hiếm nhất
  { emoji: '🂡', id: 'ace',     weight: 4  }, // Ace
  { emoji: '🂮', id: 'king',    weight: 6  }, // King
  { emoji: '🂭', id: 'queen',   weight: 6  }, // Queen
  { emoji: '🂫', id: 'jack',    weight: 8  }, // Jack
  { emoji: '🔟', id: 'ten',     weight: 10 }, // Ten
  { emoji: '9️⃣', id: 'nine',    weight: 10 }, // Nine
  { emoji: '8️⃣', id: 'eight',   weight: 10 }, // Eight
  { emoji: '7️⃣', id: 'seven',   weight: 10 }, // Seven
];

// Multiplier theo kết quả
// match 3 Joker → x10 (jackpot)
// match 3 Ace   → x5
// match 3 khác  → x2.5
// match 2       → x1.5
// no match      → x0 (thua hết)

const TOTAL_WEIGHT = CARDS.reduce((s, c) => s + c.weight, 0);

function drawCard() {
  let r = Math.random() * TOTAL_WEIGHT;
  for (const card of CARDS) {
    r -= card.weight;
    if (r <= 0) return card;
  }
  return CARDS[CARDS.length - 1];
}

function drawHand() {
  return [drawCard(), drawCard(), drawCard()];
}

function calcResult(hand) {
  const [a, b, c] = hand;

  // Match 3
  if (a.id === b.id && b.id === c.id) {
    if (a.id === 'joker') return { type: 'jackpot', label: '🎊 JACKPOT!!!',       multi: 10  };
    if (a.id === 'ace')   return { type: 'triple',  label: '🃏 Triple Ace!',       multi: 5   };
    return                       { type: 'triple',  label: `✨ Triple ${a.emoji}!`, multi: 2.5 };
  }

  // Match 2
  const ids = [a.id, b.id, c.id];
  const counts = {};
  for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
  const hasPair = Object.values(counts).some((v) => v >= 2);
  if (hasPair) {
    const pairId   = Object.entries(counts).find(([, v]) => v >= 2)[0];
    const pairCard = CARDS.find((c) => c.id === pairId);
    return { type: 'pair', label: `👀 Đôi ${pairCard.emoji}!`, multi: 1.5 };
  }

  return { type: 'loss', label: '💸 Trượt tất cả!', multi: 0 };
}

// ── Command ───────────────────────────────────────────────────────────────────
module.exports = {
  data: new SlashCommandBuilder()
    .setName('gamble')
    .setDescription('🎴 Lật 3 lá bài — thắng lớn hoặc mất tất!')
    .addIntegerOption((o) =>
      o.setName('amount')
        .setDescription('Số gold muốn cược (tối thiểu 10)')
        .setRequired(true)
        .setMinValue(10)
    ),

  async execute(interaction) {
    await interaction.deferReply();

    const userId = interaction.user.id;
    const bet    = interaction.options.getInteger('amount');

    const player = await getPlayer(userId);
    if (!player) {
      return interaction.editReply({ content: '❌ Bạn chưa có nhân vật! Dùng `/fight` để tạo.' });
    }

    // Cooldown check
    const lastGamble = player.last_gamble ? new Date(player.last_gamble).getTime() : 0;
    const remaining  = GAMBLE_COOLDOWN - (Date.now() - lastGamble);
    if (remaining > 0) {
      return interaction.editReply({
        content: `⏳ Cooldown! Còn **${Math.ceil(remaining / 1000)}s** nữa mới cược được.`,
      });
    }

    // Đủ gold không
    if (player.gold < bet) {
      return interaction.editReply({
        content: `❌ Không đủ Gold! Bạn có **${player.gold.toLocaleString()}** nhưng muốn cược **${bet.toLocaleString()}**.`,
      });
    }

    // Ghi cooldown ngay
    await updatePlayer(userId, { last_gamble: new Date().toISOString() });

    // Draw hand
    const hand   = drawHand();
    const result = calcResult(hand);
    const winAmt = Math.floor(bet * result.multi);
    const delta  = winAmt - bet;
    const newGold = player.gold + delta;

    // ── Animation: lật từng lá bài ───────────────────────────────────────────
    const HIDDEN = '🂠'; // lá bài úp

    // Frame 1: cả 3 lá úp
    await interaction.editReply({
      embeds: [buildGambleEmbed(player, bet, [HIDDEN, HIDDEN, HIDDEN], null)],
    });
    await sleep(900);

    // Frame 2: lật lá 1
    await interaction.editReply({
      embeds: [buildGambleEmbed(player, bet, [hand[0].emoji, HIDDEN, HIDDEN], null)],
    });
    await sleep(800);

    // Frame 3: lật lá 2
    await interaction.editReply({
      embeds: [buildGambleEmbed(player, bet, [hand[0].emoji, hand[1].emoji, HIDDEN], null)],
    });
    await sleep(800);

    // Frame 4: lật lá 3 + kết quả
    // Cập nhật DB
    await updatePlayer(userId, {
      gold:              Math.max(0, newGold),
      stat_gold_earned:  result.multi > 0 ? (player.stat_gold_earned ?? 0) + winAmt : player.stat_gold_earned,
      stat_gold_spent:   result.multi === 0 ? (player.stat_gold_spent ?? 0) + bet : player.stat_gold_spent,
      stat_gamble_win:   result.type !== 'loss' ? (player.stat_gamble_win ?? 0) + 1 : player.stat_gamble_win,
      stat_gamble_loss:  result.type === 'loss' ? (player.stat_gamble_loss ?? 0) + 1 : player.stat_gamble_loss,
    });

    await interaction.editReply({
      embeds: [buildGambleEmbed(player, bet, hand.map((c) => c.emoji), result, delta, newGold)],
    });
  },
};

// ── Embed builder ─────────────────────────────────────────────────────────────

function buildGambleEmbed(player, bet, cards, result, delta = 0, newGold = null) {
  const isAnimating = !result;
  const cardDisplay = cards.join('  ');

  const color = !result        ? 0xf39c12
    : result.type === 'jackpot' ? 0xffd700
    : result.type === 'triple'  ? 0x2ecc71
    : result.type === 'pair'    ? 0x3498db
    :                             0xe74c3c;

  const embed = new EmbedBuilder()
    .setTitle('🎴 Gamble — Lật 3 Lá Bài')
    .setColor(color)
    .addFields(
      { name: '🎴 Bài', value: `# ${cardDisplay}`, inline: false },
      { name: '💰 Cược', value: `**${bet.toLocaleString()} Gold**`, inline: true },
      { name: '💳 Số dư', value: `**${player.gold.toLocaleString()} Gold**`, inline: true },
    );

  if (isAnimating) {
    embed.setDescription('🎲 Đang lật bài...');
    embed.setFooter({ text: 'Hồi hộp chưa? 👀' });
    return embed;
  }

  // Kết quả
  const deltaStr = delta >= 0
    ? `✅ **+${delta.toLocaleString()} Gold**`
    : `❌ **-${Math.abs(delta).toLocaleString()} Gold**`;

  embed.setDescription(`**${result.label}**`);
  embed.addFields(
    { name: '📊 Kết quả', value: deltaStr, inline: true },
    { name: '💰 Còn lại', value: `**${Math.max(0, newGold).toLocaleString()} Gold**`, inline: true },
  );

  // Multiplier table
  embed.setFooter({
    text: [
      `Đôi bài → x1.5`,
      `Triple → x2.5`,
      `Triple Ace → x5`,
      `JACKPOT (3 Joker) → x10`,
    ].join(' · '),
  });

  // Special effects
  if (result.type === 'jackpot') {
    embed.setDescription('🎊 **JACKPOT!!! 3 JOKER!!!** 🎊\n🎉🎉🎉 x10 — Bạn là người may mắn nhất hôm nay!!! 🎉🎉🎉');
  }

  return embed;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
