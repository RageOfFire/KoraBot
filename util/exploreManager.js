/**
 * EXPLORE MANAGER
 * Quản lý các job khám phá offline (2 tiếng).
 * Jobs được lưu vào Firestore → restart-safe.
 * Khi bot khởi động, reschedule tất cả job chưa xong.
 */

const { db, getPlayer, updatePlayer, addItem, addExp } = require('./db');
const { getRandomEnemy, getRandomTreasure, rollGold }        = require('./enemies');
const { ITEMS }                                               = require('./items');

const EXPLORE_DURATION_MS = 2 * 60 * 60 * 1000; // 2 tiếng

// ─── Tạo job mới ──────────────────────────────────────────────────────────────

async function startExplore(userId, channelId) {
  const finishAt = new Date(Date.now() + EXPLORE_DURATION_MS);

  // Upsert — nếu đã có job thì xem có xong chưa
  const { data, error } = await db
    .from('explore_jobs')
    .upsert(
      { user_id: userId, channel_id: channelId, finish_at: finishAt.toISOString(), collected: false, result: null },
      { onConflict: 'user_id' }
    )
    .select()
    .single();

  if (error) {
    console.error('[Explore] startExplore error:', error.message);
    return null;
  }
  return data;
}

async function getJob(userId) {
  const { data } = await db
    .from('explore_jobs')
    .select('*')
    .eq('user_id', userId)
    .eq('collected', false)
    .maybeSingle();
  return data;
}

async function markCollected(jobId) {
  await db
    .from('explore_jobs')
    .update({ collected: true })
    .eq('id', jobId);
}

// ─── Tính kết quả explore (gọi sau khi hết 2 tiếng) ─────────────────────────

async function resolveExplore(userId) {
  const player = await getPlayer(userId);
  if (!player) return null;

  // Sinh ngẫu nhiên 3–5 sự kiện trong 2 tiếng
  const eventCount = Math.floor(Math.random() * 3) + 3;
  const events     = [];
  let totalGold    = 0;
  let totalExp     = 0;
  const itemsFound = {};

  for (let i = 0; i < eventCount; i++) {
    const isTreasure = Math.random() < 0.25;

    if (isTreasure) {
      const t    = getRandomTreasure();
      const gold = rollGold(t.gold);
      const exp  = rollGold(t.exp);
      totalGold += gold;
      totalExp  += exp;

      const drops = [];
      for (const drop of t.items) {
        if (Math.random() < drop.chance) {
          itemsFound[drop.item_id] = (itemsFound[drop.item_id] || 0) + 1;
          drops.push(ITEMS[drop.item_id]?.name ?? drop.item_id);
        }
      }

      events.push({
        type: 'treasure',
        name: t.name,
        gold,
        exp,
        items: drops,
        flavor: t.flavor,
      });
    } else {
      const enemy = getRandomEnemy(player.level);
      // Tự động chiến: thắng nếu attack - defense > 0 hoặc may mắn
      const winChance = Math.min(0.85, 0.45 + (player.attack - enemy.attack) * 0.03);
      const won       = Math.random() < winChance;

      if (won) {
        const gold = rollGold(enemy.goldReward);
        totalGold += gold;
        totalExp  += enemy.expReward;

        const drops = [];
        for (const drop of enemy.dropItems || []) {
          if (Math.random() < drop.chance) {
            itemsFound[drop.item_id] = (itemsFound[drop.item_id] || 0) + 1;
            drops.push(ITEMS[drop.item_id]?.name ?? drop.item_id);
          }
        }

        events.push({
          type: 'fight_win',
          name: enemy.name,
          gold,
          exp: enemy.expReward,
          items: drops,
          flavor: enemy.flavorText,
        });
      } else {
        events.push({
          type: 'fight_lose',
          name: enemy.name,
          gold: 0,
          exp:  Math.floor(enemy.expReward * 0.1), // 10% EXP dù thua
          items: [],
          flavor: enemy.flavorText,
        });
        totalExp += Math.floor(enemy.expReward * 0.1);
      }
    }
  }

  // Ghi vào DB
  await updatePlayer(userId, { gold: player.gold + totalGold });
  const { levelUpMessages } = await addExp(userId, totalExp);
  for (const [itemId, qty] of Object.entries(itemsFound)) {
    await addItem(userId, itemId, qty);
  }

  return { events, totalGold, totalExp, levelUpMessages, itemsFound };
}

// ─── Scheduler: reschedule khi bot khởi động ─────────────────────────────────

