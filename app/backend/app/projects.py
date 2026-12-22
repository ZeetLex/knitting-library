"""Household project API. A project may exist without a recipe."""
import uuid
import json
import math
from contextlib import closing
from datetime import datetime, timezone

from fastapi import APIRouter, Body, Depends, HTTPException
from app.core.foundation import get_db, _log_user_action
from app.auth.service import get_current_user

router = APIRouter(prefix="/api/projects")


def project_time(value, field):
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return parsed.replace(tzinfo=parsed.tzinfo or timezone.utc).astimezone(timezone.utc).replace(tzinfo=None).isoformat()
    except (ValueError, TypeError):
        raise HTTPException(400, f"Invalid {field}")


def project_record(conn, project_id, user, editable=False):
    row = conn.execute("SELECT * FROM project_sessions WHERE id=?", (project_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Project not found")
    result = dict(row)
    result["can_edit"] = bool(user.get("is_admin") or row["user_id"] == user["id"])
    if editable and not result["can_edit"]:
        raise HTTPException(403, "Only the project owner or an admin can edit this project")
    result["status"] = "finished" if row["finished_at"] else "active"
    result["yarns"] = [dict(r) for r in conn.execute("SELECT yarn_id,yarn_colour_id,name,colour FROM project_yarns WHERE project_id=? ORDER BY position", (project_id,))]
    result["tags"] = [r[0] for r in conn.execute("SELECT tag FROM project_tags WHERE project_id=? ORDER BY tag", (project_id,))]
    recipe = conn.execute("SELECT id,title,file_type,thumbnail_path,thumbnail_version FROM recipes WHERE id=?", (row["recipe_id"],)).fetchone()
    result["recipe"] = dict(recipe) if recipe else None
    return result


def project_write(conn, project_id, data, user):
    old = project_record(conn, project_id, user, editable=True)
    values = {key: data.get(key, old[key]) for key in ("name", "size", "designer", "needle_sizes", "notes", "recipe_id", "started_at", "finished_at", "progress_percent", "short_note", "archived_at")}
    for key in ("name", "size", "designer", "needle_sizes", "notes", "short_note"):
        if not isinstance(values[key], str) or len(values[key]) > (20000 if key == "notes" else 500):
            raise HTTPException(400, f"Invalid {key}")
        values[key] = values[key].strip()
    if not values["name"]:
        raise HTTPException(400, "Project name is required")
    values["started_at"] = project_time(values["started_at"], "start date")
    values["finished_at"] = project_time(values["finished_at"], "finish date") if values["finished_at"] else None
    if values["finished_at"] and values["finished_at"] < values["started_at"]:
        raise HTTPException(400, "Finish date must be after start date")
    progress = values["progress_percent"]
    if type(progress) is not int or not 0 <= progress <= 100:
        raise HTTPException(400, "Progress must be an integer from 0 to 100")
    if values["finished_at"] and values["finished_at"] != old["finished_at"]:
        values["progress_percent"] = 100
    values["archived_at"] = project_time(values["archived_at"], "archive date") if values["archived_at"] else None
    values["recipe_id"] = values["recipe_id"] or None
    if values["recipe_id"] is not None and not isinstance(values["recipe_id"], str):
        raise HTTPException(400, "Invalid recipe ID")
    if values["recipe_id"] and not conn.execute("SELECT id FROM recipes WHERE id=?", (values["recipe_id"],)).fetchone():
        raise HTTPException(404, "Recipe not found")
    yarns = data.get("yarns", old["yarns"])
    tags = data.get("tags", old["tags"])
    if not isinstance(yarns, list) or len(yarns) > 50 or not isinstance(tags, list) or len(tags) > 50:
        raise HTTPException(400, "Invalid yarns or tags")
    cleaned = []
    for yarn in yarns:
        if not isinstance(yarn, dict):
            raise HTTPException(400, "Invalid yarn entry")
        yid, cid = yarn.get("yarn_id") or None, yarn.get("yarn_colour_id") or None
        if (yid is not None and not isinstance(yid, str)) or (cid is not None and not isinstance(cid, str)):
            raise HTTPException(400, "Invalid yarn ID")
        name, colour = str(yarn.get("name") or "").strip(), str(yarn.get("colour") or "").strip()
        if yid:
            row = conn.execute("SELECT name FROM yarns WHERE id=?", (yid,)).fetchone()
            if not row:
                raise HTTPException(400, "Yarn not found")
            name = row[0]
        if cid:
            row = conn.execute("SELECT name FROM yarn_colours WHERE id=? AND yarn_id=?", (cid, yid)).fetchone()
            if not row:
                raise HTTPException(400, "Yarn colour does not belong to this yarn")
            colour = row[0]
        if not name or len(name) > 500 or len(colour) > 500:
            raise HTTPException(400, "Yarn name is required")
        cleaned.append((yid, cid, name, colour))
    if any(not isinstance(t, str) or not t.strip() or len(t) > 100 for t in tags):
        raise HTTPException(400, "Invalid project tag")
    project_tools_relink(conn, project_id, old["recipe_id"], values["recipe_id"])
    conn.execute("UPDATE project_sessions SET " + ",".join(f"{key}=?" for key in values) + " WHERE id=?", (*values.values(), project_id))
    conn.execute("UPDATE project_feedback SET recipe_id=? WHERE session_id=?", (values["recipe_id"], project_id))
    conn.execute("DELETE FROM project_yarns WHERE project_id=?", (project_id,))
    conn.executemany("INSERT INTO project_yarns VALUES (?,?,?,?,?,?)", [(project_id, i, *y) for i, y in enumerate(cleaned)])
    conn.execute("UPDATE project_sessions SET yarn_id=?,yarn_colour_id=? WHERE id=?", (cleaned[0][0] if cleaned else None, cleaned[0][1] if cleaned else None, project_id))
    conn.execute("DELETE FROM project_tags WHERE project_id=?", (project_id,))
    conn.executemany("INSERT INTO project_tags VALUES (?,?)", [(project_id, t) for t in sorted(set(t.strip() for t in tags))])
    _log_user_action(conn, user, "project_session_updated", recipe_id=values["recipe_id"], recipe_title=values["name"], metadata={"session_id": project_id})
    return project_record(conn, project_id, user)


def project_tools_relink(conn, project_id, previous_recipe_id, next_recipe_id):
    """Keep tools when detaching; an attached recipe's existing tools take priority."""
    if previous_recipe_id == next_recipe_id:
        return
    if previous_recipe_id:
        conn.execute("""INSERT INTO project_knitting_tools(project_id,user_id,data_json,updated_at)
            SELECT ?,user_id,data_json,updated_at FROM recipe_knitting_tools WHERE recipe_id=?
            ON CONFLICT(project_id,user_id) DO UPDATE SET
                data_json=excluded.data_json,updated_at=excluded.updated_at""", (project_id, previous_recipe_id))
    if next_recipe_id:
        conn.execute("""INSERT INTO recipe_knitting_tools(recipe_id,user_id,data_json,updated_at)
            SELECT ?,user_id,data_json,updated_at FROM project_knitting_tools WHERE project_id=?
            ON CONFLICT(recipe_id,user_id) DO NOTHING""", (next_recipe_id, project_id))


def project_tools_result(row):
    return {"exists": bool(row), "data": json.loads(row["data_json"]) if row else {},
            "updatedAt": row["updated_at"] if row else ""}


@router.get("/{project_id}/knitting-tools")
def get_project_knitting_tools(project_id: str, current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn:
        project = project_record(conn, project_id, current_user)
        if project["recipe_id"]:
            row = conn.execute("SELECT data_json,updated_at FROM recipe_knitting_tools WHERE recipe_id=? AND user_id=?", (project["recipe_id"], current_user["id"])).fetchone()
        else:
            row = conn.execute("SELECT data_json,updated_at FROM project_knitting_tools WHERE project_id=? AND user_id=?", (project_id, current_user["id"])).fetchone()
        return {**project_tools_result(row), "recipeId": project["recipe_id"]}


@router.put("/{project_id}/knitting-tools")
def save_project_knitting_tools(project_id: str, data: dict = Body(...), current_user: dict = Depends(get_current_user)):
    payload = data.get("data")
    if not isinstance(payload, dict):
        raise HTTPException(400, "Tool data must be an object")
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > 200_000:
        raise HTTPException(413, "Tool data is too large")
    with closing(get_db()) as conn, conn:
        project = project_record(conn, project_id, current_user)
        # A delayed autosave from before linking must never overwrite recipe tools.
        if "recipe_id" in data and data["recipe_id"] != project["recipe_id"]:
            raise HTTPException(409, "The attached recipe changed. Reload the project tools.")
        table, key, value = ("recipe_knitting_tools", "recipe_id", project["recipe_id"]) if project["recipe_id"] else ("project_knitting_tools", "project_id", project_id)
        conn.execute(f"""INSERT INTO {table}({key},user_id,data_json,updated_at) VALUES (?,?,?,?)
            ON CONFLICT({key},user_id) DO UPDATE SET data_json=excluded.data_json,updated_at=excluded.updated_at""",
            (value, current_user["id"], encoded, datetime.utcnow().isoformat()))
        row = conn.execute(f"SELECT data_json,updated_at FROM {table} WHERE {key}=? AND user_id=?", (value, current_user["id"])).fetchone()
        return {**project_tools_result(row), "recipeId": project["recipe_id"]}


def project_milestone(data_json):
    if not data_json:
        return None
    try:
        data = json.loads(data_json)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    target = data.get("roundGoal")
    if type(target) not in (int, float) or not 0 < target <= 1_000_000 or target != int(target):
        return None
    # Older milestones tracked completed rounds and stored no metric.
    metric = "row" if data.get("roundGoalMetric") == "row" else "rounds"
    current = data.get("currentRow" if metric == "row" else "completedRounds")
    if current is None and metric == "row":
        current = data.get("row")
    try:
        current = float(current)
    except (TypeError, ValueError, OverflowError):
        current = 0
    return {"metric": metric, "current": max(0, current) if math.isfinite(current) else 0, "target": int(target)}


@router.get("")
def list_projects(current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn:
        rows = conn.execute("""
            SELECT p.id, COALESCE(recipe_tools.data_json, project_tools.data_json) AS tools_json
            FROM project_sessions AS p
            LEFT JOIN recipe_knitting_tools AS recipe_tools
                ON recipe_tools.recipe_id = p.recipe_id AND recipe_tools.user_id = :user_id
                AND p.finished_at IS NULL AND p.archived_at IS NULL
            LEFT JOIN project_knitting_tools AS project_tools
                ON project_tools.project_id = p.id AND project_tools.user_id = :user_id
                AND p.recipe_id IS NULL AND p.finished_at IS NULL AND p.archived_at IS NULL
            ORDER BY p.started_at DESC, p.id
        """, {"user_id": current_user["id"]}).fetchall()
        return {"projects": [
            {**project_record(conn, row["id"], current_user), "milestone": project_milestone(row["tools_json"])}
            for row in rows
        ]}


def create_project_record(conn, data, user):
    project_id = str(uuid.uuid4())
    conn.execute("INSERT INTO project_sessions (id,user_id,username,started_at) VALUES (?,?,?,?)", (project_id, user["id"], user["username"], datetime.utcnow().isoformat()))
    result = project_write(conn, project_id, data, user)
    _log_user_action(conn, user, "project_started", recipe_id=result["recipe_id"], recipe_title=result["name"], metadata={"session_id": project_id})
    return result


@router.post("")
def create_project(data: dict = Body(...), current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn, conn:
        return create_project_record(conn, data, current_user)


@router.get("/{project_id}")
def get_project(project_id: str, current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn:
        return project_record(conn, project_id, current_user)


@router.put("/{project_id}")
def update_project(project_id: str, data: dict = Body(...), current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn, conn:
        return project_write(conn, project_id, data, current_user)


@router.post("/{project_id}/finish")
def complete_project(project_id: str, current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn, conn:
        result = project_write(conn, project_id, {"finished_at": datetime.utcnow().isoformat()}, current_user)
        _log_user_action(conn, current_user, "project_finished", recipe_id=result["recipe_id"], recipe_title=result["name"], metadata={"session_id": project_id})
        return result


@router.post("/{project_id}/reopen")
def resume_project(project_id: str, current_user: dict = Depends(get_current_user)):
    return update_project(project_id, {"finished_at": None}, current_user)


@router.put("/{project_id}/recipe")
def link_project_recipe(project_id: str, data: dict = Body(...), current_user: dict = Depends(get_current_user)):
    return update_project(project_id, {"recipe_id": data.get("recipe_id")}, current_user)


@router.delete("/{project_id}")
def remove_project(project_id: str, current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn, conn:
        project_record(conn, project_id, current_user, editable=True)
        conn.execute("DELETE FROM project_feedback WHERE session_id=?", (project_id,))
        conn.execute("UPDATE inventory_log SET session_id=NULL WHERE session_id=?", (project_id,))
        conn.execute("DELETE FROM project_sessions WHERE id=?", (project_id,))
        return {"ok": True}


@router.post("/{project_id}/copy")
def copy_project(project_id: str, data: dict = Body(default={}), current_user: dict = Depends(get_current_user)):
    with closing(get_db()) as conn:
        source = project_record(conn, project_id, current_user)
    fields = {key: source[key] for key in ("recipe_id", "size", "designer", "needle_sizes", "yarns", "tags")}
    name = data.get("name", f"Copy of {source['name']}")
    if not isinstance(name, str):
        raise HTTPException(400, "Invalid name")
    fields["name"] = name[:500]
    return create_project(fields, current_user)


@router.post("/{project_id}/archive")
def archive_project(project_id: str, current_user: dict = Depends(get_current_user)):
    return update_project(project_id, {"archived_at": datetime.utcnow().isoformat()}, current_user)


@router.post("/{project_id}/restore")
def restore_project(project_id: str, current_user: dict = Depends(get_current_user)):
    return update_project(project_id, {"archived_at": None}, current_user)
