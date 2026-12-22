"""Durable guide jobs with source/configuration guards and subscription approval."""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi import HTTPException

from app.ai import endpoints
from app.ai import chatgpt_connection
from app.ai.chatgpt_protocol import ChatGPTError
from app.core.foundation import DATA_DIR, get_db
from app.core.paths import resolve_direct_child
from app.guide_builder import ai
from app.guide_builder.pipeline import BuildCancelled, build_guide

log = logging.getLogger(__name__)
_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="guided")
_active = set()
_lock = threading.Lock()


def now():
    return datetime.now(timezone.utc).isoformat()


def query(sql, args=(), one=False):
    conn = get_db()
    try:
        cur = conn.execute(sql, args)
        rows = cur.fetchone() if one else cur.fetchall()
        conn.commit()
        return rows
    finally:
        conn.close()


def recipe_sources(recipe_id):
    from app.recipes.repository import _get_recipe_full
    from app.recipes.files import IMAGE_PDF_CONVERSION_LOCK
    conn = get_db()
    try:
        recipe = _get_recipe_full(recipe_id, conn)
    finally:
        conn.close()
    if not recipe:
        raise HTTPException(404, "Pattern not found")
    directory = resolve_direct_child(DATA_DIR, recipe_id)
    if directory is None:
        raise HTTPException(404, "Pattern not found")
    with IMAGE_PDF_CONVERSION_LOCK:
        names = recipe["images"] if recipe["file_type"] == "images" else ["recipe.pdf"]
        paths = [resolve_direct_child(directory, n) for n in names]
        if not paths or not all(p is not None and p.is_file() for p in paths):
            raise HTTPException(400, "Pattern source files are unavailable")
        digest = hashlib.sha256()
        for p in paths:
            digest.update(p.name.encode())
            with p.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
    return recipe, paths, digest.hexdigest()


def enabled():
    return endpoints.stored().get("ai_guided_enabled", "false") == "true"


def subscription_needed():
    return any(endpoints.resolve(t)["provider"] == "chatgpt_subscription" for t in ("guide", "guide_vision"))


def job_view(row, user):
    if row is None:
        return None
    value = dict(row)
    for key in ("checkpoints", "config_snapshot", "source_fingerprint", "approved_by", "connection_id"):
        value.pop(key, None)
    for key in ("last_event", "events", "report"):
        value[key] = json.loads(value[key])
    owner = chatgpt_connection.status().get("owner_id")
    value.update(can_manage=bool(user.get("is_admin") or row["requester_id"] == user["id"]),
                 can_approve=owner == user["id"] and row["status"] in {"awaiting_approval", "interrupted", "blocked_auth", "blocked_usage"},
                 server_time=now())
    return value


def recipe_guide(recipe_id, user):
    _, _, fingerprint = recipe_sources(recipe_id)
    row = query("SELECT * FROM guides WHERE recipe_id=?", (recipe_id,), True)
    guide = None
    if row:
        guide = dict(row)
        guide["guide"] = json.loads(guide["guide"])
        guide["is_outdated"] = guide.pop("source_fingerprint") != fingerprint
        guide["review_state"] = "unchecked"
        guide.pop("report", None)
    job = query("SELECT * FROM guide_jobs WHERE recipe_id=? ORDER BY created_at DESC LIMIT 1", (recipe_id,), True)
    return {"enabled": enabled(), "guide": guide, "job": job_view(job, user)}


def start(recipe_id, user):
    recipe, paths, fingerprint = recipe_sources(recipe_id)
    cfg = endpoints.stored()
    if not enabled() or cfg.get("ai_enabled", "false").lower() != "true":
        raise HTTPException(403, "Enable AI and guided knitting in AI settings first")
    for task in ("guide",):
        resolved = endpoints.resolve(task, cfg)
        if not resolved["model"] or (resolved["provider"] != "chatgpt_subscription" and not resolved["base_url"]):
            raise HTTPException(400, "Choose an endpoint and model for guide generation")
    job_id = uuid.uuid4().hex
    status = "awaiting_approval" if subscription_needed() else "queued"
    try:
        query("INSERT INTO guide_jobs(id,recipe_id,status,requester_id,created_by,created_at,source_fingerprint,config_snapshot,language) VALUES (?,?,?,?,?,?,?,?,?)",
              (job_id, recipe_id, status, user["id"], user["username"], now(), fingerprint, endpoints.snapshot(), user.get("language", "en")))
    except Exception as exc:
        import sqlite3
        if isinstance(exc, sqlite3.IntegrityError):
            raise HTTPException(409, "A guide build already exists for this pattern") from None
        raise
    if status == "queued":
        submit(job_id)
    return {"job": job_view(query("SELECT * FROM guide_jobs WHERE id=?", (job_id,), True), user)}


