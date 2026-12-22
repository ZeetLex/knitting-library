"""Authentication endpoints and account security workflows."""
from contextlib import closing

from app.core.foundation import *


def _users_exist(conn):
    return bool(conn.execute("SELECT EXISTS(SELECT 1 FROM users)").fetchone()[0])


def _validate_initial_admin(username, password):
    username = username.strip() if isinstance(username, str) else ""
    if not username or not isinstance(password, str) or not password:
        raise ValueError("Username and password required")
    if len(password) < 12:
        raise ValueError("Password must be at least 12 characters")
    return username


def _insert_initial_admin(conn, username, password):
    uid = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO users (id, username, password_hash, is_admin, created_date) VALUES (?,?,?,1,?)",
        (uid, username, _hash_password(password), datetime.utcnow().isoformat()),
    )
    return conn.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()


def _read_admin_password_file(filename):
    path = Path(filename)
    try:
        if path.is_file():
            return path.read_text(encoding="utf-8").rstrip("\r\n")
    except (OSError, UnicodeError, ValueError):
        pass
    raise ValueError("KNITTING_ADMIN_PASSWORD_FILE must be a readable UTF-8 file")


def bootstrap_admin():
    """Provision the optional deployment admin before the server accepts requests."""
    username = os.getenv("KNITTING_ADMIN_USERNAME", "")
    password = os.getenv("KNITTING_ADMIN_PASSWORD", "")
    password_file = os.getenv("KNITTING_ADMIN_PASSWORD_FILE", "")
    if not any((username, password, password_file)):
        return

    with closing(get_db()) as conn, conn:
        # Serialize the empty-table check and insert with browser setup and other workers.
        conn.execute("BEGIN IMMEDIATE")
        if _users_exist(conn):
            return
        try:
            if password_file:
                if password:
                    raise ValueError("Set only one of KNITTING_ADMIN_PASSWORD and KNITTING_ADMIN_PASSWORD_FILE")
                password = _read_admin_password_file(password_file)
            username = _validate_initial_admin(username, password)
        except ValueError as exc:
            raise RuntimeError(f"Initial admin setup failed: {exc}") from None
        _insert_initial_admin(conn, username, password)
    logging.getLogger("uvicorn.error").info("Initial administrator created from environment configuration")


def setup_status():
    with closing(get_db()) as conn:
        return {"setup_required": not _users_exist(conn)}


def setup_admin(data: dict, request: Request):
    password = data.get("password", "")
    try:
        username = _validate_initial_admin(data.get("username", ""), password)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None
    with closing(get_db()) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        if _users_exist(conn):
            raise HTTPException(status_code=409, detail="Setup has already been completed")
        user = _insert_initial_admin(conn, username, password)
        token = _issue_login_session(conn, user)
    response = JSONResponse({"token": token, "user": _user_dict(dict(user))})
    _set_auth_cookies(response, token, request)
    _auth_ok(request, username)
    return response


