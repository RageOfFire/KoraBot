-- ─────────────────────────────────────────────────────────────────────────────
-- KoraBot RPG — Schema v3
-- Chạy trong Supabase SQL Editor sau schema_v2.sql
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Boss events ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS boss_events (
  id           BIGSERIAL PRIMARY KEY,
  name         TEXT        NOT NULL,
  emoji        TEXT        NOT NULL DEFAULT '👹',
  hp           INTEGER     NOT NULL,
  max_hp       INTEGER     NOT NULL,
  attack       INTEGER     NOT NULL,
  defense      INTEGER     NOT NULL,
  channel_id   TEXT        NOT NULL,          -- channel announce
  message_id   TEXT        DEFAULT NULL,      -- embed message để edit
  status       TEXT        NOT NULL DEFAULT 'active',  -- active | dead
  exp_reward   INTEGER     NOT NULL,
  gold_reward  INTEGER     NOT NULL,
  item_rewards JSONB       NOT NULL DEFAULT '[]',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ai đã đánh boss + tổng damage họ gây ra
CREATE TABLE IF NOT EXISTS boss_participants (
  id         BIGSERIAL PRIMARY KEY,
  boss_id    BIGINT  NOT NULL REFERENCES boss_events(id) ON DELETE CASCADE,
  user_id    TEXT    NOT NULL,
  username   TEXT    NOT NULL,
  damage     INTEGER NOT NULL DEFAULT 0,
  UNIQUE(boss_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_boss_participants_boss ON boss_participants(boss_id);

-- ── Thêm cột guild vào players ────────────────────────────────────────────────
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS guild_id BIGINT DEFAULT NULL;

-- ── Guilds ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS guilds (
  id           BIGSERIAL PRIMARY KEY,
  name         TEXT        NOT NULL UNIQUE,
  tag          TEXT        NOT NULL UNIQUE,    -- [TAG] tối đa 5 ký tự
  owner_id     TEXT        NOT NULL,
  description  TEXT        DEFAULT '',
  bank         INTEGER     NOT NULL DEFAULT 0, -- gold quỹ guild
  buff_atk     INTEGER     NOT NULL DEFAULT 0, -- bonus ATK cho thành viên
  buff_def     INTEGER     NOT NULL DEFAULT 0, -- bonus DEF cho thành viên
  buff_exp     FLOAT       NOT NULL DEFAULT 1.0, -- nhân EXP (1.0 = bình thường)
  level        INTEGER     NOT NULL DEFAULT 1,
  exp          INTEGER     NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Guild members ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS guild_members (
  id        BIGSERIAL PRIMARY KEY,
  guild_id  BIGINT  NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  user_id   TEXT    NOT NULL UNIQUE,
  username  TEXT    NOT NULL,
  role      TEXT    NOT NULL DEFAULT 'member', -- owner | officer | member
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guild_members_guild ON guild_members(guild_id);

-- ── Guild invites ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS guild_invites (
  id         BIGSERIAL PRIMARY KEY,
  guild_id   BIGINT      NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  user_id    TEXT        NOT NULL,
  invited_by TEXT        NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '10 minutes'),
  UNIQUE(guild_id, user_id)
);

-- ── Config bảng (lưu boss channel, boss spawn schedule...) ───────────────────
CREATE TABLE IF NOT EXISTS bot_config (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Mặc định: auto-spawn boss mỗi 6 tiếng
INSERT INTO bot_config (key, value)
VALUES ('boss_auto_interval_hours', '6')
ON CONFLICT (key) DO NOTHING;

-- ── Fix #1: combat_sessions thay thế in-memory Map ───────────────────────────
CREATE TABLE IF NOT EXISTS combat_sessions (
  user_id     TEXT PRIMARY KEY,
  state       JSONB        NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ── Fix #2: buff_expires_at cho guild buff ────────────────────────────────────
ALTER TABLE guilds
  ADD COLUMN IF NOT EXISTS buff_expires_at TIMESTAMPTZ DEFAULT NULL;

-- ── Fix #3: last_fight cho cooldown DB ───────────────────────────────────────
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS last_fight TIMESTAMPTZ DEFAULT NULL;

-- ── Feature #4: stats ─────────────────────────────────────────────────────────
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS stat_kills      INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_deaths     INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_boss_hits  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_duel_wins  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_duel_loss  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_gold_earned BIGINT  NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_gold_spent  BIGINT  NOT NULL DEFAULT 0;

-- ── Feature #6: boss_expires_at ──────────────────────────────────────────────
ALTER TABLE boss_events
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ DEFAULT NULL;

-- ── Chat history cho chatbot ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS chat_history (
  conversation_key  TEXT PRIMARY KEY,   -- 'dm_<userId>' hoặc 'thread_<threadId>'
  messages          JSONB NOT NULL DEFAULT '[]',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_history_updated ON chat_history(updated_at);

-- ── Equipment system ──────────────────────────────────────────────────────────

-- Slot trang bị đang mặc của player
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS equip_weapon    TEXT DEFAULT NULL,  -- item_id đang mặc
  ADD COLUMN IF NOT EXISTS equip_armor     TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS equip_accessory TEXT DEFAULT NULL;

-- Inventory equipment (tách riêng khỏi bảng inventory consumable)
CREATE TABLE IF NOT EXISTS equipment_inventory (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,
  obtained_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, item_id)   -- mỗi item chỉ có 1 cái (không stack)
);

CREATE INDEX IF NOT EXISTS idx_equip_inv_user ON equipment_inventory(user_id);

-- ── Gamble stats ──────────────────────────────────────────────────────────────
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS last_gamble     TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS stat_gamble_win BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_gamble_loss BIGINT NOT NULL DEFAULT 0;

-- ── Trivia stats ──────────────────────────────────────────────────────────────
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS stat_trivia_win  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stat_trivia_gold BIGINT  NOT NULL DEFAULT 0;

-- ── Dungeon system ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS dungeon_sessions (
  id           BIGSERIAL PRIMARY KEY,
  leader_id    TEXT        NOT NULL,
  channel_id   TEXT        NOT NULL,
  message_id   TEXT        DEFAULT NULL,
  status       TEXT        NOT NULL DEFAULT 'waiting', -- waiting|active|done
  room         INTEGER     NOT NULL DEFAULT 0,          -- 0=lobby, 1-3=rooms, 4=boss
  state        JSONB       DEFAULT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dungeon_members (
  id           BIGSERIAL PRIMARY KEY,
  session_id   BIGINT      NOT NULL REFERENCES dungeon_sessions(id) ON DELETE CASCADE,
  user_id      TEXT        NOT NULL,
  username     TEXT        NOT NULL,
  hp           INTEGER     NOT NULL,
  max_hp       INTEGER     NOT NULL,
  attack       INTEGER     NOT NULL,
  defense      INTEGER     NOT NULL,
  action       TEXT        DEFAULT NULL, -- hành động đã chọn trong lượt này
  UNIQUE(session_id, user_id)
);

-- Stats
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS stat_dungeon_clear INTEGER NOT NULL DEFAULT 0;
