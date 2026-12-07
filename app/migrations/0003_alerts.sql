-- Overdue alerts. Additive only: new tables, no changes to existing tables or rows.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY, household_id TEXT NOT NULL, email TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('guardian','child')), child_id TEXT,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  created_at TEXT NOT NULL, disabled_at TEXT);
CREATE INDEX IF NOT EXISTS push_subs_hh ON push_subscriptions(household_id);
CREATE TABLE IF NOT EXISTS alert_settings (household_id TEXT PRIMARY KEY, settings TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS alert_sent (   -- one alert per chore item per day per type per audience
  household_id TEXT NOT NULL, child_id TEXT NOT NULL, day TEXT NOT NULL, item TEXT NOT NULL, type TEXT NOT NULL, audience TEXT NOT NULL,
  sent_at TEXT NOT NULL, PRIMARY KEY (household_id, child_id, day, item, type, audience));