def get_current_user(request: Request) -> dict:
    token = _request_session_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Not logged in")
    conn = get_db()
    row = conn.execute(
        "SELECT u.*, s.expires_at FROM users u JOIN sessions s ON u.id=s.user_id "
        "WHERE s.token=? AND s.is_challenge=0", (token,)
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    # Enforce session expiry
    if row["expires_at"] and row["expires_at"] < datetime.utcnow().isoformat():
        raise HTTPException(status_code=401, detail="Session expired — please log in again")
    return dict(row)


def require_admin(current_user: dict = Depends(get_current_user)) -> dict:
    if not current_user["is_admin"]:
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user


def _verify_token_param(request: Request, token: Optional[str] = None) -> None:
    """Auth check for file-serving endpoints where the browser sends token as
    a query param instead of a header (used by <img> and <iframe> tags)."""
    t = token or _request_session_token(request)
    if not t:
        raise HTTPException(status_code=401, detail="Not logged in")
    conn = get_db()
    row = conn.execute(
        "SELECT u.id, s.expires_at FROM users u JOIN sessions s ON u.id=s.user_id "
        "WHERE s.token=? AND s.is_challenge=0", (t,)
    ).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    if row["expires_at"] and row["expires_at"] < datetime.utcnow().isoformat():
        raise HTTPException(status_code=401, detail="Session expired")

# ── Auth routes ───────────────────────────────────────────────────────────────

def login(data: dict, request: Request):
    # Rate limit by IP to slow brute-force attempts
    ip = _get_client_ip(request)
    try:
        _check_rate_limit(ip)
    except HTTPException:
        _auth_fail(request, reason="rate_limited")
        raise

    username = data.get("username", "").strip()
    password = data.get("password", "")
    if not username or not password:
        raise HTTPException(status_code=400, detail="Username and password required")

    conn = get_db()
    user = conn.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()

    if not user:
        # Record failure even for unknown usernames (prevents username enumeration via timing)
        _record_failed_attempt(ip)
        _auth_fail(request, reason="unknown_user", username=username)
        conn.close()
        raise HTTPException(status_code=401, detail="Incorrect username or password")

    if not _verify_password(password, user["password_hash"]):
        _record_failed_attempt(ip)
        _auth_fail(request, reason="bad_password", username=username)
        conn.close()
        raise HTTPException(status_code=401, detail="Incorrect username or password")

    _clear_attempts(ip)

    token = _issue_login_session(conn, user)
    conn.commit()
    conn.close()
    if user["totp_enabled"]:
        return {"needs_2fa": True, "challenge_token": token}
    _auth_ok(request, username)
    response = JSONResponse({"token": token, "user": _user_dict(dict(user))})
    _set_auth_cookies(response, token, request)
    return response


def _issue_login_session(conn, user) -> str:
    token = secrets.token_hex(32)
    now = datetime.utcnow()
    needs_2fa = bool(user["totp_enabled"])
    lifetime = (
        timedelta(minutes=CHALLENGE_LIFETIME_MINS) if needs_2fa
        else timedelta(days=SESSION_LIFETIME_DAYS)
    )
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_date, expires_at, is_challenge) VALUES (?,?,?,?,?)",
        (token, user["id"], now.isoformat(), (now + lifetime).isoformat(), int(needs_2fa)),
    )
    return token


def logout(request: Request):
    token = _request_session_token(request)
    if token:
        conn = get_db()
        conn.execute("DELETE FROM sessions WHERE token=?", (token,))
        conn.commit()
        conn.close()
    response = JSONResponse({"message": "Logged out"})
    _clear_auth_cookies(response, request)
    return response


def get_me(current_user: dict = Depends(get_current_user)):
    return _user_dict(current_user)


