"""Additive schema; called on beta's normal database initialization path."""


def ensure(conn):
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS guides (
      recipe_id TEXT PRIMARY KEY, version INTEGER NOT NULL, guide TEXT NOT NULL,
      built_at TEXT NOT NULL, built_by TEXT NOT NULL, source_fingerprint TEXT NOT NULL,
      schema_version TEXT NOT NULL DEFAULT '0.2', report TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS guide_jobs (
      id TEXT PRIMARY KEY, recipe_id TEXT NOT NULL, status TEXT NOT NULL,
      requester_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
      started_at TEXT, finished_at TEXT, last_event TEXT NOT NULL DEFAULT '{}',
      events TEXT NOT NULL DEFAULT '[]', error TEXT NOT NULL DEFAULT '',
      source_fingerprint TEXT NOT NULL, config_snapshot TEXT NOT NULL,
      approved_by TEXT NOT NULL DEFAULT '', connection_id TEXT NOT NULL DEFAULT '',
      cancel_requested INTEGER NOT NULL DEFAULT 0, dismissed INTEGER NOT NULL DEFAULT 0,
      checkpoints TEXT NOT NULL DEFAULT '{}', report TEXT NOT NULL DEFAULT '{}');
    CREATE UNIQUE INDEX IF NOT EXISTS guide_jobs_active_recipe ON guide_jobs(recipe_id)
      WHERE status IN ('queued','running','awaiting_approval');
    CREATE TABLE IF NOT EXISTS guide_preferences (
      recipe_id TEXT NOT NULL, user_id TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY(recipe_id,user_id));
    """)

    if 'language' not in {row[1] for row in conn.execute('PRAGMA table_info(guide_jobs)')}:
        conn.execute("ALTER TABLE guide_jobs ADD COLUMN language TEXT NOT NULL DEFAULT 'en'")
        conn.commit()
