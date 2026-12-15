const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getPlayer, createPlayer, updatePlayer, addItem, addExp } = require('../../util/db');

// ── Cấu hình reward ──────────────────────────────────────────────────────────
const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 giờ

// Reward tăng dần theo level (capped ở level 30)
function getDailyReward(level) {
  const lvl      = Math.min(level, 30);
  const gold     = 80 + lvl * 12;          // Lv1 → 92g, Lv10 → 200g, Lv30 → 440g
  const exp      = 30 + lvl * 8;           // Lv1 → 38, Lv10 → 110, Lv30 → 270
  const hpHeal   = 25 + lvl * 2;           // Bonus HP hồi

  // Streak bonus item: mỗi 7 ngày liên tiếp tặng item
  return { gold, exp, hpHeal };
}

// Streak: số ngày liên tiếp claim (lưu trong DB)
// Cần thêm cột daily_streak vào players
// ALTER TABLE players ADD COLUMN IF NOT EXISTS daily_streak INT DEFAULT 0;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('daily')
    .setDescription('🎁 Nhận phần thưởng hàng ngày'),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });

    const userId   = interaction.user.id;
    const username = interaction.user.username;

    let player = await getPlayer(userId);
    if (!player) {
      player = await createPlayer(userId, username);
      if (!player) {
        return interaction.editReply({ content: '❌ Lỗi kết nối database!' });
      }
    }

    // ── Kiểm tra cooldown ────────────────────────────────────────────────
    const now       = Date.now();
    const lastDaily = player.last_daily ? new Date(player.last_daily).getTime() : 0;
    const remaining = DAILY_COOLDOWN_MS - (now - lastDaily);

    if (remaining > 0) {
      const hours   = Math.floor(remaining / (1000 * 60 * 60));
      const minutes = Math.floor((remaining % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((remaining % (1000 * 60)) / 1000);

      const timeStr = hours > 0
        ? `${hours}h ${minutes}m`
        : minutes > 0
          ? `${minutes}m ${seconds}s`
          : `${seconds}s`;

      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('⏳ Daily chưa hồi!')
            .setColor(0xe74c3c)
            .setDescription(`Bạn đã nhận daily rồi!\nCòn **${timeStr}** nữa mới có thể nhận lại.`)
            .setFooter({ text: 'Daily reset mỗi 24 giờ' }),
        ],
      });
    }

    // ── Tính streak ──────────────────────────────────────────────────────
    const streak       = player.daily_streak ?? 0;
    const isConsecutive = lastDaily > 0 && (now - lastDaily) < DAILY_COOLDOWN_MS * 2; // trong vòng 48h
    const newStreak    = isConsecutive ? streak + 1 : 1;

    // ── Tính reward ──────────────────────────────────────────────────────
    const { gold, exp, hpHeal } = getDailyReward(player.level);

    // Streak milestone bonus
    const streakBonus  = getStreakBonus(newStreak);
    const totalGold    = gold + (streakBonus.gold ?? 0);

    // Hồi HP
    const newHp = Math.min(player.hp + hpHeal, player.max_hp);

    // ── Cập nhật DB ──────────────────────────────────────────────────────
    await updatePlayer(userId, {
      gold:         player.gold + totalGold,
      hp:           newHp,
      last_daily:   new Date(now).toISOString(),
      daily_streak: newStreak,
    });

    // EXP + level up
    const { levelUpMessages } = await addExp(userId, exp);

    // Item từ streak milestone
    if (streakBonus.item) {
      await addItem(userId, streakBonus.item.id, streakBonus.item.qty);
    }

    // ── Build embed ───────────────────────────────────────────────────────
    const streakBar    = buildStreakBar(newStreak);
    const nextMilestone = getNextMilestone(newStreak);

    let rewardText = `💰 **+${totalGold} Gold** ${streakBonus.gold ? `_(+${streakBonus.gold} streak bonus)_` : ''}\n`;
    rewardText    += `✨ **+${exp} EXP**\n`;
    rewardText    += `❤️ **+${newHp - player.hp} HP** hồi phục`;
    if (streakBonus.item) {
      rewardText += `\n🎁 **Bonus item:** ${streakBonus.item.name}`;
    }

    const embed = new EmbedBuilder()
      .setTitle('🎁 Daily Reward!')
      .setColor(0xf1c40f)
      .setThumbnail(interaction.user.displayAvatarURL())
      .addFields(
        { name: '🎁 Phần Thưởng', value: rewardText },
        {
          name: `🔥 Streak: ${newStreak} ngày`,
          value: `${streakBar}\n${nextMilestone}`,
        },
      )
      .setFooter({ text: 'Quay lại mỗi ngày để duy trì streak!' })
      .setTimestamp();

    if (levelUpMessages.length > 0) {
      embed.addFields({ name: '🎉 Level Up!', value: levelUpMessages.join('\n') });
    }

    await interaction.editReply({ embeds: [embed] });
  },
};

// ─── Streak bonus milestones ──────────────────────────────────────────────────

function getStreakBonus(streak) {
  if (streak % 30 === 0) return { gold: 500, item: { id: 'attack_brew', name: '⚗️ Attack Brew', qty: 2 } };
  if (streak % 14 === 0) return { gold: 200, item: { id: 'smoke_bomb',  name: '💨 Smoke Bomb',  qty: 2 } };
  if (streak %  7 === 0) return { gold: 100, item: { id: 'potion',      name: '🧪 Potion',       qty: 3 } };
  if (streak %  3 === 0) return { gold: 30 };
  return {};
}

function getNextMilestone(streak) {
  const milestones = [3, 7, 14, 30];
  const next = milestones.find((m) => m > (streak % 30 || 30));
  if (!next) {
    const toMonthly = 30 - (streak % 30);
    return `_Còn **${toMonthly}** ngày đến milestone 30 ngày (bonus lớn!)_`;
  }
  const remaining = next - (streak % (next === 3 ? 3 : next));
  const rewards   = { 3: '+30 Gold', 7: '+100 Gold + 3 Potion', 14: '+200 Gold + 2 Smoke Bomb', 30: '+500 Gold + 2 Attack Brew' };
  return `_Còn **${remaining}** ngày đến milestone **${next}** ngày → ${rewards[next]}_`;
}

// 7 ô = 1 tuần
function buildStreakBar(streak) {
  const inWeek = ((streak - 1) % 7) + 1;
  return Array.from({ length: 7 }, (_, i) => i < inWeek ? '🟨' : '⬛').join('');
}
