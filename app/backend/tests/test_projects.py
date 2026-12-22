import sqlite3
import unittest
from contextlib import closing
from fastapi import HTTPException
import test_recipe_tags as fixture
from test_recipe_tags import foundation, repository
from app import projects
from app.db.projects import migrate_projects


class ProjectTests(unittest.TestCase):
    setUp = fixture.RecipeTagTests.setUp

    def create(self, **fields):
        return projects.create_project({"name": "Winter cardigan", **fields}, self.user)

    def test_standalone_lifecycle_and_multiple_yarns(self):
        p = self.create(yarns=[{"name": "Wool", "colour": "Blue"}, {"name": "Silk", "colour": "Cream"}], tags=["gift", "gift"])
        self.assertIsNone(p["recipe"])
        self.assertEqual(len(p["yarns"]), 2)
        self.assertEqual(p["tags"], ["gift"])
        done = projects.complete_project(p["id"], self.user)
        self.assertEqual(done["status"], "finished")
        self.assertEqual(projects.resume_project(p["id"], self.user)["started_at"], p["started_at"])

    def test_recipe_starter_saves_details_and_updates_stock_atomically(self):
        with closing(foundation.get_db()) as conn, conn:
            conn.execute("INSERT INTO yarns (id,name,created_date) VALUES ('wool','Wool','2026-01-01')")
            conn.execute("""INSERT INTO inventory_items (id,type,yarn_id,name,quantity,created_date)
                VALUES ('stash','yarn','wool','Wool stash',4,'2026-01-01')""")
        request = {"project": {
            "name": "Winter socks", "size": "M", "designer": "Designer", "needle_sizes": "3 mm",
            "short_note": "Use contrast cuffs", "tags": ["gift"],
            "yarns": [{"yarn_id": "wool"}, {"name": "Silk", "colour": "Cream"}],
        }, "inventory_uses": [{"item_id": "stash", "yarn_index": 0, "quantity": 2}]}
        invalid = {**request, "inventory_uses": request["inventory_uses"] * 3}
        with self.assertRaises(HTTPException) as rejected:
            repository.start_project("socks", invalid, self.user)
        self.assertEqual(rejected.exception.status_code, 409)
        self.assertEqual(projects.list_projects(self.user)["projects"], [])
        updated = repository.start_project("socks", request, self.user)
        saved = projects.get_project(updated["started_project_id"], self.user)
        self.assertEqual(saved["recipe_id"], "socks")
        self.assertEqual(saved["name"], "Winter socks")
        self.assertEqual(saved["short_note"], "Use contrast cuffs")
        self.assertEqual([yarn["name"] for yarn in saved["yarns"]], ["Wool", "Silk"])
        quick = repository.start_project("hat", {"project": {}}, self.user)
        self.assertEqual(projects.get_project(quick["started_project_id"], self.user)["name"], "Hat")
        with closing(foundation.get_db()) as conn:
            self.assertEqual(conn.execute("SELECT quantity FROM inventory_items WHERE id='stash'").fetchone()[0], 2)
            self.assertEqual([tuple(row) for row in conn.execute("SELECT session_id, change FROM inventory_log")], [(saved["id"], -2)])

    def test_duplicate_recipe_projects_and_explicit_finish(self):
        a = self.create(recipe_id="socks")
        b = self.create(recipe_id="socks")
        with self.assertRaises(HTTPException):
            repository.finish_project("socks", {}, self.user)
        projects.complete_project(a["id"], self.user)
        self.assertEqual(projects.get_project(b["id"], self.user)["status"], "active")
        projects.resume_project(a["id"], self.user)
        self.assertEqual(len(projects.list_projects(self.user)["projects"]), 2)

    def test_link_detach_and_recipe_deletion_preserve_details(self):
        p = self.create(notes="Keep this", yarns=[{"name": "Wool"}])
        linked = projects.link_project_recipe(p["id"], {"recipe_id": "hat"}, self.user)
        self.assertEqual(linked["started_at"], p["started_at"])
        self.assertEqual(linked["recipe"]["id"], "hat")
        projects.link_project_recipe(p["id"], {"recipe_id": None}, self.user)
        projects.link_project_recipe(p["id"], {"recipe_id": "hat"}, self.user)
        repository.delete_recipe("hat", self.user)
        saved = projects.get_project(p["id"], self.user)
        self.assertIsNone(saved["recipe"])
        self.assertEqual(saved["notes"], "Keep this")
        self.assertEqual(saved["yarns"], p["yarns"])

    def test_household_visibility_and_owner_permissions(self):
        p = self.create()
        other = {"id": "other", "username": "Other", "is_admin": False}
        self.assertFalse(projects.get_project(p["id"], other)["can_edit"])
        self.assertEqual(len(projects.list_projects(other)["projects"]), 1)
        for action in (lambda: projects.update_project(p["id"], {"name": "Changed"}, other), lambda: projects.remove_project(p["id"], other), lambda: projects.complete_project(p["id"], other)):
            with self.assertRaises(HTTPException) as error:
                action()
            self.assertEqual(error.exception.status_code, 403)

    def test_invalid_updates_roll_back(self):
        p = self.create()
        for data in ({"name": ""}, {"started_at": "bad"}, {"finished_at": "2000-01-01"}, {"recipe_id": "missing"}, {"yarns": [{"name": "Wool", "yarn_colour_id": "missing"}]}, {"tags": [123]}):
            with self.assertRaises(HTTPException):
                projects.update_project(p["id"], data, self.user)
            self.assertEqual(projects.get_project(p["id"], self.user)["name"], p["name"])

    def test_legacy_date_edit_preserves_manual_yarns(self):
        p = self.create(recipe_id="socks", yarns=[{"name": "Wool"}, {"name": "Silk"}])
        repository.update_project_session("socks", p["id"], {"started_at": "2026-01-01T12:00:00Z"}, self.user)
        self.assertEqual(projects.get_project(p["id"], self.user)["yarns"], p["yarns"])

    def test_invalid_create_does_not_leave_a_project(self):
        with self.assertRaises(HTTPException):
            self.create(name="")
        self.assertEqual(projects.list_projects(self.user)["projects"], [])

    def test_delete_cascades_metadata_and_retains_stock_history(self):
        p = self.create(tags=["gift"], yarns=[{"name": "Wool"}])
        with closing(foundation.get_db()) as conn, conn:
            conn.execute("INSERT INTO inventory_items(id,name,quantity,created_date) VALUES ('stock','Wool',7,'2026-01-01')")
            conn.execute("INSERT INTO inventory_log(id,item_id,change,session_id,created_at) VALUES ('log','stock',-1,?,'2026-01-01')", (p["id"],))
        projects.remove_project(p["id"], self.user)
        with closing(foundation.get_db()) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM project_yarns").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM project_tags").fetchone()[0], 0)
            self.assertIsNone(conn.execute("SELECT session_id FROM inventory_log").fetchone()[0])
            self.assertEqual(conn.execute("SELECT quantity FROM inventory_items").fetchone()[0], 7)

    def test_migration_is_repeatable_and_does_not_restore_removed_yarns(self):
        p = self.create(yarns=[{"name": "Wool"}])
        projects.update_project(p["id"], {"yarns": []}, self.user)
        foundation.init_db()
        foundation.init_db()
        self.assertEqual(projects.get_project(p["id"], self.user)["yarns"], [])

    def test_progress_short_note_and_finish_paths(self):
        p = self.create(progress_percent=55, short_note="Sleeves", notes="Full notes")
        self.assertEqual(p["progress_percent"], 55)
        for value in (-1, 101, 2.5, True, "50"):
            with self.assertRaises(HTTPException):
                projects.update_project(p["id"], {"progress_percent": value}, self.user)
        with self.assertRaises(HTTPException):
            projects.update_project(p["id"], {"short_note": "a" * 501}, self.user)
        done = projects.complete_project(p["id"], self.user)
        self.assertEqual(done["progress_percent"], 100)
        reopened = projects.resume_project(p["id"], self.user)
        self.assertEqual(reopened["progress_percent"], 100)
        self.assertEqual(reopened["short_note"], "Sleeves")
        self.assertEqual(reopened["notes"], "Full notes")
        linked = self.create(recipe_id="hat", progress_percent=12)
        repository.finish_project("hat", {"session_id": linked["id"]}, self.user)
        self.assertEqual(projects.get_project(linked["id"], self.user)["progress_percent"], 100)

    def test_copy_resets_work_and_keeps_setup(self):
        p = self.create(recipe_id="socks", progress_percent=65, notes="Private work", short_note="Summary",
                        size="M", tags=["gift"], yarns=[{"name": "Wool"}])
        projects.archive_project(p["id"], self.user)
        copy = projects.copy_project(p["id"], {"name": "New socks"}, self.user)
        self.assertNotEqual(copy["id"], p["id"])
        for key in ("recipe_id", "size", "tags", "yarns"):
            self.assertEqual(copy[key], p[key])
        self.assertEqual(copy["progress_percent"], 0)
        self.assertEqual(copy["notes"], "")
        self.assertEqual(copy["short_note"], "")
        self.assertIsNone(copy["finished_at"])
        self.assertIsNone(copy["archived_at"])
        self.assertFalse(projects.get_project_knitting_tools(copy["id"], self.user)["exists"])

    def test_archive_preserves_state_and_excludes_recipe_active_status(self):
        p = self.create(recipe_id="socks", progress_percent=35, short_note="Keep")
        archived = projects.archive_project(p["id"], self.user)
        self.assertTrue(archived["archived_at"])
        self.assertEqual(archived["started_at"], p["started_at"])
        self.assertEqual(archived["progress_percent"], 35)
        self.assertIsNone(repository.get_recipe("socks", self.user)["active_session_id"])
        active = repository.list_recipes(status="active", current_user=self.user)["recipes"]
        finished = repository.list_recipes(status="finished", current_user=self.user)["recipes"]
        self.assertNotIn("socks", [r["id"] for r in active])
        self.assertNotIn("socks", [r["id"] for r in finished])
        projects.restore_project(p["id"], self.user)
        self.assertEqual(repository.get_recipe("socks", self.user)["active_session_id"], p["id"])
        with closing(foundation.get_db()) as conn:
            migrate_projects(conn)
            migrate_projects(conn)
        self.assertEqual(projects.get_project(p["id"], self.user)["short_note"], "Keep")

    def test_archive_progress_permissions(self):
        p = self.create()
        other = {"id": "reader", "username": "Reader", "is_admin": False}
        for action in (lambda: projects.archive_project(p["id"], other),
                       lambda: projects.restore_project(p["id"], other),
                       lambda: projects.update_project(p["id"], {"progress_percent": 80}, other)):
            with self.assertRaises(HTTPException) as error:
                action()
            self.assertEqual(error.exception.status_code, 403)


