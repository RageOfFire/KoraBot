/**
 * DUNGEON HANDLER
 * Xử lý toàn bộ button trong dungeon:
 *   dungeon_join_<id>    — vào party từ lobby embed
 *   dungeon_start_<id>   — leader start
 *   dungeon_leave_<id>   — rời party
 *   dungeon_atk_<id>     — tấn công trong phòng
 *   dungeon_def_<id>     — phòng thủ
 *   dungeon_item_<id>    — dùng item
 */

const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { supabase, getPlayer, updatePlayer, addExp, addItem }         = require('../util/supabase');
const { safeDefer }                                                   = require('../util/safeDefer');
const { getDungeon, scaleEnemy, calcDamage }                          = require('../util/dungeonData');
const { ITEMS }                                                       = require('../util/items');

const ACTION_TIME  = 30_000; // 30s mỗi lượt chọn hành động
const DUNGEON_BTNS = ['dungeon_join_', 'dungeon_start_', 'dungeon_leave_', 'dungeon_atk_', 'dungeon_def_', 'dungeon_item_'];

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;
    const { customId } = interaction;
    if (!DUNGEON_BTNS.some((p) => customId.startsWith(p))) return;

    const sessionId = parseInt(customId.split('_').pop(), 10);
    const userId    = interaction.user.id;

    // ── JOIN từ lobby button ─────────────────────────────────────────────────
    if (customId.startsWith('dungeon_join_')) {
      const ok = await safeDefer(interaction, { ephemeral: true });
      if (!ok) return;

      const player = await getPlayer(userId);
      if (!player) return interaction.editReply({ content: '❌ Bạn chưa có nhân vật!' });
      if (player.hp <= 0) return interaction.editReply({ content: '💀 HP = 0! Hãy `/heal` trước.' });

      const { data: existing } = await supabase
        .from('dungeon_members').select('id').eq('user_id', userId).maybeSingle();
      if (existing) return interaction.editReply({ content: '❌ Bạn đang trong party rồi!' });

      const { data: members } = await supabase
        .from('dungeon_members').select('user_id').eq('session_id', sessionId);
      if ((members?.length ?? 0) >= 4) return interaction.editReply({ content: '❌ Party đầy rồi!' });

      const { EQUIPMENT } = require('../util/equipment');
      const atkBonus = getStatBonus(player, 'attack', EQUIPMENT);
      const defBonus = getStatBonus(player, 'defense', EQUIPMENT);

      await supabase.from('dungeon_members').insert({
        session_id: sessionId, user_id: userId, username: interaction.user.username,
        hp: player.hp, max_hp: player.max_hp,
        attack: player.attack + atkBonus, defense: player.defense + defBonus,
      });

      await interaction.editReply({ content: '✅ Đã vào party!' });
      await refreshLobby(interaction.client, sessionId);
      return;
    }

    // ── LEAVE từ lobby button ────────────────────────────────────────────────
    if (customId.startsWith('dungeon_leave_')) {
      const ok = await safeDefer(interaction, { ephemeral: true });
      if (!ok) return;

      await supabase.from('dungeon_members').delete().eq('session_id', sessionId).eq('user_id', userId);
      await interaction.editReply({ content: '✅ Đã rời party!' });
      await refreshLobby(interaction.client, sessionId);
      return;
    }

    // ── START ────────────────────────────────────────────────────────────────
    if (customId.startsWith('dungeon_start_')) {
      const ok = await safeDefer(interaction, { ephemeral: true });
      if (!ok) return;

      const { data: session } = await supabase
        .from('dungeon_sessions').select('*').eq('id', sessionId).maybeSingle();

      if (!session) return interaction.editReply({ content: '❌ Session không tồn tại!' });
      if (session.leader_id !== userId) return interaction.editReply({ content: '❌ Chỉ Leader mới có thể start!' });
      if (session.status !== 'waiting') return interaction.editReply({ content: '❌ Dungeon đã bắt đầu rồi!' });

      const { data: members } = await supabase
        .from('dungeon_members').select('*').eq('session_id', sessionId);

      if ((members?.length ?? 0) < 2) {
        return interaction.editReply({ content: '❌ Cần tối thiểu **2 người** để bắt đầu dungeon!' });
      }

      await interaction.editReply({ content: '⚔️ Dungeon bắt đầu!' });

      // Update status + vào phòng 1
      await supabase.from('dungeon_sessions')
        .update({ status: 'active', room: 1 })
        .eq('id', sessionId);

      await startRoom(interaction.client, sessionId, 1);
      return;
    }

    // ── COMBAT ACTIONS (atk/def/item) ────────────────────────────────────────
    if (['dungeon_atk_', 'dungeon_def_', 'dungeon_item_'].some((p) => customId.startsWith(p))) {
      const ok = await safeDefer(interaction, { ephemeral: true });
      if (!ok) return;

      const { data: member } = await supabase
        .from('dungeon_members').select('*').eq('session_id', sessionId).eq('user_id', userId).maybeSingle();
      if (!member) return interaction.editReply({ content: '❌ Bạn không trong dungeon này!' });
      if (member.hp <= 0) return interaction.editReply({ content: '💀 Bạn đã bất tỉnh — chờ đồng đội!' });
      if (member.action) return interaction.editReply({ content: '⏳ Bạn đã chọn hành động rồi — chờ đồng đội!' });

      let action = 'atk';
      if (customId.startsWith('dungeon_def_'))  action = 'def';
      if (customId.startsWith('dungeon_item_')) action = 'item';

      // Ghi action
      await supabase.from('dungeon_members')
        .update({ action })
        .eq('session_id', sessionId).eq('user_id', userId);

      const actionLabel = action === 'atk' ? '⚔️ Tấn công' : action === 'def' ? '🛡️ Phòng thủ' : '🧪 Dùng item';
      await interaction.editReply({ content: `${actionLabel} — Chờ đồng đội chọn xong!` });

      // Check nếu tất cả đã chọn → resolve lượt
      const { data: allMembers } = await supabase
        .from('dungeon_members').select('*').eq('session_id', sessionId);

      const alive    = allMembers.filter((m) => m.hp > 0);
      const allReady = alive.every((m) => m.action !== null);

      if (allReady) {
        await resolveRound(interaction.client, sessionId, allMembers);
      }
    }
  },
};