def get_navigation_progress(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    row = conn.execute(
        "SELECT data_json, updated_at FROM app_navigation_progress WHERE user_id=?",
        (current_user["id"],)
    ).fetchone()
    conn.close()
    if not row:
        return {"exists": False}
    try:
        data = json.loads(row["data_json"] or "{}")
    except json.JSONDecodeError:
        data = {}
    return {"exists": True, "updatedAt": row["updated_at"], **data}


def save_navigation_progress(data: dict = Body(default={}), current_user: dict = Depends(get_current_user)):
    allowed_views = {"projects", "home", "recipes", "inventory", "yarnDatabase", "settings", "stats", "help"}
    active_view = str(data.get("activeView") or data.get("active_view") or "home")
    if active_view not in allowed_views:
        active_view = "home"
    payload = {
        "activeView": active_view,
        "projectId": str(data.get("projectId") or "")[:160],
        "returnView": str(data.get("returnView") or "recipes")[:40],
        "returnProjectId": str(data.get("returnProjectId", data.get("projectId")) or "")[:160],
        "recipeId": str(data.get("recipeId") or "")[:160],
        "initialViewMode": str(data.get("initialViewMode") or data.get("initial_view_mode") or "original")[:40],
        "yarnId": str(data.get("yarnId") or "")[:160],
        "updatedAt": datetime.utcnow().isoformat(),
    }
    now = payload["updatedAt"]
    conn = get_db()
    conn.execute(
        """
        INSERT INTO app_navigation_progress (user_id,data_json,updated_at)
        VALUES (?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET
            data_json=excluded.data_json,
            updated_at=excluded.updated_at
        """,
        (current_user["id"], json.dumps(payload), now)
    )
    conn.commit()
    conn.close()
    return {"exists": True, **payload}


def _user_tools_dict(row) -> dict:
    if not row:
        return {"exists": False, "data": {}, "updatedAt": ""}
    try:
        data = json.loads(row["data_json"] or "{}")
    except (TypeError, json.JSONDecodeError):
        data = {}
    return {
        "exists": True,
        "data": data if isinstance(data, dict) else {},
        "updatedAt": row["updated_at"],
    }


# Named with a `user_` prefix so wire_services() cannot clobber the recipe-scoped
# get_recipe_knitting_tools / save_recipe_knitting_tools in app.recipes.repository.
def get_user_knitting_tools(current_user: dict = Depends(get_current_user)):
    conn = get_db()
    row = conn.execute(
        "SELECT data_json, updated_at FROM app_knitting_tools WHERE user_id=?",
        (current_user["id"],)
    ).fetchone()
    conn.close()
    return _user_tools_dict(row)


def save_user_knitting_tools(data: dict = Body(default={}), current_user: dict = Depends(get_current_user)):
    payload = data.get("data") if isinstance(data, dict) and isinstance(data.get("data"), dict) else data
    if not isinstance(payload, dict):
        payload = {}
    payload_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    if len(payload_json.encode("utf-8")) > 200_000:
        raise HTTPException(status_code=413, detail="Tool data is too large")
    now = datetime.utcnow().isoformat()
    conn = get_db()
    conn.execute(
        """
        INSERT INTO app_knitting_tools (user_id,data_json,updated_at)
        VALUES (?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET
            data_json=excluded.data_json,
            updated_at=excluded.updated_at
        """,
        (current_user["id"], payload_json, now)
    )
    conn.commit()
    row = conn.execute(
        "SELECT data_json, updated_at FROM app_knitting_tools WHERE user_id=?",
        (current_user["id"],)
    ).fetchone()
    conn.close()
    return _user_tools_dict(row)


def update_settings(data: dict, current_user: dict = Depends(get_current_user)):
    theme        = data.get("theme",        current_user.get("theme", "light"))
    language     = data.get("language",     current_user.get("language", "en"))
    currency     = data.get("currency",     current_user.get("currency", "NOK"))
    colour_theme = data.get("colour_theme", current_user.get("colour_theme", "terracotta"))
    background   = data.get("background",   current_user.get("background", "floral"))
    if theme not in ("light", "dark"):
        raise HTTPException(status_code=400, detail="Invalid theme")
    if not isinstance(language, str) or not LANGUAGE_CODE_RE.fullmatch(language):
        raise HTTPException(status_code=400, detail="Invalid language")
    if currency not in ("NOK", "USD", "GBP", "HUF", "EUR"):
        raise HTTPException(status_code=400, detail="Invalid currency")
    if colour_theme not in ("terracotta", "rose", "lavender", "sage", "berry", "ocean", "willow"):
        raise HTTPException(status_code=400, detail="Invalid colour theme")
    if background not in ("floral", "default", "realistic", "plain-white", "cotton", "soft-paper", "warm-linen"):
        raise HTTPException(status_code=400, detail="Invalid background")
    conn = get_db()
    conn.execute(
        "UPDATE users SET theme=?, language=?, currency=?, colour_theme=?, background=? WHERE id=?",
        (theme, language, currency, colour_theme, background, current_user["id"])
    )
    conn.commit()
    conn.close()
    return {"theme": theme, "language": language, "currency": currency, "colour_theme": colour_theme, "background": background}


def change_password(data: dict, current_user: dict = Depends(get_current_user)):
    old_pw = data.get("old_password", "")
    new_pw = data.get("new_password", "")
    if not old_pw or not new_pw:
        raise HTTPException(status_code=400, detail="Both passwords required")
    if len(new_pw) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters")
    conn = get_db()
    row  = conn.execute("SELECT password_hash FROM users WHERE id=?", (current_user["id"],)).fetchone()
    stored = row["password_hash"] if row else ""
    if not _verify_password(old_pw, stored):
        conn.close()
        raise HTTPException(status_code=401, detail="Current password is incorrect")
    conn.execute("UPDATE users SET password_hash=? WHERE id=?", (_hash_password(new_pw), current_user["id"]))
    _log_user_action(conn, current_user, "password_updated", metadata={"method": "self_change"})
    conn.commit()
    conn.close()
    return {"message": "Password changed"}


def forgot_password(data: dict, request: Request):
    """Generate a temporary password and email it. Always returns the same response
    to avoid leaking whether an account exists."""
    username_or_email = data.get("username_or_email", "").strip().lower()
    if not username_or_email:
        raise HTTPException(status_code=400, detail="Username or email required")
    conn = get_db()
    user = conn.execute(
        "SELECT id, username, email, password_hash != '' AS has_local_password FROM users "
        "WHERE lower(username)=? OR (email != '' AND lower(email)=?)",
        (username_or_email, username_or_email)
    ).fetchone()
    _GENERIC = {"message": "If an account with that username or email exists and has an address on file, a new password has been sent."}
    if not user or not user["email"] or not user["has_local_password"]:
        conn.close()
        return _GENERIC
    # Build email before committing the DB change so a send failure leaves the password intact
    temp_pw  = ''.join(secrets.choice(string.ascii_letters + string.digits) for _ in range(12))
    base_url = _public_app_url(request)
    cfg_rows = conn.execute("SELECT key, value FROM app_settings WHERE key LIKE 'mail_tmpl_%'").fetchall()
    cfg      = {r["key"]: r["value"] for r in cfg_rows}
    subject  = cfg.get("mail_tmpl_forgot_subject", _DEFAULT_FORGOT_SUBJECT)
    body     = cfg.get("mail_tmpl_forgot_body",    _DEFAULT_FORGOT_BODY)
    tokens   = {"USERNAME": user["username"], "PASSWORD": temp_pw, "APP_URL": base_url}
    try:
        _send_app_mail(user["email"], _render_template(subject, tokens), _render_template(body, tokens))
    except Exception as e:
        conn.close()
        raise HTTPException(status_code=502, detail=f"Could not send email: {e}")
    conn.execute("UPDATE users SET password_hash=? WHERE id=?", (_hash_password(temp_pw), user["id"]))
    _log_user_action(
        conn,
        dict(user),
        "password_updated",
        metadata={"method": "forgot_password"},
    )
    conn.commit()
    conn.close()
    return _GENERIC


# ── Admin: user management ────────────────────────────────────────────────────


def setup_2fa(current_user: dict = Depends(get_current_user)):
    """Generate a new TOTP secret and return a QR code URI for the authenticator app."""
    import pyotp, qrcode, base64, io as _io
    secret = pyotp.random_base32()
    totp   = pyotp.TOTP(secret)
    uri    = totp.provisioning_uri(name=current_user["username"], issuer_name="Knitting Library")
    # Generate QR code as base64 PNG
    qr  = qrcode.make(uri)
    buf = _io.BytesIO()
    qr.save(buf, format="PNG")
    qr_b64 = base64.b64encode(buf.getvalue()).decode()
    # Store the secret temporarily — it only becomes active after the user verifies
    conn = get_db()
    conn.execute("UPDATE users SET totp_secret=? WHERE id=?", (secret, current_user["id"]))
    conn.commit()
    conn.close()
    return {"secret": secret, "qr_code": f"data:image/png;base64,{qr_b64}"}


def verify_2fa_setup(data: dict, current_user: dict = Depends(get_current_user)):
    """Confirm the user's authenticator is working, then enable 2FA."""
    import pyotp
    code = data.get("code", "").strip()
    conn = get_db()
    row  = conn.execute("SELECT totp_secret FROM users WHERE id=?", (current_user["id"],)).fetchone()
    if not row or not row["totp_secret"]:
        conn.close()
        raise HTTPException(status_code=400, detail="No 2FA setup in progress")
    totp = pyotp.TOTP(row["totp_secret"])
    if not totp.verify(code, valid_window=1):
        conn.close()
        raise HTTPException(status_code=400, detail="Incorrect code — check your authenticator app")
    conn.execute("UPDATE users SET totp_enabled=1 WHERE id=?", (current_user["id"],))
    conn.commit()
    conn.close()
    return {"message": "2FA enabled successfully"}


def disable_2fa(data: dict, current_user: dict = Depends(get_current_user)):
    """User disables their own 2FA (requires password confirmation)."""
    password = data.get("password", "")
    conn = get_db()
    row  = conn.execute("SELECT password_hash FROM users WHERE id=?", (current_user["id"],)).fetchone()
    stored = row["password_hash"] if row else ""
    if not _verify_password(password, stored):
        conn.close()
        raise HTTPException(status_code=401, detail="Incorrect password")
    conn.execute("UPDATE users SET totp_secret=NULL, totp_enabled=0 WHERE id=?", (current_user["id"],))
    conn.commit()
    conn.close()
    return {"message": "2FA disabled"}


def verify_2fa_login(data: dict, request: Request):
    """Second step of login when 2FA is enabled.
    The first login step returns needs_2fa=True and a temporary challenge token
    instead of a full session token. This endpoint exchanges the challenge + TOTP
    code for a real session token."""
    challenge = data.get("challenge_token", "")
    code      = data.get("code", "").strip()
    return _complete_2fa_login(challenge, code, request)


def _complete_2fa_login(challenge: str, code: str, request: Request):
    import pyotp
    if not challenge or not code:
        raise HTTPException(status_code=400, detail="challenge_token and code required")
    conn = get_db()
    row  = conn.execute(
        "SELECT u.*, s.expires_at, s.token AS session_token FROM users u JOIN sessions s ON u.id=s.user_id "
        "WHERE s.token=? AND s.is_challenge=1",
        (challenge,)
    ).fetchone()
    if not row:
        conn.close()
        _auth_fail(request, reason="invalid_2fa_challenge")
        raise HTTPException(status_code=401, detail="Invalid or expired challenge")
    # Check the challenge token hasn't expired
    if row["expires_at"] and row["expires_at"] < datetime.utcnow().isoformat():
        conn.execute("DELETE FROM sessions WHERE token=?", (challenge,))
        conn.commit()
        conn.close()
        _auth_fail(request, reason="2fa_challenge_expired", username=row["username"])
        raise HTTPException(status_code=401, detail="Challenge expired — please log in again")
    if not row["totp_enabled"] or not row["totp_secret"]:
        conn.close()
        raise HTTPException(status_code=401, detail="Invalid or expired challenge")
    totp = pyotp.TOTP(row["totp_secret"])
    if not totp.verify(code, valid_window=1):
        conn.close()
        _auth_fail(request, reason="bad_2fa_code", username=row["username"])
        raise HTTPException(status_code=401, detail="Incorrect 2FA code")
    # Upgrade the challenge session to a real session with a full expiry
    session_exp = (datetime.utcnow() + timedelta(days=SESSION_LIFETIME_DAYS)).isoformat()
    updated = conn.execute(
        "UPDATE sessions SET is_challenge=0, expires_at=? WHERE token=? AND is_challenge=1",
        (session_exp, challenge)
    )
    conn.commit()
    conn.close()
    if not updated.rowcount:
        raise HTTPException(status_code=401, detail="Invalid or expired challenge")
    _auth_ok(request, row["username"])
    # Use the token as stored by the server, not the client's copy of it.
    session_token = row["session_token"]
    response = JSONResponse({"token": session_token, "user": _user_dict(dict(row))})
    _set_auth_cookies(response, session_token, request)
    return response

# ── GitHub release notes ──────────────────────────────────────────────────────


__all__ = [name for name in globals() if not name.startswith("__")]