class ProjectToolsTests(unittest.TestCase):
    def setUp(self):
        fixture.RecipeTagTests.setUp(self)
        self.other = {"id": "other", "username": "Other", "is_admin": False}
        with closing(foundation.get_db()) as conn, conn:
            for user in (self.user, self.other):
                conn.execute("INSERT INTO users(id,username,password_hash,created_date) VALUES (?,?,?,'2026-01-01')", (user["id"], user["username"], "test-only"))

    def create(self, **fields):
        return projects.create_project({"name": "Tool project", **fields}, self.user)

    def save(self, project, row, user=None, **fields):
        return projects.save_project_knitting_tools(project["id"], {"data": {"currentRow": row, "noteSheet": "Sleeve"}, **fields}, user or self.user)

    def test_standalone_tools_are_independent_per_user_and_project(self):
        a, b = self.create(), self.create()
        self.save(a, 12)
        self.save(a, 3, self.other)
        self.assertEqual(projects.get_project_knitting_tools(a["id"], self.user)["data"]["currentRow"], 12)
        self.assertEqual(projects.get_project_knitting_tools(a["id"], self.other)["data"]["currentRow"], 3)
        self.assertFalse(projects.get_project_knitting_tools(b["id"], self.user)["exists"])

    def test_list_summarizes_active_milestones_from_the_viewers_tools(self):
        standalone = self.create()
        linked = self.create(recipe_id="socks")
        finished = self.create()
        archived = self.create()
        for project in (standalone, finished, archived):
            projects.save_project_knitting_tools(project["id"], {"data": {
                "row": 4, "roundGoal": 12, "roundGoalMetric": "row", "noteSheet": "Personal",
            }}, self.user)
        repository.save_recipe_knitting_tools("socks", {"data": {
            "currentRow": 8, "completedRounds": 3, "roundGoal": 10,
        }}, self.user)
        projects.complete_project(finished["id"], self.user)
        projects.update_project(archived["id"], {"archived_at": "2026-01-01T00:00:00"}, self.user)

        def milestones(user):
            return {p["id"]: p["milestone"] for p in projects.list_projects(user)["projects"]}

        self.assertEqual(milestones(self.user), {
            standalone["id"]: {"metric": "row", "current": 4, "target": 12},
            linked["id"]: {"metric": "rounds", "current": 3, "target": 10},
            finished["id"]: None,
            archived["id"]: None,
        })
        self.assertTrue(all(value is None for value in milestones(self.other).values()))

    def test_linking_seeds_empty_recipe_and_shares_its_tools(self):
        p = self.create()
        self.save(p, 12)
        projects.link_project_recipe(p["id"], {"recipe_id": "socks"}, self.user)
        self.assertEqual(repository.get_recipe_knitting_tools("socks", self.user)["data"]["currentRow"], 12)
        self.save(p, 13)
        self.assertEqual(repository.get_recipe_knitting_tools("socks", self.user)["data"]["currentRow"], 13)
        repository.save_recipe_knitting_tools("socks", {"data": {"currentRow": 14}}, self.user)
        self.assertEqual(projects.get_project_knitting_tools(p["id"], self.user)["data"]["currentRow"], 14)

    def test_existing_recipe_tools_win_and_detach_preserves_latest_state(self):
        repository.save_recipe_knitting_tools("socks", {"data": {"currentRow": 40}}, self.user)
        p = self.create()
        self.save(p, 12)
        projects.link_project_recipe(p["id"], {"recipe_id": "socks"}, self.user)
        self.assertEqual(projects.get_project_knitting_tools(p["id"], self.user)["data"]["currentRow"], 40)
        self.save(p, 41)
        projects.link_project_recipe(p["id"], {"recipe_id": None}, self.user)
        self.assertEqual(projects.get_project_knitting_tools(p["id"], self.user)["data"]["currentRow"], 41)
        self.save(p, 42, recipe_id=None)
        self.assertEqual(repository.get_recipe_knitting_tools("socks", self.user)["data"]["currentRow"], 41)

    def test_deleting_recipe_preserves_tools_on_all_its_projects(self):
        a, b = self.create(recipe_id="hat"), self.create(recipe_id="hat")
        self.save(a, 20)
        repository.delete_recipe("hat", self.user)
        for project in (a, b):
            result = projects.get_project_knitting_tools(project["id"], self.user)
            self.assertIsNone(result["recipeId"])
            self.assertEqual(result["data"]["currentRow"], 20)

    def test_stale_standalone_save_cannot_overwrite_attached_recipe(self):
        p = self.create(recipe_id="hat")
        self.save(p, 20)
        with self.assertRaises(HTTPException) as error:
            self.save(p, 0, recipe_id=None)
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(projects.get_project_knitting_tools(p["id"], self.user)["data"]["currentRow"], 20)

    def test_tool_payload_limits_and_project_deletion(self):
        p = self.create()
        with self.assertRaises(HTTPException) as error:
            projects.save_project_knitting_tools(p["id"], {"data": {"noteSheet": "x" * 200001}}, self.user)
        self.assertEqual(error.exception.status_code, 413)
        self.save(p, 1)
        projects.remove_project(p["id"], self.user)
        with closing(foundation.get_db()) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM project_knitting_tools").fetchone()[0], 0)