// ── Start room ────────────────────────────────────────────────────────────────

async function startRoom(client, sessionId, roomNum) {
  const { data: session } = await supabase
    .from('dungeon_sessions').select('*').eq('id', sessionId).maybeSingle();
  const { data: members } = await supabase
    .from('dungeon_members').select('*').eq('session_id', sessionId);

  if (!session || !members?.length) return;

  const dungeon  = getDungeon(session.state?.dungeonId);
  const isBoss   = roomNum === 4;
  const roomData = isBoss ? null : dungeon.rooms[roomNum - 1];
  const rawEnemy = isBoss ? dungeon.boss : roomData.enemy;
  const enemy    = scaleEnemy(rawEnemy, members.length);

  // Lưu enemy state vào session
  const newState = {
    ...session.state,
    enemy: { ...enemy, maxHp: enemy.hp },
    round: 1,
  };

  await supabase.from('dungeon_sessions')
    .update({ state: newState, room: roomNum })
    .eq('id', sessionId);

  // Reset actions
  await supabase.from('dungeon_members')
    .update({ action: null }).eq('session_id', sessionId);

  const embed = buildRoomEmbed(dungeon, roomNum, roomData, enemy, members, [], false);
  const row   = buildCombatButtons(sessionId);

  try {
    const ch  = await client.channels.fetch(session.channel_id);
    const msg = await ch.messages.fetch(session.message_id);
    await msg.edit({ embeds: [embed], components: [row] });
  } catch (e) {
    console.error('[Dungeon] startRoom edit error:', e.message);
  }
}

