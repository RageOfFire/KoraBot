const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

function hpBar(current, max, size = 12) {
  const ratio  = Math.max(0, current / max);
  const filled = Math.round(ratio * size);
  const icon   = ratio > 0.5 ? '🟥' : ratio > 0.25 ? '🟧' : '💀';
  return icon.repeat(filled) + '⬛'.repeat(size - filled);
}

function buildBossEmbed(boss, participants = []) {
  const hpPct    = Math.round((boss.hp / boss.max_hp) * 100);
  const topDmg   = [...participants]
    .sort((a, b) => b.damage - a.damage)
    .slice(0, 5)
    .map((p, i) => {
      const medals = ['👑', '🥈', '🥉', '4️⃣', '5️⃣'];
      return `${medals[i]} **${p.username}** — ${p.damage.toLocaleString()} dmg`;
    });

  const embed = new EmbedBuilder()
    .setTitle(`${boss.emoji} ${boss.name} — Boss Raid!`)
    .setColor(boss.hp / boss.max_hp > 0.5 ? 0xe74c3c : boss.hp / boss.max_hp > 0.25 ? 0xe67e22 : 0x8e44ad)
    .addFields(
      {
        name: `❤️ HP Boss: ${boss.hp.toLocaleString()} / ${boss.max_hp.toLocaleString()} (${hpPct}%)`,
        value: hpBar(boss.hp, boss.max_hp),
      },
      {
        name: '⚔️ Thống kê boss',
        value: `ATK: **${boss.attack}** | DEF: **${boss.defense}**`,
        inline: true,
      },
      {
        name: '🎁 Phần thưởng',
        value: `💰 ${boss.gold_reward} Gold\n✨ ${boss.exp_reward} EXP\n_(chia theo damage)_`,
        inline: true,
      },
    );

  if (topDmg.length > 0) {
    embed.addFields({ name: '🏆 Top Damage', value: topDmg.join('\n') });
  } else {
    embed.addFields({ name: '⚡ Tham chiến', value: '_Hãy là người đầu tiên tấn công!_' });
  }

  embed.setFooter({ text: 'Dùng nút bên dưới để tấn công boss!' });
  return embed;
}

function buildBossButtons(bossId, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`boss_attack_${bossId}`)
      .setLabel('⚔️ Tấn công Boss!')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`boss_info_${bossId}`)
      .setLabel('📊 Xem damage')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}

function buildBossDeadEmbed(boss, results) {
  const mvp      = results.find((r) => r.isMvp);
  const rankings = results
    .map((r, i) => {
      const medals = ['👑', '🥈', '🥉'];
      const medal  = medals[i] ?? `**#${i + 1}**`;
      const items  = r.items.length ? ` 🎁 ${r.items.join(', ')}` : '';
      return `${medal} **${r.username}** — ${r.damage.toLocaleString()} dmg (${r.ratio}%)\n> +${r.goldGain}g, +${r.expGain} EXP${items}`;
    })
    .join('\n\n');

  return new EmbedBuilder()
    .setTitle(`💀 ${boss.emoji} ${boss.name} Đã Bị Tiêu Diệt!`)
    .setColor(0x2ecc71)
    .setDescription(`Cộng đồng đã chiến thắng!\n👑 **MVP:** ${mvp?.username ?? '?'} với ${mvp?.damage.toLocaleString()} damage!`)
    .addFields({ name: '🏆 Bảng Xếp Hạng Raid', value: rankings || '_Không có ai tham chiến_' })
    .setFooter({ text: 'Boss tiếp theo sẽ xuất hiện sau!' })
    .setTimestamp();
}

module.exports = { buildBossEmbed, buildBossButtons, buildBossDeadEmbed };
