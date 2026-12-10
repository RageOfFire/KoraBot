-- ─────────────────────────────────────────────────────────────────────────────
-- KoraBot RPG — Schema v2 (thêm vào sau schema.sql)
-- Chạy trong Supabase SQL Editor
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Thêm cột daily vào players ───────────────────────────────────────────────
ALTER TABLE players
  ADD COLUMN IF NOT EXISTS last_daily    TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS daily_streak  INTEGER     DEFAULT 0;

-- ── Function tính rank người chơi ────────────────────────────────────────────
-- Dùng cho /top để hiện "Rank của bạn: #X"
CREATE OR REPLACE FUNCTION get_player_rank(p_user_id TEXT, p_sort TEXT)
RETURNS TABLE(rank BIGINT) AS $$
BEGIN
  IF p_sort = 'gold' THEN
    RETURN QUERY
      SELECT COUNT(*) + 1
      FROM players
      WHERE gold > (SELECT gold FROM players WHERE user_id = p_user_id);
  ELSE
    RETURN QUERY
      SELECT COUNT(*) + 1
      FROM players
      WHERE level > (SELECT level FROM players WHERE user_id = p_user_id)
         OR (level = (SELECT level FROM players WHERE user_id = p_user_id)
             AND exp > (SELECT exp FROM players WHERE user_id = p_user_id));
  END IF;
END;
$$ LANGUAGE plpgsql;

-- ── Bảng explore_jobs — lưu job đang chạy, restart-safe ──────────────────────
CREATE TABLE IF NOT EXISTS explore_jobs (
  id           BIGSERIAL PRIMARY KEY,
  user_id      TEXT        NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
  channel_id   TEXT        NOT NULL,
  finish_at    TIMESTAMPTZ NOT NULL,
  collected    BOOLEAN     NOT NULL DEFAULT FALSE,
  result       JSONB       DEFAULT NULL,   -- null = chưa resolve
  UNIQUE(user_id)                          -- 1 job / người
);

CREATE INDEX IF NOT EXISTS idx_explore_finish ON explore_jobs(finish_at)
  WHERE collected = FALSE;

-- ── Bảng duel_sessions — lưu duel đang diễn ra ───────────────────────────────
CREATE TABLE IF NOT EXISTS duel_sessions (
  id             BIGSERIAL PRIMARY KEY,
  challenger_id  TEXT        NOT NULL,
  target_id      TEXT        NOT NULL,
  channel_id     TEXT        NOT NULL,
  message_id     TEXT        DEFAULT NULL,
  status         TEXT        NOT NULL DEFAULT 'pending',  -- pending | active | done
  state          JSONB       DEFAULT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(challenger_id),
  UNIQUE(target_id)
);
