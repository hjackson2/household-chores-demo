-- Household Chores & Allowance / multi-household schema (Cloudflare D1, SQLite). Every household-owned row carries household_id.
CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, tz TEXT NOT NULL DEFAULT 'America/New_York',
  kind TEXT NOT NULL DEFAULT 'live' CHECK (kind IN ('live','demo')), demo_owner TEXT,       -- demo households are private to one guardian
  configured INTEGER NOT NULL DEFAULT 1, example INTEGER NOT NULL DEFAULT 0, demo_now TEXT,   -- example/test data + frozen clock for fixtures
  plan TEXT NOT NULL DEFAULT 'beta', created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS households_demo ON households(demo_owner) WHERE kind = 'demo';
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id),
  guardian_id TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','guardian','viewer')),
  position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY (household_id, user_id));
CREATE INDEX IF NOT EXISTS memberships_user ON memberships(user_id);
CREATE TABLE IF NOT EXISTS invites (  -- stored as data only; nothing is sent
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE, email TEXT, role TEXT NOT NULL,
  token_hash TEXT NOT NULL, expires_at TEXT NOT NULL, created_by TEXT, accepted_by TEXT, status TEXT NOT NULL DEFAULT 'stored', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS children (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE, id TEXT NOT NULL, display_name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0, archived_at TEXT, created_at TEXT NOT NULL, PRIMARY KEY (household_id, id));
-- Settings timeline is the rules-engine source of truth (JSON per version). chores/chore_slots/chore_groups are a queryable projection of each version.
CREATE TABLE IF NOT EXISTS settings_versions (
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, effective_from TEXT NOT NULL, settings TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (household_id, child_id, effective_from), FOREIGN KEY (household_id, child_id) REFERENCES children(household_id, id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS chores (
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, effective_from TEXT NOT NULL, name TEXT NOT NULL, days TEXT NOT NULL,
  paused INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, how_to TEXT, deadline TEXT, note TEXT, position INTEGER NOT NULL,
  PRIMARY KEY (household_id, child_id, effective_from, name));
CREATE TABLE IF NOT EXISTS chore_slots (
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, effective_from TEXT NOT NULL, chore TEXT NOT NULL, label TEXT NOT NULL, time TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (household_id, child_id, effective_from, chore, label, time));
CREATE TABLE IF NOT EXISTS chore_groups (
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, effective_from TEXT NOT NULL, name TEXT NOT NULL, mode TEXT NOT NULL CHECK (mode IN ('one','each')), chores TEXT NOT NULL,
  PRIMARY KEY (household_id, child_id, effective_from, name));
CREATE TABLE IF NOT EXISTS marks (   -- append-only check-off log; row order (seq) is authoritative, last row wins
  seq INTEGER PRIMARY KEY AUTOINCREMENT, household_id TEXT NOT NULL, child_id TEXT NOT NULL, date TEXT NOT NULL, chore TEXT NOT NULL,
  status TEXT NOT NULL, by_name TEXT NOT NULL, by_email TEXT, comment TEXT NOT NULL DEFAULT '', ts TEXT NOT NULL,
  op_id TEXT, queued_at TEXT, photo_id TEXT, source TEXT NOT NULL DEFAULT 'app',
  FOREIGN KEY (household_id, child_id) REFERENCES children(household_id, id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS marks_child ON marks(household_id, child_id, seq);
CREATE UNIQUE INDEX IF NOT EXISTS marks_op ON marks(household_id, child_id, op_id) WHERE op_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS weeks (   -- computed cache, refreshed after every write
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, week_start TEXT NOT NULL, misses INTEGER NOT NULL, deduction REAL NOT NULL,
  bonus REAL NOT NULL, payout REAL NOT NULL, screen_next REAL NOT NULL, practice INTEGER NOT NULL, complete INTEGER NOT NULL, computed_at TEXT NOT NULL,
  PRIMARY KEY (household_id, child_id, week_start));
CREATE TABLE IF NOT EXISTS payouts (  -- for 'mark as paid' (not in the UI yet)
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL, child_id TEXT NOT NULL, week_start TEXT NOT NULL, amount REAL NOT NULL,
  approved_by TEXT, paid_at TEXT, UNIQUE (household_id, child_id, week_start));
CREATE TABLE IF NOT EXISTS photos (   -- metadata only; JPEG bytes stay in KV with a 14-day TTL
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL, child_id TEXT NOT NULL, date TEXT NOT NULL, chore TEXT NOT NULL, by_name TEXT NOT NULL,
  ts TEXT NOT NULL, status TEXT NOT NULL, comment TEXT NOT NULL DEFAULT '', expires TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT);
CREATE INDEX IF NOT EXISTS photos_child ON photos(household_id, child_id, date);
CREATE TABLE IF NOT EXISTS audit_log (  -- kind: settings | household | reset. Reset rows survive every reset.
  id INTEGER PRIMARY KEY AUTOINCREMENT, household_id TEXT NOT NULL, child_id TEXT, kind TEXT NOT NULL, actor TEXT, actor_email TEXT,
  ts TEXT NOT NULL, payload TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_hh ON audit_log(household_id, kind, id);
CREATE TABLE IF NOT EXISTS archives (  -- 'Start setup over -> keep history' snapshots (read-only)
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL, taken_at TEXT NOT NULL, by_name TEXT, name TEXT, children TEXT NOT NULL, snapshot TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS archives_hh ON archives(household_id, taken_at);
