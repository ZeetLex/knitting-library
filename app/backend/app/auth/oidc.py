"""Optional OpenID Connect sign-in and account provisioning."""

import os
import re
import secrets
import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from authlib.integrations.base_client import OAuthError
from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse
from joserfc.errors import JoseError
from pydantic import BaseModel, ConfigDict, SecretStr, StrictBool

from app.auth import service as auth
from app.core import foundation as core
from app.core.base_path import public_path

router = APIRouter(prefix="/api")
CALLBACK_PATH = "/api/auth/oidc/callback"
FLOW_COOKIE = "__Host-knitting_oidc"
TOTP_COOKIE = "__Host-knitting_oidc_totp"
FLOW_SECONDS = 300
SIGNED_ALGORITHMS = {"RS256", "RS384", "RS512", "PS256", "PS384", "PS512",
                     "ES256", "ES384", "ES512", "EdDSA"}
PROVIDER_ERRORS = (httpx.HTTPError, OAuthError, JoseError, ValueError, TypeError, KeyError)
ENVIRONMENT_KEYS = {
    "issuer": "KNITTING_OIDC_ISSUER",
    "app_url": "KNITTING_OIDC_APP_URL",
    "client_id": "KNITTING_OIDC_CLIENT_ID",
    "client_secret": "KNITTING_OIDC_CLIENT_SECRET",
    "auth_method": "KNITTING_OIDC_TOKEN_AUTH_METHOD",
    "label": "KNITTING_OIDC_LABEL",
    "auto_create": "KNITTING_OIDC_AUTO_CREATE",
}
DEFAULT_SETTINGS = {"auth_method": "client_secret_basic", "auto_create": "false"}


@dataclass(frozen=True)
class Provider:
    issuer: str
    app_url: str
    client_id: str
    client_secret: str = field(repr=False)
    auth_method: str
    label: str | None
    revision: str

    @property
    def redirect_uri(self):
        return self.app_url + public_path(CALLBACK_PATH)


class EnableSSO(BaseModel):
    enabled: StrictBool


class ProviderSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    issuer: str | None = None
    app_url: str | None = None
    client_id: str | None = None
    client_secret: SecretStr | None = None
    auth_method: str | None = None
    label: str | None = None
    auto_create: StrictBool | None = None


class LinkAccount(BaseModel):
    password: SecretStr


class VerifySSOCode(BaseModel):
    code: str


def _https_url(value):
    if not isinstance(value, str) or re.search(r"[\s\\]", value):
        raise ValueError("Invalid HTTPS URL")
    url = urlsplit(value)
    if url.scheme != "https" or not url.hostname or url.username is not None or "#" in value:
        raise ValueError("Invalid HTTPS URL")
    _ = url.port
    return url


def _stored_settings(conn):
    keys = [f"oidc_{field}" for field in (*ENVIRONMENT_KEYS, "revision")]
    placeholders = ", ".join("?" for _ in keys)
    rows = conn.execute(f"SELECT key, value FROM app_settings WHERE key IN ({placeholders})", keys)
    return {row["key"].removeprefix("oidc_"): row["value"] for row in rows}


def _effective_settings(stored):
    settings = {**DEFAULT_SETTINGS, **stored}
    managed = set()
    for field, key in ENVIRONMENT_KEYS.items():
        value = os.getenv(key, "")
        if value.strip():
            settings[field] = value if field == "client_secret" else value.strip()
            managed.add(field)
    settings["auto_create"] = settings["auto_create"].lower()
    return settings, managed


def _configured_provider(settings):
    issuer = settings.get("issuer", "")
    app_url = settings.get("app_url", "").rstrip("/")
    client_id = settings.get("client_id", "")
    secret = settings.get("client_secret", "")
    method = settings["auth_method"]
    label = settings.get("label", "")[:60] or None
    if not all((issuer, app_url, client_id, secret)):
        return None
    try:
        origin = _https_url(app_url)
        _https_url(issuer)
        if origin.path or "?" in app_url or "?" in issuer:
            return None
    except ValueError:
        return None
    if method not in {"client_secret_basic", "client_secret_post"}:
        return None
    return Provider(issuer, app_url, client_id, secret, method, label, settings.get("revision", ""))


