-- Child PIN sign-in. Additive only: one new table, nothing existing changes.
-- Stores ONLY a salted PBKDF2 hash (peppered with a Worker secret), never the PIN. session_version bumps revoke every child-device session.
CREATE TABLE IF NOT EXISTS child_pins (
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, iterations INTEGER NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1, fails INTEGER NOT NULL DEFAULT 0, lockouts INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
  updated_by TEXT, updated_at TEXT NOT NULL,
  PRIMARY KEY (household_id, child_id),
  FOREIGN KEY (household_id, child_id) REFERENCES children(household_id, id) ON DELETE CASCADE);
