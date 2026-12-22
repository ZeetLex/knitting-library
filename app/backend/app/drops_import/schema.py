def ensure(conn):
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS drops_import_jobs (
        id TEXT PRIMARY KEY, requester_id TEXT NOT NULL, source_url TEXT NOT NULL,
        pattern_id INTEGER NOT NULL, cid INTEGER NOT NULL, status TEXT NOT NULL,
        stage TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        recipe_id TEXT NOT NULL DEFAULT '', error_code TEXT NOT NULL DEFAULT '',
        completed_assets INTEGER NOT NULL DEFAULT 0, total_assets INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_drops_jobs_requester ON drops_import_jobs(requester_id,created_at);
    CREATE TABLE IF NOT EXISTS recipe_sources (
        recipe_id TEXT PRIMARY KEY, provider TEXT NOT NULL, external_id TEXT NOT NULL,
        cid INTEGER NOT NULL, source_url TEXT NOT NULL,
        UNIQUE(provider,external_id,cid)
    );
    """)
