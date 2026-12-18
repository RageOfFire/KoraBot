/**
 * BOSS MANAGER
 * - Spawn boss (manual hoặc auto mỗi 6 tiếng)
 * - Xử lý damage từ nhiều người chơi
 * - Resolve khi boss chết → reward theo damage
 * - Restart-safe: boss state lưu trong Firestore
 */

const { db, getPlayer, updatePlayer, addItem, addExp } = require('./db');
const { ITEMS } = require('./items');

// ── Boss definitions ──────────────────────────────────────────────────────────
const BOSS_POOL = [
  {
    name:        'Dragon Cổ Đại',
    emoji:       '🐉',
    hp:          5000,
    attack:      45,
    defense:     20,
    expReward:   300,
    goldReward:  500,
    itemRewards: [
      { item_id: 'attack_brew', qty: 3, chance: 0.8 },
      { item_id: 'smoke_bomb',  qty: 2, chance: 0.6 },
      { item_id: 'potion',      qty: 5, chance: 1.0 },
    ],
    flavor: '🐉 **Dragon Cổ Đại** đã thức giấc! Toàn bộ người chơi hãy hợp sức tiêu diệt nó!',
  },
  {
    name:        'Lich Vương',
    emoji:       '💀',
    hp:          4000,
    attack:      55,
    defense:     15,
    expReward:   250,
    goldReward:  400,
    itemRewards: [
      { item_id: 'attack_brew', qty: 2, chance: 0.7 },
      { item_id: 'potion',      qty: 4, chance: 1.0 },
    ],
    flavor: '💀 **Lich Vương** xuất hiện từ bóng tối! Hãy chiến đấu vì sự sống còn!',
  },
  {
    name:        'Titan Băng Giá',
    emoji:       '🧊',
    hp:          6000,
    attack:      35,
    defense:     30,
    expReward:   350,
    goldReward:  600,
    itemRewards: [
      { item_id: 'smoke_bomb',  qty: 3, chance: 0.7 },
      { item_id: 'attack_brew', qty: 2, chance: 0.5 },
      { item_id: 'potion',      qty: 5, chance: 1.0 },
    ],
    flavor: '🧊 **Titan Băng Giá** đóng băng cả vùng đất! Phá vỡ lớp giáp của nó!',
  },
  {
    name:        'Demon Lord',
    emoji:       '😈',
    hp:          8000,
    attack:      65,
    defense:     25,
    expReward:   500,
    goldReward:  800,
    itemRewards: [
      { item_id: 'attack_brew', qty: 5, chance: 0.9 },
      { item_id: 'smoke_bomb',  qty: 3, chance: 0.8 },
      { item_id: 'potion',      qty: 8, chance: 1.0 },
    ],
    flavor: '😈 **Demon Lord** giáng xuống thế gian! Đây là thử thách lớn nhất!',
  },
];

