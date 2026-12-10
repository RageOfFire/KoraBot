-- ─────────────────────────────────────────────────────────────────────────────
-- KoraBot RPG — Supabase Schema
-- Chạy file này trong Supabase SQL Editor (Database > SQL Editor > New query)
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Players ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS players (
  user_id      TEXT PRIMARY KEY,
  username     TEXT NOT NULL,
  hp           INTEGER NOT NULL DEFAULT 100,
  max_hp       INTEGER NOT NULL DEFAULT 100,
  attack       INTEGER NOT NULL DEFAULT 12,
  defense      INTEGER NOT NULL DEFAULT 5,
  level        INTEGER NOT NULL DEFAULT 1,
  exp          INTEGER NOT NULL DEFAULT 0,
  exp_needed   INTEGER NOT NULL DEFAULT 100,
  gold         INTEGER NOT NULL DEFAULT 50,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS players_updated_at ON players;
CREATE TRIGGER players_updated_at
  BEFORE UPDATE ON players
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── Inventory ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS inventory (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
  item_id    TEXT NOT NULL,   -- 'potion' | 'attack_brew' | 'smoke_bomb'
  quantity   INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  UNIQUE(user_id, item_id)
);

-- ── RLS (Row Level Security) — tắt cho bot dùng service key ──────────────────
ALTER TABLE players   DISABLE ROW LEVEL SECURITY;
ALTER TABLE inventory DISABLE ROW LEVEL SECURITY;

-- ── Indexes ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_inventory_user ON inventory(user_id);
CREATE INDEX IF NOT EXISTS idx_players_level  ON players(level DESC);

-- ── Sample data (optional — xoá nếu không cần) ───────────────────────────────
-- INSERT INTO players (user_id, username) VALUES ('000000000000000001', 'TestPlayer');
-- INSERT INTO inventory (user_id, item_id, quantity) VALUES ('000000000000000001', 'potion', 3);
