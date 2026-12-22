"""Idempotent migration from recipe sessions to optional-recipe projects."""


def migrate_projects(conn):
    conn.commit()
    conn.execute("PRAGMA foreign_keys=OFF")
    try:
        conn.execute("BEGIN IMMEDIATE")
        columns = {row[1]: row for row in conn.execute("PRAGMA table_info(project_sessions)")}
        if columns["recipe_id"][3]:
            sql = conn.execute("SELECT sql FROM sqlite_master WHERE name='project_sessions'").fetchone()[0]
            import re
            sql = re.sub(r"recipe_id\s+TEXT\s+NOT NULL", "recipe_id TEXT", sql)
            sql = sql.replace("project_sessions", "project_sessions_new", 1)
            conn.execute(sql)
            names = ",".join(columns)
            conn.execute(f"INSERT INTO project_sessions_new ({names}) SELECT {names} FROM project_sessions")
            conn.execute("DROP TABLE project_sessions")
            conn.execute("ALTER TABLE project_sessions_new RENAME TO project_sessions")
        feedback_columns = {row[1]: row for row in conn.execute("PRAGMA table_info(project_feedback)")}
        if feedback_columns["recipe_id"][3]:
            import re
            sql = conn.execute("SELECT sql FROM sqlite_master WHERE name='project_feedback'").fetchone()[0]
            sql = re.sub(r"recipe_id\s+TEXT\s+NOT NULL", "recipe_id TEXT", sql)
            conn.execute(sql.replace("project_feedback", "project_feedback_new", 1))
            names = ",".join(feedback_columns)
            conn.execute(f"INSERT INTO project_feedback_new ({names}) SELECT {names} FROM project_feedback")
            conn.execute("DROP TABLE project_feedback")
            conn.execute("ALTER TABLE project_feedback_new RENAME TO project_feedback")
            conn.execute("CREATE INDEX idx_project_feedback_rid ON project_feedback(recipe_id)")
            conn.execute("CREATE INDEX idx_project_feedback_sid ON project_feedback(session_id)")
        for name in ("name", "size", "designer", "needle_sizes", "notes"):
            if name not in columns:
                conn.execute(f"ALTER TABLE project_sessions ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
        if "progress_percent" not in columns:
            conn.execute("ALTER TABLE project_sessions ADD COLUMN progress_percent INTEGER NOT NULL DEFAULT 0")
            conn.execute("UPDATE project_sessions SET progress_percent=100 WHERE finished_at IS NOT NULL")
        if "short_note" not in columns:
            conn.execute("ALTER TABLE project_sessions ADD COLUMN short_note TEXT NOT NULL DEFAULT ''")
        if "archived_at" not in columns:
            conn.execute("ALTER TABLE project_sessions ADD COLUMN archived_at TEXT")
        conn.execute("UPDATE project_sessions SET name=COALESCE((SELECT title FROM recipes WHERE recipes.id=recipe_id), 'Project') WHERE name=''")
        conn.execute("""CREATE TABLE IF NOT EXISTS project_yarns (
            project_id TEXT NOT NULL REFERENCES project_sessions(id) ON DELETE CASCADE,
            position INTEGER NOT NULL, yarn_id TEXT REFERENCES yarns(id),
            yarn_colour_id TEXT REFERENCES yarn_colours(id), name TEXT NOT NULL DEFAULT '',
            colour TEXT NOT NULL DEFAULT '', PRIMARY KEY(project_id, position))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS project_tags (
            project_id TEXT NOT NULL REFERENCES project_sessions(id) ON DELETE CASCADE,
            tag TEXT NOT NULL, PRIMARY KEY(project_id, tag))""")
        conn.execute("""CREATE TABLE IF NOT EXISTS project_knitting_tools (
            project_id TEXT NOT NULL REFERENCES project_sessions(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id), data_json TEXT NOT NULL DEFAULT '{}',
            updated_at TEXT NOT NULL, PRIMARY KEY(project_id, user_id))""")
        # Run once, including projects whose yarn is subsequently removed by the user.
        if "name" not in columns:
            conn.execute("""INSERT INTO project_yarns SELECT ps.id,0,ps.yarn_id,ps.yarn_colour_id,
                COALESCE(y.name,''),COALESCE(c.name,'') FROM project_sessions ps
                LEFT JOIN yarns y ON y.id=ps.yarn_id LEFT JOIN yarn_colours c ON c.id=ps.yarn_colour_id
                WHERE ps.yarn_id IS NOT NULL""")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_project_sessions_rid ON project_sessions(recipe_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_project_sessions_user ON project_sessions(recipe_id,user_id,finished_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_projects_dates ON project_sessions(finished_at,started_at)")
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.execute("PRAGMA foreign_keys=ON")