// ── Lấy boss đang active ──────────────────────────────────────────────────────
async function getActiveBoss() {
  const { data } = await db
    .from('boss_events')
    .select('*')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

// ── Spawn boss mới ────────────────────────────────────────────────────────────
async function spawnBoss(channelId, specificBoss = null) {
  // Không spawn nếu đang có boss
  const existing = await getActiveBoss();
  if (existing) return { error: 'Đang có boss active rồi!', boss: existing };

  const template = specificBoss
    ?? BOSS_POOL[Math.floor(Math.random() * BOSS_POOL.length)];

  // Boss tự hết sau 6 tiếng nếu không ai giết
  const expiresAt = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();

  const { data, error } = await db
    .from('boss_events')
    .insert({
      name:        template.name,
      emoji:       template.emoji,
      hp:          template.hp,
      max_hp:      template.hp,
      attack:      template.attack,
      defense:     template.defense,
      channel_id:  channelId,
      exp_reward:  template.expReward,
      gold_reward: template.goldReward,
      item_rewards: template.itemRewards,
      expires_at:  expiresAt,
    })
    .select()
    .single();

  if (error) {
    console.error('[Boss] spawnBoss error:', error.message);
    return { error: error.message };
  }

  return { boss: data, flavor: template.flavor };
}

// ── Xử lý attack boss ─────────────────────────────────────────────────────────
async function attackBoss(bossId, userId, playerAttack, playerDefense) {
  // Tính damage người chơi gây ra
  const base   = Math.max(1, playerAttack - 20); // boss defense base 20
  const factor = 0.8 + Math.random() * 0.4;
  const damage = Math.max(1, Math.floor(base * factor));

  // Boss counter-attack
  const { data: boss } = await db
    .from('boss_events')
    .select('*')
    .eq('id', bossId)
    .single();

  if (!boss || boss.status !== 'active') return { error: 'Boss không còn active!' };

  const bossBase    = Math.max(1, boss.attack - playerDefense);
  const bossFactor  = 0.8 + Math.random() * 0.4;
  const bossDamage  = Math.max(1, Math.floor(bossBase * bossFactor));

  // Trừ HP boss
  const newBossHp = Math.max(0, boss.hp - damage);
  await db
    .from('boss_events')
    .update({ hp: newBossHp })
    .eq('id', bossId);

  // Cộng damage vào participant
  const { data: existing } = await db
    .from('boss_participants')
    .select('*')
    .eq('boss_id', bossId)
    .eq('user_id', userId)
    .maybeSingle();

  if (existing) {
    await db
      .from('boss_participants')
      .update({ damage: existing.damage + damage })
      .eq('id', existing.id);
  } else {
    const { data: player } = await db
      .from('players')
      .select('username')
      .eq('user_id', userId)
      .maybeSingle();
    await db
      .from('boss_participants')
      .insert({ boss_id: bossId, user_id: userId, username: player?.username ?? 'Unknown', damage });
  }

  return {
    damage,
    bossDamage,
    newBossHp,
    maxHp:    boss.max_hp,
    bossName: boss.name,
    bossEmoji: boss.emoji,
    isDead:   newBossHp <= 0,
  };
}

// ── Resolve boss chết — tính reward cho tất cả ───────────────────────────────
async function resolveBossDeath(boss) {
  // Mark dead
  await db
    .from('boss_events')
    .update({ status: 'dead' })
    .eq('id', boss.id);

  // Lấy tất cả participants
  const { data: participants } = await db
    .from('boss_participants')
    .select('*')
    .eq('boss_id', boss.id)
    .order('damage', { ascending: false });

  if (!participants?.length) return [];

  const totalDamage = participants.reduce((s, p) => s + p.damage, 0);
  const results     = [];

  for (const p of participants) {
    const ratio      = p.damage / totalDamage;
    const expGain    = Math.floor(boss.exp_reward * (0.3 + ratio * 0.7));   // min 30%
    const goldGain   = Math.floor(boss.gold_reward * (0.3 + ratio * 0.7));  // min 30%

    // MVP (top damage) nhận double item
    const isMvp = p.user_id === participants[0].user_id;

    // Roll items
    const dropped = [];
    for (const reward of (boss.item_rewards || [])) {
      const rolls = isMvp ? 2 : 1;
      for (let i = 0; i < rolls; i++) {
        if (Math.random() < reward.chance) {
          await addItem(p.user_id, reward.item_id, reward.qty);
          dropped.push(`${ITEMS[reward.item_id]?.name ?? reward.item_id} x${reward.qty}`);
          break; // chỉ 1 lần drop per item type
        }
      }
    }

    const player = await getPlayer(p.user_id);
    if (player) {
      await updatePlayer(p.user_id, {
        gold:            player.gold + goldGain,
        stat_boss_hits:  (player.stat_boss_hits ?? 0) + 1,
        stat_gold_earned:(player.stat_gold_earned ?? 0) + goldGain,
      });
      const { levelUpMessages } = await addExp(p.user_id, expGain);

      // Guild EXP — feature #7
      if (player.guild_id) {
        const { addGuildExp } = require('./guildManager');
        await addGuildExp(player.guild_id, Math.floor(expGain / 5));
      }

      results.push({
        userId:        p.user_id,
        username:      p.username,
        damage:        p.damage,
        ratio:         Math.round(ratio * 100),
        expGain,
        goldGain,
        items:         dropped,
        isMvp,
        levelUpMessages,
      });
    }
  }

  return results;
}

// ── Auto-spawn scheduler ──────────────────────────────────────────────────────
async function startAutoSpawn(client) {
  const { data: cfg } = await db
    .from('bot_config')
    .select('value')
    .eq('key', 'boss_auto_interval_hours')
    .maybeSingle();

  const { data: channelCfg } = await db
    .from('bot_config')
    .select('value')
    .eq('key', 'boss_channel_id')
    .maybeSingle();

  if (!channelCfg?.value) {
    console.log('[Boss] No boss_channel_id set — auto-spawn disabled. Use /boss setchannel first.');
    return;
  }

  const pingRoleCfg = await db
    .from('bot_config')
    .select('value')
    .eq('key', 'boss_ping_role_id')
    .maybeSingle();

  const pingRoleId = pingRoleCfg?.value ?? null;

  const intervalHours = parseFloat(cfg?.value ?? '6');
  const intervalMs    = intervalHours * 60 * 60 * 1000;

  console.log(`[Boss] Auto-spawn every ${intervalHours}h in channel ${channelCfg.value}`);

  async function trySpawn() {
    const { boss, flavor, error } = await spawnBoss(channelCfg.value);
    if (error) {
      console.log('[Boss] Auto-spawn skipped:', error);
      return;
    }
    try {
      const channel = await client.channels.fetch(channelCfg.value);
      const { buildBossEmbed, buildBossButtons } = require('./bossEmbed');
      const ping = pingRoleId ? `<@&${pingRoleId}> ` : '';
      const msg = await channel.send({
        content: `${ping}${flavor}`,
        embeds:  [buildBossEmbed(boss, [])],
        components: [buildBossButtons(boss.id)],
      });
      await msg.pin().catch((e) => console.error('[Boss] Failed to pin auto-spawn message:', e?.message ?? e));
      await db
        .from('boss_events')
        .update({ message_id: msg.id })
        .eq('id', boss.id);

      scheduleBossExpiry(client, { ...boss, message_id: msg.id }, 6 * 60 * 60 * 1000);
      console.log(`[Boss] Auto-spawned: ${boss.name}`);
    } catch (e) {
      console.error('[Boss] Failed to announce:', e.message);
    }
  }

  setInterval(trySpawn, intervalMs);
}

// ── Boss expiry scheduler ─────────────────────────────────────────────────────

function scheduleBossExpiry(client, boss, delayMs) {
  setTimeout(async () => {
    // Kiểm tra boss còn active không
    const { data: current } = await db
      .from('boss_events')
      .select('status')
      .eq('id', boss.id)
      .maybeSingle();

    if (!current || current.status !== 'active') return;

    // Mark expired
    await db.from('boss_events').update({ status: 'dead' }).eq('id', boss.id);

    try {
      const ch  = await client.channels.fetch(boss.channel_id);
      const msg = boss.message_id ? await ch.messages.fetch(boss.message_id).catch(() => null) : null;

      const expiredEmbed = {
        title: `😤 ${boss.emoji} ${boss.name} Đã Bỏ Đi!`,
        description: `Không ai đủ dũng cảm đối mặt với **${boss.name}**...\nNó đã rút lui sau 6 tiếng chờ đợi!\n\n_Boss tiếp theo sẽ sớm xuất hiện!_`,
        color: 0x95a5a6,
      };

      if (msg) {
        await msg.unpin().catch((e) => console.error('[Boss] Failed to unpin expired boss:', e?.message ?? e));
        await msg.edit({ embeds: [expiredEmbed], components: [] }).catch(() => {});
      } else {
        await ch.send({ embeds: [expiredEmbed] }).catch(() => {});
      }
    } catch (e) {
      console.error('[Boss] Expiry notify error:', e.message);
    }
  }, delayMs);
}

// Reschedule boss expiry khi bot restart
async function rescheduleBossExpiry(client) {
  const { data: bosses } = await db
    .from('boss_events')
    .select('*')
    .eq('status', 'active')
    .not('expires_at', 'is', null);

  if (!bosses?.length) return;

  for (const boss of bosses) {
    const delay = Math.max(0, new Date(boss.expires_at).getTime() - Date.now());
    if (delay === 0) {
      // Đã hết hạn lúc bot offline
      await db.from('boss_events').update({ status: 'dead' }).eq('id', boss.id);
      console.log(`[Boss] Expired boss ${boss.id} cleaned up`);
    } else {
      scheduleBossExpiry(client, boss, delay);
      console.log(`[Boss] Boss ${boss.id} expires in ${Math.round(delay/60000)}m`);
    }
  }
}

module.exports = {
  BOSS_POOL,
  getActiveBoss,
  spawnBoss,
  attackBoss,
  resolveBossDeath,
  startAutoSpawn,
  scheduleBossExpiry,
  rescheduleBossExpiry,
};
