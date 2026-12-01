/**
 * DUEL HANDLER
 * Xử lý toàn bộ button interaction của /duel:
 *   duel_accept_<chal>_<target>
 *   duel_decline_<chal>_<target>
 *   duel_atk_<chal>_<target>
 *   duel_def_<chal>_<target>
 *   duel_run_<chal>_<target>
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { safeDefer } = require('../util/safeDefer');
const { supabase, updatePlayer, addExp }                              = require('../util/supabase');

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('duel_')) return;

    const parts  = interaction.customId.split('_');
    const action = parts[1];                        // accept | decline | atk | def | run
    const chalId = parts[2];
    const tarId  = parts[3];

    // Lấy session
    const { data: session } = await supabase
      .from('duel_sessions')
      .select('*')
      .eq('challenger_id', chalId)
      .eq('target_id', tarId)
      .maybeSingle();

    if (!session) {
      return interaction.reply({ content: '❌ Không tìm thấy trận đấu này!', ephemeral: true });
    }

    // ── ACCEPT / DECLINE ─────────────────────────────────────────────────────
    if (action === 'accept' || action === 'decline') {
      // Chỉ target mới được bấm
      if (interaction.user.id !== tarId) {
        return interaction.reply({ content: '❌ Chỉ người được thách đấu mới có thể phản hồi!', ephemeral: true });
      }
      if (session.status !== 'pending') {
        return interaction.reply({ content: '❌ Lời thách đấu đã xử lý rồi!', ephemeral: true });
      }

      const ok = await safeDefer(interaction, { update: true }); if (!ok) return;

      if (action === 'decline') {
        await supabase.from('duel_sessions').delete().eq('id', session.id);
        const embed = new EmbedBuilder()
          .setTitle('❌ Từ Chối Thách Đấu')
          .setColor(0x95a5a6)
          .setDescription(`**${session.state.target.username}** đã từ chối lời thách đấu.`);
        return interaction.editReply({ embeds: [embed], components: [] });
      }

      // Accept → bắt đầu duel
      await supabase
        .from('duel_sessions')
        .update({ status: 'active' })
        .eq('id', session.id);

      const embed = buildDuelEmbed(session.state, '⚔️ Trận đấu bắt đầu! Lượt của **' + session.state.challenger.username + '**');
      const row   = buildDuelButtons(chalId, tarId, false);
      return interaction.editReply({ embeds: [embed], components: [row] });
    }

    // ── COMBAT BUTTONS (atk / def / run) ────────────────────────────────────
    if (!['atk', 'def', 'run'].includes(action)) return;

    if (session.status !== 'active') {
      return interaction.reply({ content: '❌ Trận đấu đã kết thúc!', ephemeral: true });
    }

    const state       = session.state;
    const currentTurn = state.turn; // 'challenger' | 'target'
    const actorId     = currentTurn === 'challenger' ? chalId : tarId;

    // Chỉ người đang đến lượt mới được bấm
    if (interaction.user.id !== actorId) {
      return interaction.reply({
        content: `⏳ Chưa đến lượt bạn! Đang đợi **${currentTurn === 'challenger' ? state.challenger.username : state.target.username}** hành động.`,
        ephemeral: true,
      });
    }

    const ok = await safeDefer(interaction, { update: true }); if (!ok) return;

    const actor  = currentTurn === 'challenger' ? state.challenger : state.target;
    const target = currentTurn === 'challenger' ? state.target     : state.challenger;
    const logs   = [];

    // ── Xử lý hành động ─────────────────────────────────────────────────────
    if (action === 'run') {
      // 35% thoát thành công trong PvP
      const escaped = Math.random() < 0.35;
      if (escaped) {
        await supabase.from('duel_sessions').delete().eq('id', session.id);
        const embed = new EmbedBuilder()
          .setTitle('💨 Bỏ Chạy!')
          .setColor(0x95a5a6)
          .setDescription(`**${actor.username}** đã bỏ chạy khỏi trận đấu!\nKhông có phần thưởng.`);
        return interaction.editReply({ embeds: [embed], components: [] });
      }
      logs.push(`👟 **${actor.username}** cố chạy nhưng thất bại!`);
      // Bị đánh khi chạy hụt
      const counterDmg = calcDmg(target.attack, actor.defense);
      actor.hp -= counterDmg;
      logs.push(`⚔️ **${target.username}** phản công gây **${counterDmg}** sát thương!`);
    } else if (action === 'atk') {
      const dmg = calcDmg(actor.attack, target.defense);
      target.hp -= dmg;
      logs.push(`⚔️ **${actor.username}** tấn công gây **${dmg}** sát thương cho **${target.username}**!`);
    } else if (action === 'def') {
      // Phòng thủ: nhận ít damage hơn 50% và counter nhỏ
      const incomingDmg = calcDmg(target.attack, actor.defense);
      const blocked     = Math.max(1, Math.floor(incomingDmg * 0.5));
      actor.hp         -= blocked;
      logs.push(`🛡️ **${actor.username}** phòng thủ — chỉ nhận **${blocked}** sát thương (giảm 50%)!`);
    }

    // Clamp HP
    actor.hp  = Math.max(0, actor.hp);
    target.hp = Math.max(0, target.hp);

    // Cập nhật state
    if (currentTurn === 'challenger') {
      state.challenger = actor;
      state.target     = target;
    } else {
      state.target     = actor;
      state.challenger = target;
    }

    // Thêm log
    state.log = [...(state.log || []), ...logs].slice(-6); // giữ 6 dòng gần nhất

    // ── Kiểm tra thắng/thua ──────────────────────────────────────────────────
    const loser  = state.challenger.hp <= 0 ? state.challenger
                 : state.target.hp     <= 0 ? state.target
                 : null;
    const winner = loser
      ? (loser.id === state.challenger.id ? state.target : state.challenger)
      : null;

    if (loser) {
      return resolveDuelEnd(interaction, session, state, winner, loser, logs);
    }

    // ── Tiếp tục — đổi lượt ─────────────────────────────────────────────────
    state.turn       = currentTurn === 'challenger' ? 'target' : 'challenger';
    state.turnNumber = (state.turnNumber || 1) + 1;

    await supabase
      .from('duel_sessions')
      .update({ state })
      .eq('id', session.id);

    const nextActor  = state.turn === 'challenger' ? state.challenger : state.target;
    const embed      = buildDuelEmbed(state, `${state.log.join('\n')}\n\nLượt của **${nextActor.username}**`);
    const row        = buildDuelButtons(chalId, tarId, false);
    return interaction.editReply({ embeds: [embed], components: [row] });
  },
};

// ─── Kết thúc duel ────────────────────────────────────────────────────────────

async function resolveDuelEnd(interaction, session, state, winner, loser, logs) {
  await supabase.from('duel_sessions').delete().eq('id', session.id);

  // Reward: thắng nhận EXP + % gold của thua
  const goldStake  = Math.floor(Math.random() * 30) + 20; // 20-50 gold
  const expReward  = 40 + (loser.level ?? 1) * 5;

  await Promise.all([
    updatePlayer(winner.id, { hp: Math.max(1, winner.hp) }),
    updatePlayer(loser.id,  { hp: 1 }),
    addExp(winner.id, expReward),
  ]);

  const embed = new EmbedBuilder()
    .setTitle(`🏆 ${winner.username} Chiến Thắng!`)
    .setColor(0xf1c40f)
    .setDescription(
      `${logs.join('\n')}\n\n` +
      `💀 **${loser.username}** đã ngã xuống!`
    )
    .addFields({
      name: '🎁 Phần thưởng',
      value: `✨ **+${expReward} EXP** cho **${winner.username}**`,
    })
    .setFooter({ text: 'Dùng /duel để thách đấu lại!' });

  return interaction.editReply({ embeds: [embed], components: [] });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function calcDmg(atk, def) {
  const base   = Math.max(1, atk - def);
  const factor = 0.8 + Math.random() * 0.4;
  return Math.max(1, Math.floor(base * factor));
}

function hpBar(current, max) {
  const ratio  = Math.max(0, current / max);
  const filled = Math.round(ratio * 8);
  const icon   = ratio > 0.5 ? '🟩' : ratio > 0.25 ? '🟨' : '🟥';
  return icon.repeat(filled) + '⬛'.repeat(8 - filled);
}

function buildDuelEmbed(state, logText) {
  const { challenger: c, target: t, turnNumber } = state;
  return new EmbedBuilder()
    .setTitle(`⚔️ Duel — Lượt ${turnNumber ?? 1}`)
    .setColor(0xe74c3c)
    .addFields(
      {
        name: `${c.username} (Lv.${c.level})`,
        value: `HP: **${c.hp}/${c.max_hp}**\n${hpBar(c.hp, c.max_hp)}`,
        inline: true,
      },
      { name: 'VS', value: '⚡', inline: true },
      {
        name: `${t.username} (Lv.${t.level})`,
        value: `HP: **${t.hp}/${t.max_hp}**\n${hpBar(t.hp, t.max_hp)}`,
        inline: true,
      },
      { name: '📜 Diễn biến', value: logText || '\u200b' },
    );
}

function buildDuelButtons(chalId, tarId, disabled) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`duel_atk_${chalId}_${tarId}`)
      .setLabel('⚔️ Tấn công')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`duel_def_${chalId}_${tarId}`)
      .setLabel('🛡️ Phòng thủ')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`duel_run_${chalId}_${tarId}`)
      .setLabel('💨 Bỏ chạy')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
}
