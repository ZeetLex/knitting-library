import base64
import hashlib
import json
import logging
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlencode, urlsplit

from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
import httpx
import jwt
import pyotp

from app.auth import oidc
from app.core import foundation as core
from app.core.security import redact_access_log_url
from app.main import create_app


ISSUER = "https://idp.example.test/application/o/knitting/"
APP_URL = "https://knitting.example.test"
PASSWORD = "a-local-test-password"
CLIENT_ID = "knitting-ci"
SECRET = "test-client-secret"


class OIDCIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.public_key = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(cls.key.public_key()))
        cls.public_key.update({"kid": "test-key", "use": "sig", "alg": "RS256"})

    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(core, "DB_PATH", Path(folder) / "recipes.db"))
        self.enterContext(patch.dict(os.environ, {
            "KNITTING_OIDC_ISSUER": ISSUER,
            "KNITTING_OIDC_APP_URL": APP_URL,
            "KNITTING_OIDC_CLIENT_ID": CLIENT_ID,
            "KNITTING_OIDC_CLIENT_SECRET": SECRET,
            "KNITTING_OIDC_TOKEN_AUTH_METHOD": "client_secret_basic",
            "KNITTING_OIDC_LABEL": "Test provider",
            "KNITTING_OIDC_AUTO_CREATE": "",
        }))
        self.enterContext(patch.dict(core._login_attempts, clear=True))
        core.init_db()
        self.app = create_app()
        self.browser = self.new_browser()
        self.codes = {}
        self.exchanges = 0
        self.redirect_uri = APP_URL + oidc.CALLBACK_PATH
        self.discovery = {
            "issuer": ISSUER,
            "authorization_endpoint": ISSUER + "authorize",
            "token_endpoint": ISSUER + "token",
            "jwks_uri": ISSUER + "jwks",
            "id_token_signing_alg_values_supported": ["RS256"],
        }
        self.enterContext(patch.object(oidc, "_outbound_options", return_value={
            "transport": httpx.MockTransport(self.provider), "timeout": 5, "follow_redirects": False,
        }))
        response = self.browser.post("/api/setup/admin", json={"username": "admin", "password": PASSWORD})
        self.assertEqual(response.status_code, 200, response.text)
        self.admin_id = response.json()["user"]["id"]

    def new_browser(self):
        client = TestClient(self.app, base_url=APP_URL, follow_redirects=False)
        self.addCleanup(client.close)
        return client

    def mutate(self, method, path, *, browser=None, **kwargs):
        browser = self.browser if browser is None else browser
        return browser.request(method, path, headers={
            "X-CSRF-Token": browser.cookies.get(core.CSRF_COOKIE, ""),
        }, **kwargs)

    def enable(self):
        result = self.mutate("PUT", "/api/admin/oidc", json={"enabled": True})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertTrue(result.json()["enabled"])
        self.assertNotIn(SECRET, result.text)

    def provider(self, request):
        if str(request.url) == ISSUER + ".well-known/openid-configuration":
            return httpx.Response(200, json=self.discovery)
        if str(request.url) == ISSUER + "jwks":
            return httpx.Response(200, json={"keys": [self.public_key]})
        self.assertEqual(str(request.url), ISSUER + "token")
        self.exchanges += 1
        token_request = parse_qs(request.content.decode())
        if os.environ["KNITTING_OIDC_TOKEN_AUTH_METHOD"] == "client_secret_post":
            self.assertEqual(token_request["client_id"], [CLIENT_ID])
            self.assertEqual(token_request["client_secret"], [SECRET])
        else:
            self.assertEqual(
                request.headers["Authorization"], "Basic " + base64.b64encode(f"{CLIENT_ID}:{SECRET}".encode()).decode(),
            )
        self.assertEqual(token_request["grant_type"], ["authorization_code"])
        self.assertEqual(token_request["redirect_uri"], [self.redirect_uri])
        expected_challenge, claims, options = self.codes.pop(token_request["code"][0])
        verifier = token_request["code_verifier"][0].encode()
        self.assertEqual(
            base64.urlsafe_b64encode(hashlib.sha256(verifier).digest()).decode().rstrip("="),
            expected_challenge,
        )
        token = {"access_token": "provider-token", "token_type": "Bearer"}
        if not options.get("missing_id_token"):
            key = options.get("signing_key", self.key)
            token["id_token"] = jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test-key"})
        return httpx.Response(200, json=token)

    def callback_url(self, authorize_url, **options):
        query = {key: values[0] for key, values in parse_qs(urlsplit(authorize_url).query).items()}
        self.assertEqual(query["client_id"], CLIENT_ID)
        self.assertEqual(query["response_type"], "code")
        self.assertEqual(query["scope"], options.pop("scope", "openid"))
        self.assertEqual(query["code_challenge_method"], "S256")
        self.assertEqual(query["redirect_uri"], self.redirect_uri)
        code = f"code-{query['state']}"
        now = int(time.time())
        claims = {
            "sub": "idp-admin", "preferred_username": "admin", "email": "admin@example.test",
            "email_verified": True, "iss": ISSUER, "aud": CLIENT_ID,
            "nonce": query["nonce"], "iat": now, "exp": now + 60,
        }
        claims.update(options.pop("claims", {}))
        self.codes[code] = query["code_challenge"], claims, options
        return oidc.CALLBACK_PATH + "?" + urlencode({"state": query["state"], "code": code, "iss": ISSUER})

    def start_sign_in(self, browser, **options):
        reply = browser.get("/api/auth/oidc/start")
        self.assertEqual(reply.status_code, 303)
        self.assertIn("HttpOnly", reply.headers["set-cookie"])
        self.assertIn("Secure", reply.headers["set-cookie"])
        return self.callback_url(reply.headers["location"], **options)

    def link(self, browser=None):
        browser = self.browser if browser is None else browser
        start = self.mutate("POST", "/api/auth/oidc/account", browser=browser, json={"password": PASSWORD})
        self.assertEqual(start.status_code, 200, start.text)
        result = browser.get(self.callback_url(start.json()["url"]))
        return result.headers["location"]

    def test_subpath_sign_in_callback_and_return(self):
        from app.core import base_path

        with patch.object(base_path, "BASE_PATH", "/apps/knitting"):
            self.enable()
            self.redirect_uri = APP_URL + "/apps/knitting" + oidc.CALLBACK_PATH
            # The stripping proxy forwards the browser's callback to the internal route.
            self.assertEqual(self.link(), "/apps/knitting/?oidc=linked")
            guest = self.new_browser()
            callback = self.start_sign_in(guest)
            self.assertEqual(guest.get(callback).headers["location"], "/apps/knitting/")
            self.assertEqual(guest.get("/api/auth/me").status_code, 200)

    def test_opt_in_requires_admin_and_valid_discovery(self):
        guest = self.new_browser()
        self.assertEqual(guest.get("/api/auth/oidc/status").json(), {"enabled": False, "label": None})
        self.assertEqual(guest.put("/api/admin/oidc", json={"enabled": True}).status_code, 401)
        self.assertEqual(self.browser.put("/api/admin/oidc", json={"enabled": True}).status_code, 403)
        self.mutate("POST", "/api/admin/users", json={"username": "member", "password": PASSWORD})
        guest.post("/api/auth/login", json={"username": "member", "password": PASSWORD})
        self.assertEqual(
            self.mutate("PUT", "/api/admin/oidc", browser=guest, json={"enabled": True}).status_code, 403,
        )
        self.discovery["issuer"] = "https://unexpected.example.test"
        self.assertEqual(self.mutate("PUT", "/api/admin/oidc", json={"enabled": True}).status_code, 502)
        self.assertFalse(guest.get("/api/auth/oidc/status").json()["enabled"])

    def test_unlinked_identity_then_link_sign_in_and_unlink(self):
        self.enable()
        guest = self.new_browser()
        self.assertEqual(guest.get(self.start_sign_in(guest)).headers["location"], "/?oidc=unlinked")
        self.assertEqual(guest.get("/api/auth/me").status_code, 401)
        failed = self.mutate("POST", "/api/auth/oidc/account", json={"password": "wrong"})
        self.assertEqual(failed.status_code, 401)
        self.assertEqual(self.link(), "/?oidc=linked")
        callback = self.start_sign_in(guest)
        other = self.new_browser()
        self.assertEqual(other.get(callback).headers["location"], "/?oidc=error")
        result = guest.get(callback)
        self.assertEqual(result.headers["location"], "/")
        self.assertEqual(result.headers["referrer-policy"], "no-referrer")
        self.assertEqual(guest.get("/api/auth/me").json()["id"], self.admin_id)
        self.assertEqual(guest.get(callback).headers["location"], "/?oidc=error")
        self.assertEqual(self.exchanges, 3)
        self.mutate("DELETE", "/api/auth/oidc/account")
        self.mutate("POST", "/api/auth/logout", browser=guest)
        self.assertEqual(guest.get(self.start_sign_in(guest)).headers["location"], "/?oidc=unlinked")
        local = guest.post("/api/auth/login", json={"username": "admin", "password": PASSWORD})
        self.assertEqual(local.status_code, 200)

    def test_link_requires_the_original_session_and_identity_is_unique(self):
        self.enable()
        initial = self.mutate("POST", "/api/auth/oidc/account", json={"password": PASSWORD})
        callback = self.callback_url(initial.json()["url"])
        self.mutate("POST", "/api/auth/logout")
        self.browser.post("/api/auth/login", json={"username": "admin", "password": PASSWORD})
        self.assertEqual(self.browser.get(callback).headers["location"], "/?oidc=error")
        self.assertEqual(self.exchanges, 0)
        self.assertEqual(self.link(), "/?oidc=linked")
        created = self.mutate("POST", "/api/admin/users", json={"username": "member", "password": PASSWORD})
        self.assertEqual(created.status_code, 200, created.text)
        member = self.new_browser()
        member.post("/api/auth/login", json={"username": "member", "password": PASSWORD})
        self.assertEqual(self.link(member), "/?oidc=link_conflict")
        self.assertFalse(member.get("/api/auth/oidc/account").json()["linked"])

    def test_token_validation_and_disabled_or_expired_flows(self):
        self.enable()
        self.assertEqual(self.link(), "/?oidc=linked")
        guest = self.new_browser()
        cases = (
            {"claims": {"nonce": "wrong"}},
            {"claims": {"aud": "different-client"}},
            {"claims": {"iss": "https://different.example.test"}},
            {"claims": {"exp": int(time.time()) - 300}},
            {"signing_key": rsa.generate_private_key(public_exponent=65537, key_size=2048)},
            {"missing_id_token": True},
        )
        for options in cases:
            with self.subTest(options=options):
                callback = self.start_sign_in(guest, **options)
                self.assertEqual(guest.get(callback).headers["location"], "/?oidc=error")
                self.assertEqual(guest.get("/api/auth/me").status_code, 401)
        exchanges = self.exchanges
        callback = self.start_sign_in(guest)
        with closing(core.get_db()) as conn, conn:
            conn.execute("UPDATE oidc_flows SET expires_at=0")
        self.assertEqual(guest.get(callback).headers["location"], "/?oidc=error")
        callback = self.start_sign_in(guest)
        self.mutate("PUT", "/api/admin/oidc", json={"enabled": False})
        self.assertEqual(guest.get(callback).headers["location"], "/?oidc=error")
        self.assertEqual(self.exchanges, exchanges)

    def test_sso_requires_local_totp_and_supports_post_client_secret(self):
        os.environ["KNITTING_OIDC_TOKEN_AUTH_METHOD"] = "client_secret_post"
        self.enable()
        self.assertEqual(self.link(), "/?oidc=linked")
        secret = pyotp.random_base32()
        with closing(core.get_db()) as conn, conn:
            conn.execute("UPDATE users SET totp_enabled=1, totp_secret=? WHERE id=?", (secret, self.admin_id))
        guest = self.new_browser()
        result = guest.get(self.start_sign_in(guest))
        self.assertEqual(result.headers["location"], "/?oidc=totp")
        self.assertNotIn(core.SESSION_COOKIE, guest.cookies)
        self.assertEqual(guest.get("/api/auth/me").status_code, 401)
        self.assertEqual(guest.post("/api/auth/oidc/totp", json={"code": "invalid"}).status_code, 401)
        result = guest.post("/api/auth/oidc/totp", json={"code": pyotp.TOTP(secret).now()})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertNotIn(oidc.TOTP_COOKIE, guest.cookies)
        self.assertEqual(guest.get("/api/auth/me").json()["id"], self.admin_id)

    def test_callback_query_is_not_logged(self):
        record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0,
                                   "%s %s %s %s %s", ("client", "GET", oidc.CALLBACK_PATH +
                                                       "?state=private&code=secret", "1.1", 303), None)
        self.assertTrue(redact_access_log_url(record))
        self.assertEqual(record.args[2], oidc.CALLBACK_PATH + "?[REDACTED]")

    def save_settings(self, settings, browser=None):
        return self.mutate("PUT", "/api/admin/oidc/config", browser=browser, json=settings)

    def test_app_provider_settings_and_environment_overrides(self):
        for key in oidc.ENVIRONMENT_KEYS.values():
            os.environ[key] = ""
        settings = {"issuer": ISSUER, "app_url": APP_URL, "client_id": CLIENT_ID,
                    "client_secret": SECRET, "label": "Saved provider", "auto_create": True}
        self.assertEqual(self.save_settings(settings, self.new_browser()).status_code, 401)
        self.assertEqual(self.browser.put("/api/admin/oidc/config", json=settings).status_code, 403)
        saved = self.save_settings(settings)
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertTrue(saved.json()["client_secret_configured"])
        self.assertNotIn("client_secret", saved.json())
        self.assertEqual(saved.json()["auth_method"], "client_secret_basic")
        self.assertFalse(saved.json()["enabled"])
        self.enable()
        guest = self.new_browser()
        pending = self.start_sign_in(guest, scope="openid profile")
        self.assertEqual(self.save_settings({"issuer": "http://invalid.test"}).status_code, 422)
        with patch.dict(self.discovery, {"issuer": "https://invalid.test"}):
            self.assertEqual(self.save_settings({"label": "Bad discovery"}).status_code, 502)
        self.assertEqual(self.browser.get("/api/admin/oidc").json()["label"], "Saved provider")
        self.assertEqual(self.save_settings({"label": "New label", "client_secret": ""}).status_code, 200)
        self.assertEqual(guest.get(pending).headers["location"], "/?oidc=error")

        os.environ["KNITTING_OIDC_LABEL"] = "From deployment"
        os.environ["KNITTING_OIDC_AUTO_CREATE"] = "false"
        status = self.browser.get("/api/admin/oidc").json()
        self.assertEqual(status["label"], "From deployment")
        self.assertEqual(status["environment_managed"], ["auto_create", "label"])
        self.assertFalse(status["auto_create"])
        self.assertEqual(self.save_settings({"auto_create": True}).status_code, 409)
        os.environ["KNITTING_OIDC_AUTO_CREATE"] = "unexpected"
        self.assertTrue(self.browser.get("/api/admin/oidc").json()["invalid_auto_create"])
        self.assertEqual(guest.get(self.start_sign_in(guest)).headers["location"], "/?oidc=unlinked")
        os.environ["KNITTING_OIDC_AUTO_CREATE"] = ""
        self.assertTrue(self.browser.get("/api/admin/oidc").json()["auto_create"])

    def test_auto_creation_concurrency_and_password_recovery(self):
        self.enable()
        self.assertEqual(self.save_settings({"auto_create": True}).status_code, 200)
        self.assertEqual(self.link(), "/?oidc=linked")
        claims = {"sub": "new-user", "preferred_username": "  New Knitter  ", "is_admin": True}
        browsers = [self.new_browser(), self.new_browser()]
        callbacks = [self.start_sign_in(browser, scope="openid profile", claims=claims) for browser in browsers]
        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(browser.get, callback) for browser, callback in zip(browsers, callbacks)]
            self.assertEqual([future.result().headers["location"] for future in futures], ["/", "/"])
        guest = browsers[0]
        account = guest.get("/api/auth/me").json()
        self.assertEqual(browsers[1].get("/api/auth/me").json()["id"], account["id"])
        self.assertEqual(account["username"], "New Knitter")
        self.assertFalse(account["is_admin"])
        self.assertFalse(account["has_local_password"])
        self.assertEqual(self.mutate("DELETE", "/api/auth/oidc/account", browser=guest).status_code, 409)
        user_path = f"/api/admin/users/{account['id']}"
        self.assertEqual(self.mutate("PUT", f"{user_path}/email", json={"email": "new@example.test"}).status_code, 200)
        with patch("app.auth.service._send_app_mail") as mail:
            reply = guest.post("/api/auth/forgot-password", json={"username_or_email": "new@example.test"})
            self.assertEqual(reply.status_code, 200)
            mail.assert_not_called()
        other = self.new_browser()
        self.assertEqual(other.post("/api/auth/login", json={"username": "New Knitter", "password": PASSWORD}).status_code, 401)
        self.assertEqual(self.save_settings({"auto_create": False}).status_code, 200)
        callback = self.start_sign_in(other, claims={"sub": claims["sub"], "preferred_username": None})
        self.assertEqual(other.get(callback).headers["location"], "/")
        self.assertEqual(other.get("/api/auth/me").json()["id"], account["id"])
        self.assertEqual(self.mutate("PUT", f"{user_path}/reset-password", json={"new_password": PASSWORD}).status_code, 200)
        self.assertEqual(other.post("/api/auth/login", json={"username": "New Knitter", "password": PASSWORD}).status_code, 200)
        self.assertEqual(self.mutate("DELETE", "/api/auth/oidc/account", browser=other).status_code, 200)

    def test_auto_creation_rejects_invalid_claims_and_rolls_back(self):
        self.enable()
        os.environ["KNITTING_OIDC_AUTO_CREATE"] = "true"
        guest = self.new_browser()
        for username, failure in [(None, "username_invalid"), ("a" * 65, "username_invalid"),
                                  ("bad\nname", "username_invalid"), ("ADMIN", "username_taken")]:
            with self.subTest(username=username):
                callback = self.start_sign_in(guest, scope="openid profile", claims={"preferred_username": username})
                self.assertEqual(guest.get(callback).headers["location"], f"/?oidc={failure}")
        callback = self.start_sign_in(guest, scope="openid profile", claims={"preferred_username": "new", "nonce": "wrong"})
        self.assertEqual(guest.get(callback).headers["location"], "/?oidc=error")
        callback = self.start_sign_in(guest, scope="openid profile", claims={"preferred_username": "new"})
        with patch.object(oidc.auth, "_issue_login_session", side_effect=sqlite3.IntegrityError):
            self.assertEqual(guest.get(callback).headers["location"], "/?oidc=error")
        self.assertEqual(guest.get("/api/auth/me").status_code, 401)
        with closing(core.get_db()) as conn:
            self.assertEqual(conn.execute("SELECT count(*) FROM users").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT count(*) FROM oidc_identities").fetchone()[0], 0)