def _is_enabled(conn):
    row = conn.execute("SELECT value FROM app_settings WHERE key='oidc_enabled'").fetchone()
    return bool(row and row["value"] == "true")


def _active_provider(conn=None):
    if conn is not None:
        settings, _ = _effective_settings(_stored_settings(conn))
        provider = _configured_provider(settings) if _is_enabled(conn) else None
        return provider, settings["auto_create"] == "true"
    with closing(core.get_db()) as conn:
        return _active_provider(conn)


def _on_app_origin(request, provider):
    expected = urlsplit(provider.app_url)
    actual = urlsplit(str(request.url))
    try:
        return (
            core._is_secure_request(request)
            and actual.hostname == expected.hostname
            and (actual.port or 443) == (expected.port or 443)
        )
    except ValueError:
        return False


def _outbound_options():
    return {"timeout": 5.0, "follow_redirects": False}


async def _oidc_client(provider):
    client_options = _outbound_options()
    async with httpx.AsyncClient(**client_options) as http:
        response = await http.get(provider.issuer.rstrip("/") + "/.well-known/openid-configuration")
        response.raise_for_status()
        metadata = response.json()
    if not isinstance(metadata, dict) or metadata.get("issuer") != provider.issuer:
        raise ValueError("Discovery issuer mismatch")
    for key in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
        _https_url(metadata.get(key))
    algorithms = metadata.get("id_token_signing_alg_values_supported", ["RS256"])
    if not isinstance(algorithms, list):
        raise ValueError("Invalid discovery algorithms")
    algorithms = sorted(SIGNED_ALGORITHMS.intersection(algorithms))
    if not algorithms:
        raise ValueError("No supported ID token signing algorithm")
    return OAuth().register(
        "provider",
        client_id=provider.client_id,
        client_secret=provider.client_secret,
        authorize_url=metadata["authorization_endpoint"],
        access_token_url=metadata["token_endpoint"],
        client_kwargs={
            **client_options,
            "scope": "openid",
            "code_challenge_method": "S256",
            "token_endpoint_auth_method": provider.auth_method,
        },
        issuer=provider.issuer,
        jwks_uri=metadata["jwks_uri"],
        id_token_signing_alg_values_supported=algorithms,
    )


def _admin_status():
    with closing(core.get_db()) as conn:
        settings, managed = _effective_settings(_stored_settings(conn))
        provider = _configured_provider(settings)
        return {
            "configured": bool(provider),
            "enabled": bool(provider and _is_enabled(conn)),
            "issuer": settings.get("issuer", ""),
            "app_url": settings.get("app_url", ""),
            "client_id": settings.get("client_id", ""),
            "client_secret_configured": bool(settings.get("client_secret")),
            "auth_method": settings["auth_method"],
            "redirect_uri": provider.redirect_uri if provider else None,
            "label": settings.get("label", ""),
            "auto_create": settings["auto_create"] == "true",
            "invalid_auto_create": settings["auto_create"] not in {"true", "false"},
            "environment_managed": sorted(managed),
        }


@router.get("/admin/oidc")
def oidc_admin_status(admin: dict = Depends(auth.require_admin)):
    return _admin_status()