def action(job_id, action, user):
    row = query("SELECT * FROM guide_jobs WHERE id=?", (job_id,), True)
    if not row:
        raise HTTPException(404, "Build not found")
    if action == "approve":
        connection = chatgpt_connection.status()
        if not connection.get("connected") or connection.get("owner_id") != user["id"]:
            raise HTTPException(403, "Only the connected subscription owner can approve")
        if row["status"] not in {"awaiting_approval", "interrupted", "blocked_auth", "blocked_usage"}:
            raise HTTPException(409, "This build is not waiting for approval")
        if recipe_sources(row["recipe_id"])[2] != row["source_fingerprint"] or endpoints.snapshot() != row["config_snapshot"]:
            raise HTTPException(409, "Source or AI settings changed. Start a new build")
        chatgpt_connection.unblock(user["id"])
        query("UPDATE guide_jobs SET status='queued',approved_by=?,connection_id=?,error='' WHERE id=?", (user["id"], connection["connection_id"], job_id))
        submit(job_id)
    else:
        if not (user.get("is_admin") or row["requester_id"] == user["id"]):
            raise HTTPException(403, "Only the requester or an admin can manage this build")
        if action == "cancel":
            query("UPDATE guide_jobs SET cancel_requested=1,status='cancelled',finished_at=? WHERE id=? AND status NOT IN ('done','failed','cancelled')", (now(), job_id))
        elif action == "dismiss":
            if row["status"] in {"queued", "running", "awaiting_approval"}:
                raise HTTPException(409, "Cancel the active build first")
            query("UPDATE guide_jobs SET dismissed=1 WHERE id=?", (job_id,))
        elif action == "retry":
            if row["status"] in {"queued", "running", "awaiting_approval"}:
                raise HTTPException(409, "A build is already active")
            query("UPDATE guide_jobs SET dismissed=1 WHERE id=?", (job_id,))
            return start(row["recipe_id"], user)
        else:
            raise HTTPException(404, "Unknown build action")
    return {"job": job_view(query("SELECT * FROM guide_jobs WHERE id=?", (job_id,), True), user)}


def work_queue(user):
    rows = query("SELECT j.*,r.title AS recipe_title FROM guide_jobs j JOIN recipes r ON r.id=j.recipe_id WHERE j.dismissed=0 ORDER BY j.created_at DESC")
    return [job_view(r, user) for r in rows if user.get("is_admin") or r["requester_id"] == user["id"] or job_view(r, user)["can_approve"]]


def forget(conn, recipe_id):
    conn.execute("DELETE FROM guides WHERE recipe_id=?", (recipe_id,))
    conn.execute("DELETE FROM guide_jobs WHERE recipe_id=?", (recipe_id,))
    conn.execute("DELETE FROM guide_preferences WHERE recipe_id=?", (recipe_id,))


def resume():
    rows = query("SELECT * FROM guide_jobs WHERE status IN ('queued','running')")
    for row in rows:
        if row["cancel_requested"]:
            query("UPDATE guide_jobs SET status='cancelled' WHERE id=?", (row["id"],))
        elif row["connection_id"]:
            query("UPDATE guide_jobs SET status='interrupted',approved_by='' WHERE id=?", (row["id"],))
        else:
            query("UPDATE guide_jobs SET status='queued' WHERE id=?", (row["id"],))
            submit(row["id"])


def submit(job_id):
    with _lock:
        if job_id in _active:
            return
        _active.add(job_id)
    _pool.submit(run, job_id)


def run(job_id):
    try:
        _run(job_id)
    except BuildCancelled:
        query("UPDATE guide_jobs SET status='cancelled',finished_at=? WHERE id=?", (now(), job_id))
    except ChatGPTError as exc:
        status = "blocked_usage" if exc.code in {"usage_limited", "subscription_sharing_usage_limit_exceeded"} else "blocked_auth" if "auth" in exc.code else "interrupted"
        query("UPDATE guide_jobs SET status=?,error=?,approved_by='',finished_at=? WHERE id=?", (status, exc.code, now(), job_id))
    except (ai.AIError, endpoints.InferenceError, HTTPException) as exc:
        message = exc.detail if isinstance(exc, HTTPException) else str(exc)
        query("UPDATE guide_jobs SET status='failed',error=?,finished_at=? WHERE id=?", (message[:500], now(), job_id))
    except Exception:
        log.exception("Guide build %s failed", job_id)
        query("UPDATE guide_jobs SET status='failed',error='The guide could not be built. Check server logs.',finished_at=? WHERE id=?", (now(), job_id))
    finally:
        with _lock:
            _active.discard(job_id)


