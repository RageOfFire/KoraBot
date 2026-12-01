/**
 * GUILD MANAGER
 * Helper functions cho hệ thống guild
 */

const { supabase } = require('./supabase');

// Guild level thresholds và buffs tương ứng
const GUILD_LEVELS = [
  { level: 1, expNeeded: 0,    buffAtk: 0, buffDef: 0, buffExp: 1.0, maxMembers: 10 },
  { level: 2, expNeeded: 500,  buffAtk: 2, buffDef: 1, buffExp: 1.05, maxMembers: 15 },
  { level: 3, expNeeded: 1500, buffAtk: 4, buffDef: 2, buffExp: 1.10, maxMembers: 20 },
  { level: 4, expNeeded: 3500, buffAtk: 7, buffDef: 4, buffExp: 1.15, maxMembers: 25 },
  { level: 5, expNeeded: 7000, buffAtk: 10, buffDef: 6, buffExp: 1.20, maxMembers: 30 },
];

function getGuildLevel(exp) {
  let current = GUILD_LEVELS[0];
  for (const lvl of GUILD_LEVELS) {
    if (exp >= lvl.expNeeded) current = lvl;
  }
  return current;
}

function getNextLevel(currentLevel) {
  return GUILD_LEVELS.find((l) => l.level === currentLevel + 1) ?? null;
}

async function getGuild(guildId) {
  const { data } = await supabase
    .from('guilds')
    .select('*')
    .eq('id', guildId)
    .maybeSingle();
  return data;
}

async function getGuildByName(name) {
  const { data } = await supabase
    .from('guilds')
    .select('*')
    .ilike('name', name)
    .maybeSingle();
  return data;
}

async function getGuildMembers(guildId) {
  const { data } = await supabase
    .from('guild_members')
    .select('*')
    .eq('guild_id', guildId)
    .order('role')
    .order('joined_at');
  return data ?? [];
}

async function getPlayerGuild(userId) {
  const { data: member } = await supabase
    .from('guild_members')
    .select('guild_id')
    .eq('user_id', userId)
    .maybeSingle();
  if (!member) return null;
  return getGuild(member.guild_id);
}

async function addGuildExp(guildId, expGain) {
  const guild = await getGuild(guildId);
  if (!guild) return;

  const newExp      = guild.exp + expGain;
  const levelInfo   = getGuildLevel(newExp);

  if (levelInfo.level !== guild.level) {
    // Level up guild!
    await supabase
      .from('guilds')
      .update({
        exp:      newExp,
        level:    levelInfo.level,
        buff_atk: levelInfo.buffAtk,
        buff_def: levelInfo.buffDef,
        buff_exp: levelInfo.buffExp,
      })
      .eq('id', guildId);
    return { levelUp: true, newLevel: levelInfo.level, levelInfo };
  }

  await supabase
    .from('guilds')
    .update({ exp: newExp })
    .eq('id', guildId);
  return { levelUp: false };
}

// ── Guild buff reset scheduler ────────────────────────────────────────────────

function scheduleGuildBuffReset(guildId, lvlInfo, delayMs) {
  setTimeout(async () => {
    // Double-check expires_at trong DB trước khi reset
    // (tránh reset sớm nếu buff được gia hạn)
    const guild = await getGuild(guildId);
    if (!guild?.buff_expires_at) return;

    const expiresAt = new Date(guild.buff_expires_at).getTime();
    if (Date.now() < expiresAt - 5000) return; // còn hơn 5s → chưa hết hạn

    await supabase.from('guilds').update({
      buff_atk:      lvlInfo.buffAtk,
      buff_def:      lvlInfo.buffDef,
      buff_exp:      lvlInfo.buffExp,
      buff_expires_at: null,
    }).eq('id', guildId);
    console.log(`[Guild] Buff reset for guild ${guildId}`);
  }, delayMs);
}

// Gọi khi bot khởi động — reschedule tất cả guild buff chưa hết hạn
async function rescheduleGuildBuffs() {
  const { data: guilds } = await supabase
    .from('guilds')
    .select('*')
    .not('buff_expires_at', 'is', null);

  if (!guilds?.length) return;
  console.log(`[Guild] Rescheduling ${guilds.length} active buffs...`);

  for (const guild of guilds) {
    const expiresAt = new Date(guild.buff_expires_at).getTime();
    const delay     = Math.max(0, expiresAt - Date.now());
    const lvlInfo   = getGuildLevel(guild.exp);

    if (delay === 0) {
      // Đã hết hạn lúc bot offline → reset ngay
      await supabase.from('guilds').update({
        buff_atk:      lvlInfo.buffAtk,
        buff_def:      lvlInfo.buffDef,
        buff_exp:      lvlInfo.buffExp,
        buff_expires_at: null,
      }).eq('id', guild.id);
    } else {
      scheduleGuildBuffReset(guild.id, lvlInfo, delay);
      console.log(`[Guild] Guild ${guild.id} buff expires in ${Math.round(delay/60000)}m`);
    }
  }
}

module.exports = {
  GUILD_LEVELS,
  getGuildLevel,
  getNextLevel,
  getGuild,
  getGuildByName,
  getGuildMembers,
  getPlayerGuild,
  addGuildExp,
  scheduleGuildBuffReset,
  rescheduleGuildBuffs,
};