@router.put("/admin/oidc")
async def set_oidc_enabled(data: EnableSSO, admin: dict = Depends(auth.require_admin)):
    if data.enabled:
        with closing(core.get_db()) as conn:
            settings, _ = _effective_settings(_stored_settings(conn))
        provider = _configured_provider(settings)
        if not provider:
            raise HTTPException(409, "Configure the OIDC provider first")
        try:
            await _oidc_client(provider)
        except PROVIDER_ERRORS:
            raise HTTPException(502, "Could not validate the provider's discovery document") from None
    with closing(core.get_db()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        if data.enabled:
            current, _ = _effective_settings(_stored_settings(conn))
            if _configured_provider(current) != provider:
                raise HTTPException(409, "OIDC settings changed. Try again.")
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('oidc_enabled', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            ("true" if data.enabled else "false",),
        )
        if not data.enabled:
            conn.execute(
                "INSERT INTO app_settings (key, value) VALUES ('oidc_revision', ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (uuid4().hex,),
            )
            conn.execute("DELETE FROM oidc_flows")
    return _admin_status()


@router.put("/admin/oidc/config")
async def save_oidc_settings(request: Request, admin: dict = Depends(auth.require_admin)):
    try:
        data = ProviderSettings.model_validate(await request.json())
    except ValueError:
        raise HTTPException(422, "Invalid OIDC settings") from None
    updates = data.model_dump(exclude_none=True)
    if data.client_secret is not None:
        secret = data.client_secret.get_secret_value()
        if secret.strip():
            updates["client_secret"] = secret
        else:
            updates.pop("client_secret")
    for field in ("issuer", "app_url", "client_id", "label", "auth_method"):
        if field in updates:
            updates[field] = updates[field].strip()
    if "auto_create" in updates:
        updates["auto_create"] = "true" if data.auto_create else "false"

    with closing(core.get_db()) as conn:
        stored = _stored_settings(conn)
    current, managed = _effective_settings(stored)
    if managed.intersection(updates):
        raise HTTPException(409, "Some OIDC settings are managed by the environment")
    changes = {key: value for key, value in updates.items() if current.get(key, "") != value}
    if not changes:
        return _admin_status()
    candidate, _ = _effective_settings({**stored, **changes})
    provider = _configured_provider(candidate)
    if changes != {"auto_create": "false"}:
        if provider is None:
            raise HTTPException(422, "Enter a valid HTTPS issuer and app URL, client ID, secret, and token method")
        try:
            await _oidc_client(provider)
        except PROVIDER_ERRORS:
            raise HTTPException(502, "Could not validate the provider's discovery document") from None

    with closing(core.get_db()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        if _stored_settings(conn) != stored:
            raise HTTPException(409, "OIDC settings changed. Reload the form and try again.")
        changes["revision"] = uuid4().hex
        conn.executemany(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [(f"oidc_{field}", value) for field, value in changes.items()],
        )
        conn.execute("DELETE FROM oidc_flows")
    return _admin_status()


@router.get("/auth/oidc/status")
def oidc_status(request: Request):
    provider, _ = _active_provider()
    if provider and not _on_app_origin(request, provider):
        provider = None
    return {"enabled": bool(provider), "label": provider.label if provider else None}


@router.get("/auth/oidc/account")
def oidc_account(current_user: dict = Depends(auth.get_current_user)):
    with closing(core.get_db()) as conn:
        provider, _ = _active_provider(conn)
        link = conn.execute(
            "SELECT issuer, client_id FROM oidc_identities WHERE user_id=?", (current_user["id"],),
        ).fetchone()
    return {
        "enabled": bool(provider),
        "linked": bool(link),
        "active_link": bool(link and provider and
                            (link["issuer"], link["client_id"]) == (provider.issuer, provider.client_id)),
        "label": provider.label if provider else None,
    }


@router.delete("/auth/oidc/account")
def unlink_oidc(current_user: dict = Depends(auth.get_current_user)):
    with closing(core.get_db()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        user = conn.execute("SELECT password_hash FROM users WHERE id=?", (current_user["id"],)).fetchone()
        if not user or not user["password_hash"]:
            raise HTTPException(409, "Ask a library administrator to set a local password before disconnecting")
        conn.execute("DELETE FROM oidc_identities WHERE user_id=?", (current_user["id"],))
        conn.execute(
            "DELETE FROM oidc_flows WHERE session IN (SELECT token FROM sessions WHERE user_id=?)",
            (current_user["id"],),
        )
    return {"linked": False}


def _set_flow_cookie(response, name, value, max_age):
    response.set_cookie(name, value, max_age=max_age, path="/", secure=True,
                        httponly=True, samesite="lax")


def _delete_flow_cookie(response, name):
    response.delete_cookie(name, path="/", secure=True, httponly=True, samesite="lax")


def _return_to_app(result=None):
    location = public_path("/")
    if result is not None:
        location += f"?oidc={result}"
    response = RedirectResponse(location, status_code=303)
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


async def _start_flow(provider, auto_create=False, session=None):
    client = await _oidc_client(provider)
    authorization = await client.create_authorization_url(
        provider.redirect_uri, state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32), response_mode="query",
        scope="openid profile" if auto_create and not session else "openid",
        **({"prompt": "login"} if session else {}),
    )
    browser = secrets.token_urlsafe(32)
    now = int(time.time())
    with closing(core.get_db()) as conn, conn:
        conn.execute("DELETE FROM oidc_flows WHERE expires_at <= ?", (now,))
        if _active_provider(conn) != (provider, auto_create):
            raise ValueError("OIDC settings changed")
        if session and not conn.execute("SELECT 1 FROM sessions WHERE token=?", (session,)).fetchone():
            raise HTTPException(401, "Sign in again before linking an account")
        conn.execute(
            "INSERT INTO oidc_flows "
            "(state, browser_key, nonce, verifier, issuer, client_id, redirect_uri, expires_at, session) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (authorization["state"], browser, authorization["nonce"], authorization["code_verifier"],
             provider.issuer, provider.client_id, provider.redirect_uri, now + FLOW_SECONDS, session),
        )
    response = (
        JSONResponse({"url": authorization["url"]}) if session
        else RedirectResponse(authorization["url"], status_code=303)
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    _set_flow_cookie(response, FLOW_COOKIE, browser, FLOW_SECONDS)
    return response


@router.get("/auth/oidc/start")
async def start_oidc_sign_in(request: Request):
    provider, auto_create = _active_provider()
    if provider and _on_app_origin(request, provider):
        try:
            return await _start_flow(provider, auto_create)
        except PROVIDER_ERRORS:
            core._auth_fail(request, "oidc_provider_unavailable")
    return _return_to_app("error")


@router.post("/auth/oidc/account")
async def start_oidc_link(data: LinkAccount, request: Request,
                          current_user: dict = Depends(auth.get_current_user)):
    session = request.cookies.get(core.SESSION_COOKIE)
    if not session or session != core._request_session_token(request):
        raise HTTPException(401, "Sign in with your browser before linking an account")
    provider, auto_create = _active_provider()
    if not provider:
        raise HTTPException(409, "Single sign-on is disabled")
    if not _on_app_origin(request, provider):
        raise HTTPException(409, "Open the configured HTTPS app URL before linking an account")
    ip = core._get_client_ip(request)
    core._check_rate_limit(ip)
    if not await run_in_threadpool(
        core._verify_password, data.password.get_secret_value(), current_user["password_hash"],
    ):
        core._record_failed_attempt(ip)
        raise HTTPException(401, "Current password is incorrect")
    with closing(core.get_db()) as conn:
        if conn.execute("SELECT 1 FROM oidc_identities WHERE user_id=?", (current_user["id"],)).fetchone():
            raise HTTPException(409, "Disconnect the existing identity before linking another")
    try:
        return await _start_flow(provider, auto_create, session)
    except PROVIDER_ERRORS:
        raise HTTPException(502, "Could not start single sign-on with the provider") from None


def _link_identity(conn, session, provider, subject):
    user = conn.execute(
        "SELECT user_id FROM sessions WHERE token=? AND is_challenge=0 "
        "AND (expires_at='' OR expires_at>?)",
        (session, datetime.utcnow().isoformat()),
    ).fetchone()
    if not user:
        return "link_error"
    result = conn.execute(
        "INSERT INTO oidc_identities (user_id, issuer, client_id, subject) VALUES (?, ?, ?, ?) "
        "ON CONFLICT DO NOTHING",
        (user["user_id"], provider.issuer, provider.client_id, subject),
    )
    return "linked" if result.rowcount else "link_conflict"


def _provision_user(conn, provider, subject, claim):
    username = claim.strip() if isinstance(claim, str) else ""
    if not 1 <= len(username) <= 64 or not username.isprintable():
        return None, "username_invalid"
    if conn.execute("SELECT 1 FROM users WHERE username=? COLLATE NOCASE", (username,)).fetchone():
        return None, "username_taken"
    user_id = str(uuid4())
    user = conn.execute(
        "INSERT INTO users (id, username, password_hash, is_admin, created_date) "
        "VALUES (?, ?, '', 0, ?) RETURNING *",
        (user_id, username, datetime.utcnow().isoformat()),
    ).fetchone()
    conn.execute(
        "INSERT INTO oidc_identities (user_id, issuer, client_id, subject) VALUES (?, ?, ?, ?)",
        (user_id, provider.issuer, provider.client_id, subject),
    )
    return user, None


def _sign_in(conn, request, provider, subject, claim, auto_create):
    user = conn.execute(
        "SELECT u.* FROM users u JOIN oidc_identities i ON i.user_id=u.id "
        "WHERE i.issuer=? AND i.client_id=? AND i.subject=?",
        (provider.issuer, provider.client_id, subject),
    ).fetchone()
    if not user:
        if not auto_create or not conn.execute("SELECT 1 FROM users WHERE is_admin=1 LIMIT 1").fetchone():
            return _return_to_app("unlinked")
        user, failure = _provision_user(conn, provider, subject, claim)
        if failure:
            core._auth_fail(request, f"oidc_{failure}")
            return _return_to_app(failure)
    token = auth._issue_login_session(conn, user)
    if user["totp_enabled"]:
        response = _return_to_app("totp")
        _set_flow_cookie(response, TOTP_COOKIE, token, core.CHALLENGE_LIFETIME_MINS * 60)
        return response
    response = _return_to_app()
    core._set_auth_cookies(response, token, request)
    core._auth_ok(request, user["username"])
    _delete_flow_cookie(response, TOTP_COOKIE)
    return response


@router.get("/auth/oidc/callback")
async def oidc_callback(request: Request):
    state = request.query_params.get("state", "")
    browser = request.cookies.get(FLOW_COOKIE, "")
    with closing(core.get_db()) as conn, conn:
        flow = conn.execute(
            "DELETE FROM oidc_flows WHERE state=? AND browser_key=? AND expires_at>? RETURNING *",
            (state, browser, int(time.time())),
        ).fetchone()
        provider, auto_create = _active_provider(conn)
    if not flow:
        return _return_to_app("error")

    failure = "link_error" if flow["session"] else "error"
    response = _return_to_app(failure)
    session_matches = not flow["session"] or flow["session"] == request.cookies.get(core.SESSION_COOKIE)
    code = request.query_params.get("code")
    returned_issuer = request.query_params.get("iss")
    provider_matches = provider and (
        provider.issuer, provider.client_id, provider.redirect_uri
    ) == (flow["issuer"], flow["client_id"], flow["redirect_uri"])
    if (provider_matches and _on_app_origin(request, provider)
            and session_matches and code and not request.query_params.get("error")
            and returned_issuer in {None, provider.issuer}):
        try:
            client = await _oidc_client(provider)
            token = await client.fetch_access_token(
                grant_type="authorization_code", code=code,
                code_verifier=flow["verifier"], redirect_uri=provider.redirect_uri,
            )
            claims = await client.parse_id_token(
                token, nonce=flow["nonce"], leeway=30,
                claims_options={"iss": {"values": [provider.issuer]},
                                "aud": {"values": [provider.client_id]}},
            )
            if not claims or claims.get("aud") not in (provider.client_id, [provider.client_id]):
                raise ValueError("Missing or invalid ID token audience")
            subject = claims.get("sub")
            if not isinstance(subject, str) or not 1 <= len(subject) <= 255:
                raise ValueError("Invalid subject")
        except PROVIDER_ERRORS:
            core._auth_fail(request, "oidc_token_validation_failed")
        else:
            success = response
            try:
                with closing(core.get_db()) as conn, conn:
                    conn.execute("BEGIN IMMEDIATE")
                    if _active_provider(conn) == (provider, auto_create):
                        if flow["session"]:
                            result = _link_identity(conn, flow["session"], provider, subject)
                            success = _return_to_app(result)
                        else:
                            success = _sign_in(conn, request, provider, subject,
                                               claims.get("preferred_username"), auto_create)
                response = success
            except sqlite3.IntegrityError:
                core._auth_fail(request, "oidc_account_write_failed")
    _delete_flow_cookie(response, FLOW_COOKIE)
    return response


@router.post("/auth/oidc/totp")
def complete_oidc_sign_in(data: VerifySSOCode, request: Request):
    provider, _ = _active_provider()
    if not provider or not _on_app_origin(request, provider):
        raise HTTPException(401, "Single sign-on is disabled")
    ip = core._get_client_ip(request)
    core._check_rate_limit(ip)
    try:
        response = auth._complete_2fa_login(request.cookies.get(TOTP_COOKIE, ""), data.code, request)
    except HTTPException:
        core._record_failed_attempt(ip)
        raise
    core._clear_attempts(ip)
    _delete_flow_cookie(response, TOTP_COOKIE)
    return response
