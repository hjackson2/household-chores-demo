-- Child sign-in (child sign-in). Additive only: one new table, no changes to existing tables or rows.
-- Maps a child's own sign-in email to that child's profile. The deploy-time gate is the Worker var CHILD_LOGINS.
CREATE TABLE IF NOT EXISTS child_logins (
  email TEXT PRIMARY KEY, household_id TEXT NOT NULL, child_id TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL,
  FOREIGN KEY (household_id, child_id) REFERENCES children(household_id, id) ON DELETE CASCADE);