// ── Resolve round ─────────────────────────────────────────────────────────────

async function resolveRound(client, sessionId, members) {
  const { data: session } = await supabase
    .from('dungeon_sessions').select('*').eq('id', sessionId).maybeSingle();
  if (!session || session.status !== 'active') return;

  const dungeon  = getDungeon(session.state?.dungeonId);
  const isBoss   = session.room === 4;
  const roomData = isBoss ? null : dungeon.rooms[session.room - 1];
  let   enemy    = { ...session.state.enemy };
  const logs     = [];

  // ── Xử lý từng member ────────────────────────────────────────────────────
  const updatedMembers = [...members];

  for (let i = 0; i < updatedMembers.length; i++) {
    const m = updatedMembers[i];
    if (m.hp <= 0 || !m.action) continue;

    if (m.action === 'atk') {
      const dmg = calcDamage(m.attack, enemy.defense);
      enemy.hp  = Math.max(0, enemy.hp - dmg);
      logs.push(`⚔️ **${m.username}** tấn công gây **${dmg}** damage!`);
    } else if (m.action === 'def') {
      logs.push(`🛡️ **${m.username}** vào thế phòng thủ!`);
    } else if (m.action === 'item') {
      // Dùng potion từ inventory cá nhân
      const { removeItem } = require('../util/supabase');
      const removed = await removeItem(m.user_id, 'potion', 1);
      if (removed) {
        const healAmt = Math.min(40, m.max_hp - m.hp);
        updatedMembers[i] = { ...m, hp: m.hp + healAmt };
        await supabase.from('dungeon_members')
          .update({ hp: updatedMembers[i].hp }).eq('session_id', sessionId).eq('user_id', m.user_id);
        logs.push(`🧪 **${m.username}** dùng Potion, hồi **${healAmt} HP**!`);
      } else {
        logs.push(`🧪 **${m.username}** không có Potion!`);
      }
    }
  }

  // ── Enemy phản công (tấn công member random còn sống) ───────────────────
  if (enemy.hp > 0) {
    const alive = updatedMembers.filter((m) => m.hp > 0);
    if (alive.length > 0) {
      const target  = alive[Math.floor(Math.random() * alive.length)];
      const idx     = updatedMembers.findIndex((m) => m.user_id === target.user_id);
      const isDefending = target.action === 'def';
      let   dmg     = calcDamage(enemy.attack, target.defense);
      if (isDefending) dmg = Math.max(1, Math.floor(dmg * 0.5));

      updatedMembers[idx] = { ...target, hp: Math.max(0, target.hp - dmg) };
      await supabase.from('dungeon_members')
        .update({ hp: updatedMembers[idx].hp })
        .eq('session_id', sessionId).eq('user_id', target.user_id);

      const defStr = isDefending ? ' (giảm 50%)' : '';
      logs.push(`👹 **${enemy.name}** tấn công **${target.username}** gây **${dmg}** damage${defStr}!`);
    }
  }

  // ── Reset actions ─────────────────────────────────────────────────────────
  await supabase.from('dungeon_members')
    .update({ action: null }).eq('session_id', sessionId);

  const aliveAfter = updatedMembers.filter((m) => m.hp > 0);
  const allDead    = aliveAfter.length === 0;
  const enemyDead  = enemy.hp <= 0;

  // ── Cập nhật enemy state ──────────────────────────────────────────────────
  await supabase.from('dungeon_sessions')
    .update({ state: { ...session.state, enemy, round: (session.state.round ?? 1) + 1 } })
    .eq('id', sessionId);

  // ── Kết quả ───────────────────────────────────────────────────────────────
  if (allDead) {
    // Cả party chết
    await supabase.from('dungeon_sessions').update({ status: 'done' }).eq('id', sessionId);
    await supabase.from('dungeon_members').delete().eq('session_id', sessionId);

    const failEmbed = new EmbedBuilder()
      .setTitle('💀 Party đã ngã xuống...')
      .setColor(0x95a5a6)
      .setDescription(`${logs.join('\n')}\n\n💀 Cả party đã bị **${enemy.name}** tiêu diệt!\n_Hồi phục rồi thử lại nhé!_`)
      .setFooter({ text: 'Dùng /dungeon create để thử lại' });

    try {
      const ch  = await client.channels.fetch(session.channel_id);
      const msg = await ch.messages.fetch(session.message_id);
      await msg.edit({ embeds: [failEmbed], components: [] });
    } catch (e) {}
    return;
  }

  if (enemyDead) {
    const nextRoom = session.room + 1;

    if (nextRoom > 4) {
      // Dungeon clear!
      await dungeonClear(client, session, dungeon, updatedMembers, logs);
    } else {
      // Tiếp tục phòng tiếp theo
      logs.push(`\n✅ **${enemy.name}** đã bị tiêu diệt! Tiến vào phòng tiếp theo...`);

      const roomData = session.room === 4 ? null : dungeon.rooms[session.room - 1];
      const embed    = buildRoomEmbed(dungeon, session.room, roomData, { ...enemy, hp: 0 }, updatedMembers, logs, true);

      try {
        const ch  = await client.channels.fetch(session.channel_id);
        const msg = await ch.messages.fetch(session.message_id);
        await msg.edit({ embeds: [embed], components: [] });
      } catch (e) {}

      await new Promise((r) => setTimeout(r, 2000));
      await startRoom(client, sessionId, nextRoom);
    }
    return;
  }

  // Tiếp tục đánh
  const roomData2 = session.room === 4 ? null : dungeon.rooms[session.room - 1];
  const embed     = buildRoomEmbed(dungeon, session.room, roomData2, enemy, updatedMembers, logs, false);
  const row       = buildCombatButtons(sessionId);

  try {
    const ch  = await client.channels.fetch(session.channel_id);
    const msg = await ch.messages.fetch(session.message_id);
    await msg.edit({ embeds: [embed], components: [row] });
  } catch (e) {}
}