def _run(job_id):
    row = query("SELECT * FROM guide_jobs WHERE id=?", (job_id,), True)
    if not row or row["status"] != "queued":
        return
    query("UPDATE guide_jobs SET status='running',started_at=? WHERE id=? AND status='queued'", (now(), job_id))
    _, paths, fingerprint = recipe_sources(row["recipe_id"])
    cfg = endpoints.stored()
    guide_cfg, vision_cfg = (endpoints.resolve(t, cfg) for t in ("guide", "guide_vision"))
    guide_cfg["language"] = row["language"]
    vision_cfg["language"] = row["language"]
    checkpoints = json.loads(row["checkpoints"])
    checkpoint_lock = threading.Lock()

    def check():
        current = query("SELECT * FROM guide_jobs WHERE id=?", (job_id,), True)
        if not current or current["cancel_requested"] or current["status"] != "running":
            raise BuildCancelled()
        config = endpoints.stored()
        if not enabled() or config.get("ai_enabled", "false").lower() != "true":
            raise endpoints.InferenceError("AI generation has been switched off")
        if endpoints.snapshot() != row["config_snapshot"]:
            raise endpoints.InferenceError("AI settings changed. Start a new guide build")
        if recipe_sources(row["recipe_id"])[2] != row["source_fingerprint"]:
            raise endpoints.InferenceError("The pattern changed. Start a new guide build")
        if row["connection_id"]:
            connection = chatgpt_connection.status()
            if not row["approved_by"] or connection.get("owner_id") != row["approved_by"] or connection.get("connection_id") != row["connection_id"] or not connection.get("connected"):
                raise ChatGPTError("approval_required")

    def subscription(system, content):
        check()
        text = system + "\n\n" + "\n".join(p.get("text", "") for p in content)
        images = [p["image_url"]["url"] for p in content if p.get("type") == "image_url"]
        selected = vision_cfg if images else guide_cfg
        if not row["approved_by"]:
            raise ChatGPTError("approval_required")
        return chatgpt_connection.request(selected["model"], text, images or None,
                    connection_id=row["connection_id"], timeout=selected["timeout"], check=check,
                    reasoning=None if selected["reasoning"] == "default" else selected["reasoning"])

    def checkpoint(key, value):
        with checkpoint_lock:
            if value is None:
                return checkpoints.get(key)
            checkpoints[key] = value
            query("UPDATE guide_jobs SET checkpoints=? WHERE id=?", (json.dumps(checkpoints), job_id))

    def report(event):
        check()
        value = event.as_dict()
        query("UPDATE guide_jobs SET last_event=? WHERE id=?", (json.dumps(value), job_id))

    check()
    client = ai.Client(guide_cfg, vision_cfg, check, subscription, checkpoint)
    with TemporaryDirectory(prefix="knitting-guide-") as directory:
        # Snapshot originals so edits cannot race PDF reading/conversion.
        import shutil
        if len(paths) == 1 and paths[0].suffix.lower() == ".pdf":
            pdf = Path(directory) / "pattern.pdf"
            shutil.copyfile(paths[0], pdf)
        else:
            from PIL import Image, ImageOps
            pdf = Path(directory) / "pattern.pdf"
            images = []
            try:
                for path in paths:
                    with Image.open(path) as image:
                        images.append(ImageOps.exif_transpose(image).convert("RGB"))
                images[0].save(pdf, save_all=True, append_images=images[1:])
            finally:
                for image in images:
                    image.close()
        check()
        result = build_guide(str(pdf), client, report=report, workers=int(guide_cfg["concurrency"]), cancel=lambda: False)
    check()
    from app.guide_builder import schemas
    endpoints.parse_json(json.dumps(result.guide), schemas.GUIDE)
    conn = get_db()
    try:
        conn.execute("BEGIN IMMEDIATE")
        current = conn.execute("SELECT status FROM guide_jobs WHERE id=?", (job_id,)).fetchone()
        if not current or current["status"] != "running":
            raise BuildCancelled()
        conn.execute("INSERT INTO guides(recipe_id,version,guide,built_at,built_by,source_fingerprint,report) VALUES (?,1,?,?,?,?,?) ON CONFLICT(recipe_id) DO UPDATE SET version=guides.version+1,guide=excluded.guide,built_at=excluded.built_at,built_by=excluded.built_by,source_fingerprint=excluded.source_fingerprint,report=excluded.report",
                     (row["recipe_id"], json.dumps(result.guide, ensure_ascii=False), now(), row["created_by"], fingerprint, json.dumps(result.report)))
        conn.execute("UPDATE guide_jobs SET status='done',finished_at=?,report=? WHERE id=?", (now(), json.dumps(result.report), job_id))
        conn.commit()
    finally:
        conn.close()