async function rescheduleAllJobs(client) {
  const { data: jobs } = await db
    .from('explore_jobs')
    .select('*')
    .eq('collected', false);

  if (!jobs?.length) return;

  console.log(`[Explore] Rescheduling ${jobs.length} pending jobs...`);

  for (const job of jobs) {
    const delay = Math.max(0, new Date(job.finish_at).getTime() - Date.now());
    scheduleJob(client, job, delay);
  }
}

function scheduleJob(client, job, delayMs) {
  setTimeout(async () => {
    try {
      // Kiểm tra còn valid không (có thể đã collected)
      const { data: current } = await db
        .from('explore_jobs')
        .select('*')
        .eq('id', job.id)
        .eq('collected', false)
        .maybeSingle();
      if (!current) return;

      const result = await resolveExplore(job.user_id);
      if (!result) return;

      // Lưu result vào DB để cancel trường hợp DM fail
      await db
        .from('explore_jobs')
        .update({ result, collected: true })
        .eq('id', job.id);

      // DM người chơi
      const dmEmbed = buildResultEmbed(result);
      try {
        const user = await client.users.fetch(job.user_id);
        await user.send({ embeds: [dmEmbed] });
      } catch (dmErr) {
        const dmCode   = dmErr?.code ?? null;
        const dmStatus = dmErr?.httpStatus ?? dmErr?.status ?? null;
        console.error('[Explore] DM failed:', {
          message: dmErr?.message ?? String(dmErr),
          code: dmCode,
          status: dmStatus,
        });
        // DM bị chặn → tạo private thread để chỉ user xem
        try {
          const { ChannelType } = require('discord.js');
          const channel = await client.channels.fetch(job.channel_id);
          if (!channel?.threads) throw new Error('Channel has no threads');

          const thread = await channel.threads.create({
            name: `🗺️ Explore của ${job.user_id}`.slice(0, 90),
            type: ChannelType.PrivateThread,
            autoArchiveDuration: 60,
            reason: 'Explore result (DM blocked)',
          });

          await thread.members.add(job.user_id).catch(() => {});
          await thread.send({ content: `<@${job.user_id}>`, embeds: [dmEmbed] });
        } catch (e) {
          console.error('[Explore] PrivateThread failed:', e?.message ?? e);
          try {
            const channel = await client.channels.fetch(job.channel_id);
            await channel.send({ content: `<@${job.user_id}>`, embeds: [dmEmbed] });
          } catch (e2) {
            console.error('[Explore] Cannot notify user:', e2?.message ?? e2);
          }
        }
      }
    } catch (err) {
      console.error('[Explore] scheduleJob error:', err.message);
    }
  }, delayMs);
}

// ─── Build embed kết quả DM ───────────────────────────────────────────────────

function buildResultEmbed(result) {
  const { EmbedBuilder } = require('discord.js');
  const { events, totalGold, totalExp, levelUpMessages, itemsFound } = result;

  const eventLines = events.map((e) => {
    const icon = e.type === 'treasure'
      ? '💰' : e.type === 'fight_win'
      ? '⚔️' : '💀';
    let line = `${icon} ${e.name}`;
    if (e.gold > 0) line += ` → +${e.gold}g`;
    if (e.exp  > 0) line += `, +${e.exp} EXP`;
    if (e.items?.length) line += ` 🎁 ${e.items.join(', ')}`;
    return line;
  });

  const itemLines = Object.entries(itemsFound)
    .map(([id, qty]) => `${ITEMS[id]?.name ?? id} x${qty}`)
    .join(', ');

  const embed = new EmbedBuilder()
    .setTitle('🗺️ Khám Phá Hoàn Tất!')
    .setColor(0x2ecc71)
    .setDescription(`Nhân vật của bạn đã trở về sau **2 tiếng** phiêu lưu!`)
    .addFields(
      { name: '📋 Diễn biến', value: eventLines.join('\n') || '_Không có gì đặc biệt_' },
      {
        name: '🎁 Tổng thu hoạch',
        value: `💰 **+${totalGold} Gold**\n✨ **+${totalExp} EXP**${itemLines ? `\n📦 ${itemLines}` : ''}`,
      },
    )
    .setFooter({ text: 'Dùng /explore để lại để tiếp tục phiêu lưu!' })
    .setTimestamp();

  if (levelUpMessages?.length) {
    embed.addFields({ name: '🎉 Level Up!', value: levelUpMessages.join('\n') });
  }

  return embed;
}

module.exports = {
  EXPLORE_DURATION_MS,
  startExplore,
  getJob,
  markCollected,
  resolveExplore,
  rescheduleAllJobs,
  scheduleJob,
  buildResultEmbed,
};