// ── Dungeon Clear ─────────────────────────────────────────────────────────────

async function dungeonClear(client, session, dungeon, members, logs) {
  await supabase.from('dungeon_sessions').update({ status: 'done' }).eq('id', session.id);

  const boss       = dungeon.boss;
  const goldMin    = boss.goldReward[0];
  const goldMax    = boss.goldReward[1];
  const goldEach   = Math.floor(Math.random() * (goldMax - goldMin) + goldMin);
  const expEach    = boss.expReward;

  const aliveMembers = members.filter((m) => m.hp > 0);
  const rewards    = [];

  for (const m of aliveMembers) {
    const player = await getPlayer(m.user_id);
    if (!player) continue;

    await updatePlayer(m.user_id, {
      gold:               player.gold + goldEach,
      hp:                 m.hp,
      stat_dungeon_clear: (player.stat_dungeon_clear ?? 0) + 1,
      stat_gold_earned:   (player.stat_gold_earned ?? 0) + goldEach,
    });

    const { levelUpMessages } = await addExp(m.user_id, expEach);
    rewards.push(`⚔️ **${m.username}** — +${goldEach}g, +${expEach} EXP${levelUpMessages.length ? ' 🎉 LEVEL UP!' : ''}`);
  }

  // Cleanup members
  await supabase.from('dungeon_members').delete().eq('session_id', session.id);

  const clearEmbed = new EmbedBuilder()
    .setTitle(`🏆 Dungeon Clear! — ${dungeon.name}`)
    .setColor(0xf1c40f)
    .setDescription(
      `${logs.join('\n')}\n\n` +
      `🎉 **${boss.name}** đã bị tiêu diệt!\n` +
      `Party hoàn thành **${dungeon.name}**!`
    )
    .addFields({ name: '🎁 Phần thưởng (mỗi người)', value: rewards.join('\n') || '_Không có ai sống sót_' })
    .setFooter({ text: 'Dùng /dungeon create để thử dungeon khác!' });

  try {
    const ch  = await client.channels.fetch(session.channel_id);
    const msg = await ch.messages.fetch(session.message_id);
    await msg.edit({ embeds: [clearEmbed], components: [] });
  } catch (e) {}
}

