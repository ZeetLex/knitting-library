"""Exercise first-admin provisioning through the application startup lifecycle."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.auth.service import bootstrap_admin
from app.core import foundation
from app.main import create_app


class AdminBootstrapTests(unittest.TestCase):
    password = "fixture-password-for-bootstrap"

    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(foundation, "DB_PATH", self.directory / "recipes.db"))
        self.enterContext(patch.dict(os.environ, {
            "KNITTING_ADMIN_USERNAME": "",
            "KNITTING_ADMIN_PASSWORD": "",
            "KNITTING_ADMIN_PASSWORD_FILE": "",
        }))
        foundation.init_db()

    def test_without_configuration_browser_setup_still_creates_a_session(self):
        with TestClient(create_app()) as client:
            self.assertEqual(client.get("/api/setup/status").json(), {"setup_required": True})
            response = client.post("/api/setup/admin", json={"username": "admin", "password": self.password})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertTrue(response.json()["user"]["is_admin"])
            self.assertEqual(client.get("/api/auth/me").status_code, 200)

    def test_environment_admin_is_ready_before_first_request(self):
        os.environ.update(KNITTING_ADMIN_USERNAME=" owner ", KNITTING_ADMIN_PASSWORD=self.password)
        with self.assertLogs("uvicorn.error", level="INFO") as logs:
            with TestClient(create_app()) as client:
                self.assertEqual(client.get("/api/setup/status").json(), {"setup_required": False})
                with closing(foundation.get_db()) as conn:
                    self.assertEqual(conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0], 0)
                    user = conn.execute("SELECT username, password_hash, is_admin FROM users").fetchone()
                    self.assertEqual(user["username"], "owner")
                    self.assertTrue(user["is_admin"])
                    self.assertNotEqual(user["password_hash"], self.password)
                response = client.post("/api/auth/login", json={"username": "owner", "password": self.password})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertTrue(response.json()["user"]["is_admin"])
                response = client.post(
                    "/api/setup/admin",
                    json={"username": "another", "password": self.password},
                    headers={"X-CSRF-Token": client.cookies.get(foundation.CSRF_COOKIE)},
                )
                self.assertEqual(response.status_code, 409)
        self.assertIn("Initial administrator created", "\n".join(logs.output))
        self.assertNotIn(self.password, "\n".join(logs.output))

    def test_secret_file_preserves_spaces_and_ignores_final_line_endings(self):
        password = " " + self.password + " "
        path = self.directory / "initial-password"
        path.touch()
        os.environ.update(KNITTING_ADMIN_USERNAME="owner", KNITTING_ADMIN_PASSWORD_FILE=str(path))
        with (
            patch.object(Path, "read_text", autospec=True, return_value=password + "\r\n") as read_secret,
            TestClient(create_app()) as client,
        ):
            response = client.post("/api/auth/login", json={"username": "owner", "password": password})
            self.assertEqual(response.status_code, 200, response.text)
        read_secret.assert_called_once_with(path, encoding="utf-8")

    def test_invalid_configuration_blocks_startup_without_disclosing_credentials(self):
        nonexistent = self.directory / "missing-secret"
        invalid_encoding = self.directory / "invalid-secret"
        invalid_encoding.write_bytes(b"\xff")
        empty = self.directory / "empty-secret"
        empty.write_bytes(b"\n")
        cases = (
            ({"KNITTING_ADMIN_USERNAME": "owner"}, "Username and password required"),
            ({"KNITTING_ADMIN_PASSWORD": self.password}, "Username and password required"),
            ({"KNITTING_ADMIN_USERNAME": "owner", "KNITTING_ADMIN_PASSWORD": "short"}, "at least 12 characters"),
            ({"KNITTING_ADMIN_USERNAME": "owner", "KNITTING_ADMIN_PASSWORD_FILE": str(nonexistent)}, "readable UTF-8 file"),
            ({"KNITTING_ADMIN_USERNAME": "owner", "KNITTING_ADMIN_PASSWORD_FILE": str(invalid_encoding)}, "readable UTF-8 file"),
            ({"KNITTING_ADMIN_USERNAME": "owner", "KNITTING_ADMIN_PASSWORD_FILE": str(empty)}, "Username and password required"),
            ({
                "KNITTING_ADMIN_USERNAME": "owner",
                "KNITTING_ADMIN_PASSWORD": self.password,
                "KNITTING_ADMIN_PASSWORD_FILE": str(nonexistent),
            }, "Set only one"),
        )
        for settings, message in cases:
            with self.subTest(message=message), patch.dict(os.environ, settings):
                with self.assertRaisesRegex(RuntimeError, message) as error:
                    with TestClient(create_app()):
                        self.fail("Invalid bootstrap configuration must fail startup")
                self.assertNotIn(self.password, str(error.exception))
                self.assertNotIn(str(nonexistent), str(error.exception))
                with closing(foundation.get_db()) as conn:
                    self.assertEqual(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0], 0)

    def test_restart_preserves_password_changes_and_ignores_an_unreadable_file(self):
        os.environ.update(KNITTING_ADMIN_USERNAME="owner", KNITTING_ADMIN_PASSWORD=self.password)
        replacement = "different-password-on-restart"
        with TestClient(create_app()) as client:
            response = client.post("/api/auth/login", json={"username": "owner", "password": self.password})
            self.assertEqual(response.status_code, 200)
            response = client.put(
                "/api/auth/change-password",
                json={"old_password": self.password, "new_password": replacement},
                headers={"X-CSRF-Token": client.cookies.get(foundation.CSRF_COOKIE)},
            )
            self.assertEqual(response.status_code, 200, response.text)

        with TestClient(create_app()) as client:
            response = client.post("/api/auth/login", json={"username": "owner", "password": replacement})
            self.assertEqual(response.status_code, 200, response.text)

        os.environ.update(KNITTING_ADMIN_USERNAME="other", KNITTING_ADMIN_PASSWORD_FILE="missing-secret")
        with TestClient(create_app()) as client:
            self.assertEqual(client.get("/api/setup/status").json(), {"setup_required": False})
        with closing(foundation.get_db()) as conn:
            self.assertEqual([row[0] for row in conn.execute("SELECT username FROM users")], ["owner"])

    def test_existing_non_admin_account_is_enough_to_skip_provisioning(self):
        with closing(foundation.get_db()) as conn, conn:
            conn.execute(
                "INSERT INTO users (id, username, password_hash, is_admin, created_date) VALUES (?, ?, ?, 0, ?)",
                ("user-id", "existing", "unused-test-hash", "2026-01-01"),
            )
        os.environ.update(KNITTING_ADMIN_USERNAME="owner", KNITTING_ADMIN_PASSWORD=self.password)
        with TestClient(create_app()) as client:
            self.assertEqual(client.get("/api/setup/status").json(), {"setup_required": False})
        with closing(foundation.get_db()) as conn:
            self.assertEqual([tuple(row) for row in conn.execute("SELECT username, is_admin FROM users")], [("existing", 0)])

    def test_concurrent_startup_provisions_exactly_one_admin(self):
        os.environ.update(KNITTING_ADMIN_USERNAME="owner", KNITTING_ADMIN_PASSWORD=self.password)
        barrier = Barrier(2, timeout=5)

        def start():
            barrier.wait()
            bootstrap_admin()

        with ThreadPoolExecutor(max_workers=2) as workers:
            for job in [workers.submit(start), workers.submit(start)]:
                job.result(timeout=10)

        with closing(foundation.get_db()) as conn:
            self.assertEqual([tuple(row) for row in conn.execute("SELECT username, is_admin FROM users")], [("owner", 1)])