class LegacyMigrationTests(unittest.TestCase):
    def test_legacy_ids_feedback_and_foreign_keys_survive(self):
        conn = sqlite3.connect(":memory:")
        self.addCleanup(conn.close)
        conn.row_factory = sqlite3.Row
        conn.executescript("""
            PRAGMA foreign_keys=ON;
            CREATE TABLE recipes(id TEXT PRIMARY KEY,title TEXT);
            CREATE TABLE yarns(id TEXT PRIMARY KEY,name TEXT);
            CREATE TABLE yarn_colours(id TEXT PRIMARY KEY,name TEXT);
            CREATE TABLE project_sessions(id TEXT PRIMARY KEY,recipe_id TEXT NOT NULL REFERENCES recipes(id),user_id TEXT,username TEXT,started_at TEXT,finished_at TEXT,yarn_id TEXT,yarn_colour_id TEXT);
            CREATE TABLE project_feedback(id TEXT PRIMARY KEY,recipe_id TEXT NOT NULL REFERENCES recipes(id),session_id TEXT REFERENCES project_sessions(id));
            INSERT INTO recipes VALUES ('r','Socks');
            INSERT INTO yarns VALUES ('y','Wool');
            INSERT INTO project_sessions VALUES ('p','r','u','User','2026-01-01',NULL,'y',NULL);
            INSERT INTO project_feedback VALUES ('f','r','p');
            INSERT INTO project_sessions VALUES ('done','r','u','User','2026-01-01','2026-02-01',NULL,NULL);
        """)
        migrate_projects(conn)
        migrate_projects(conn)
        self.assertEqual(conn.execute("SELECT name FROM project_sessions WHERE id='p'").fetchone()[0], "Socks")
        self.assertEqual(conn.execute("SELECT name FROM project_yarns WHERE project_id='p'").fetchone()[0], "Wool")
        self.assertEqual(conn.execute("SELECT session_id FROM project_feedback").fetchone()[0], "p")
        self.assertEqual(conn.execute("SELECT progress_percent FROM project_sessions WHERE id='p'").fetchone()[0], 0)
        self.assertEqual(conn.execute("SELECT progress_percent FROM project_sessions WHERE id='done'").fetchone()[0], 100)
        self.assertEqual(conn.execute("SELECT short_note FROM project_sessions WHERE id='p'").fetchone()[0], "")
        self.assertIsNone(conn.execute("SELECT archived_at FROM project_sessions WHERE id='p'").fetchone()[0])
        self.assertEqual(conn.execute("PRAGMA foreign_keys").fetchone()[0], 1)
        self.assertEqual(conn.execute("PRAGMA foreign_key_check").fetchall(), [])


if __name__ == '__main__':
    unittest.main()