// ── Builders ──────────────────────────────────────────────────────────────────

function buildRoomEmbed(dungeon, roomNum, roomData, enemy, members, logs, transitioning) {
  const isBoss   = roomNum === 4;
  const roomName = isBoss ? `⚠️ Boss — ${dungeon.boss.name}` : roomData?.name ?? `Phòng ${roomNum}`;

  const memberLines = members.map((m) => {
    const hpBar = buildHpBar(m.hp, m.max_hp, 6);
    const icon  = m.hp <= 0 ? '💀' : m.action ? '✅' : '⏳';
    return `${icon} **${m.username}** ${hpBar} ${m.hp}/${m.max_hp}HP`;
  }).join('\n');

  const color = isBoss ? 0xe74c3c : dungeon.color;

  const embed = new EmbedBuilder()
    .setTitle(`${dungeon.name} — ${roomName} (${roomNum}/4)`)
    .setColor(color)
    .addFields(
      {
        name:  `👾 ${enemy.name}`,
        value: `${buildHpBar(enemy.hp, enemy.maxHp ?? enemy.hp, 10)} **${enemy.hp}/${enemy.maxHp ?? enemy.hp} HP**`,
      },
      { name: '👥 Party', value: memberLines },
    );

  if (logs.length > 0) {
    embed.addFields({ name: '📜 Lượt vừa rồi', value: logs.slice(-6).join('\n') });
  }

  if (transitioning) {
    embed.setFooter({ text: '⏳ Đang chuyển phòng...' });
  } else {
    embed.setFooter({ text: '⏳ chờ tất cả chọn hành động · ✅ đã chọn | /gamble /trivia ở channel khác' });
  }

  return embed;
}

function buildCombatButtons(sessionId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`dungeon_atk_${sessionId}`).setLabel('⚔️ Tấn công').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`dungeon_def_${sessionId}`).setLabel('🛡️ Phòng thủ').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`dungeon_item_${sessionId}`).setLabel('🧪 Dùng Potion').setStyle(ButtonStyle.Success),
  );
}

function buildHpBar(current, max, size = 8) {
  const ratio  = Math.max(0, current / Math.max(1, max));
  const filled = Math.round(ratio * size);
  const icon   = ratio > 0.5 ? '🟩' : ratio > 0.25 ? '🟨' : '🟥';
  return icon.repeat(filled) + '⬛'.repeat(size - filled);
}

async function refreshLobby(client, sessionId) {
  const { data: session } = await supabase
    .from('dungeon_sessions').select('*').eq('id', sessionId).maybeSingle();
  if (!session) return;

  const dungeon = getDungeon(session.state?.dungeonId);
  const { buildLobbyEmbed, buildLobbyButtons } = require('../slashcommands/rpg/dungeon');
  const embed   = await buildLobbyEmbed(sessionId, dungeon);
  const row     = buildLobbyButtons(sessionId, false);

  try {
    const ch  = await client.channels.fetch(session.channel_id);
    const msg = await ch.messages.fetch(session.message_id);
    await msg.edit({ embeds: [embed], components: [row] });
  } catch (e) {}
}

function getStatBonus(player, stat, EQUIPMENT) {
  let bonus = 0;
  const slots = ['equip_weapon', 'equip_armor', 'equip_accessory'];
  for (const slot of slots) {
    const itemId = player[slot];
    if (itemId && EQUIPMENT[itemId]) {
      bonus += EQUIPMENT[itemId].stat_bonus[stat] ?? 0;
    }
  }
  return bonus;
}
