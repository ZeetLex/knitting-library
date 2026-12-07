"""Shared local/hosted inference, independent of the legacy service namespace."""
from __future__ import annotations

import contextlib
import hashlib
import json
import math
import threading
import time
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx
from jsonschema import Draft202012Validator

TASKS = ("scan", "cleanup", "guide", "guide_vision")
KINDS = ("generic", "openai", "openrouter", "ollama", "lmstudio")
MASK = "••••••••"
_slots: dict[str, list[int]] = {}
_slots_lock = threading.Lock()


class InferenceError(RuntimeError):
    pass


def stored() -> dict:
    from app.core.foundation import get_db
    conn = get_db()
    try:
        return {r["key"]: r["value"] for r in conn.execute("SELECT key,value FROM app_settings WHERE key LIKE 'ai_%'")}
    finally:
        conn.close()


def overrides(cfg: dict) -> dict:
    value = cfg.get("ai_task_overrides", "{}")
    return json.loads(value) if isinstance(value, str) else value


def _number(value, default, low, high):
    try:
        number = float(value)
        return min(high, max(low, number)) if math.isfinite(number) else default
    except (ValueError, TypeError):
        return default


def resolve(task: str, cfg: dict | None = None) -> dict:
    cfg = stored() if cfg is None else cfg
    result = {
        "provider": cfg.get("ai_provider", "openai_compatible"),
        "kind": cfg.get("ai_endpoint_type", "generic"),
        "base_url": cfg.get("ai_base_url", "http://host.docker.internal:11434/v1").rstrip("/"),
        "model": cfg.get("ai_chatgpt_model", "") if cfg.get("ai_provider") == "chatgpt_subscription" else cfg.get("ai_model", ""),
        "api_key": cfg.get("ai_api_key", ""), "timeout": _number(cfg.get("ai_timeout"), 600, 10, 1800),
        "max_tokens": int(_number(cfg.get("ai_max_output_tokens"), 32768, 64, 131072)),
        "context_tokens": 32768, "concurrency": 1, "format": "auto", "reasoning": "default",
        "temperature": _number(cfg.get("ai_cleanup_temperature" if task == "cleanup" else "ai_scan_temperature"), .02, 0, 2),
        "vision": "auto",
    }
    settings = overrides(cfg)
    if task == "guide_vision":
        result.update(settings.get("scan", {}))
    result.update(settings.get(task, {}))
    result["base_url"] = result["base_url"].rstrip("/")
    if result["provider"] == "chatgpt_subscription" and result["reasoning"] == "default":
        result["reasoning"] = cfg.get("ai_chatgpt_reasoning", "low")
    if task in {"guide", "guide_vision"}:
        result["max_tokens"] = min(result["max_tokens"], 8192)
    return result


def public_settings() -> dict:
    cfg = stored()
    tasks = overrides(cfg)
    for task in tasks.values():
        if task.get("api_key"):
            task["api_key"] = MASK
    effective = {}
    for task in TASKS:
        r = resolve(task, cfg)
        effective[task] = {k: r[k] for k in ("provider", "kind", "base_url", "model")}
    return {"endpoint_type": cfg.get("ai_endpoint_type", "generic"), "tasks": tasks,
            "guided_enabled": cfg.get("ai_guided_enabled", "false") == "true", "effective": effective}


def save_settings(data: dict) -> dict:
    cfg = stored()
    if 'guided_enabled' in data and not isinstance(data['guided_enabled'], bool):
        raise ValueError('Guided knitting switch must be a boolean')
    kind = data.get("endpoint_type", cfg.get("ai_endpoint_type", "generic"))
    if kind not in KINDS:
        raise ValueError("Unknown endpoint type")
    previous = overrides(cfg)
    tasks = data.get("tasks", previous)
    if not isinstance(tasks, dict) or set(tasks) - set(TASKS):
        raise ValueError("Unknown AI task")
    allowed = set(resolve("guide", {"ai_task_overrides": "{}"}))
    cleaned = {}
    for name, values in tasks.items():
        if not isinstance(values, dict) or set(values) - allowed:
            raise ValueError("Unknown task option")
        values = {k: v for k, v in values.items() if v is not None}
        if values.get("api_key") == MASK:
            values["api_key"] = previous.get(name, {}).get("api_key", "")
        for key, low, high in (("timeout", 10, 1800), ("max_tokens", 64, 131072),
                               ("context_tokens", 2048, 2097152), ("concurrency", 1, 4), ("temperature", 0, 2)):
            if key in values:
                if key == "temperature" and values[key] == "default":
                    continue
                value = float(values[key])
                if not math.isfinite(value) or not low <= value <= high or (key != "temperature" and not value.is_integer()):
                    raise ValueError(f"Invalid {key}")
                values[key] = value if key == "temperature" else int(value)
        if values.get("kind", "generic") not in KINDS or values.get("provider", "openai_compatible") not in {"openai_compatible", "chatgpt_subscription"}:
            raise ValueError("Invalid provider")
        if values.get("format", "auto") not in {"auto", "schema", "json", "prompt"} or values.get("vision", "auto") not in {"auto", "yes", "no"}:
            raise ValueError("Invalid output or vision mode")
        if "reasoning" in values and values["reasoning"] not in {"default", "off", "on", "none", "minimal", "low", "medium", "high", "xhigh", "max"}:
            raise ValueError("Invalid reasoning setting")
        if "base_url" in values:
            url = urlsplit(values["base_url"])
            if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.query or url.fragment:
                raise ValueError("Endpoint must be an HTTP(S) base URL without credentials or query")
        if name in {"scan", "cleanup"} and "provider" in values and values["provider"] != cfg.get("ai_provider", "openai_compatible"):
            raise ValueError("Transcription uses the shared connection type; configure endpoint/model overrides or change the shared provider")
        if name in {"scan", "cleanup"} and cfg.get("ai_provider") == "chatgpt_subscription" and values.get("reasoning", "default") not in {"default", "none", "low", "medium"}:
            raise ValueError("Use a supported subscription transcription reasoning level")
        cleaned[name] = values
    from app.core.foundation import get_db
    conn = get_db()
    try:
        for key, value in {"ai_endpoint_type": kind, "ai_task_overrides": json.dumps(cleaned),
                           "ai_guided_enabled": "true" if data.get("guided_enabled", cfg.get("ai_guided_enabled") == "true") else "false"}.items():
            conn.execute("INSERT INTO app_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))
        conn.commit()
    finally:
        conn.close()
    return public_settings()


def snapshot() -> str:
    # Detect credential changes without persisting credentials in jobs.
    return hashlib.sha256(json.dumps(stored(), sort_keys=True).encode()).hexdigest()


@contextlib.contextmanager
def server_slot(config: dict, check=lambda: None):
    origin = urlsplit(config["base_url"])
    key = f"{origin.scheme}://{origin.netloc}" if config["provider"] != "chatgpt_subscription" else "subscription"
    limit = int(config["concurrency"])
    while True:
        check()
        with _slots_lock:
            active = _slots.setdefault(key, [])
            if len(active) < min([limit, *active]):
                active.append(limit)
                break
        time.sleep(.1)
    try:
        check()
        yield
    finally:
        with _slots_lock:
            active.remove(limit)


def _root(cfg):
    base = cfg["base_url"].rstrip("/")
    return base[:-3] if base.endswith("/v1") else base


def capabilities(cfg: dict) -> dict:
    """Metadata only: never send pattern content, and never query another provider."""
    result = {"vision": None, "reasoning": [], "context_tokens": None, "models": [], "available": False}
    headers = {"Authorization": f"Bearer {cfg['api_key']}"} if cfg.get("api_key") else {}
    try:
        with httpx.Client(timeout=10, headers=headers) as client:
            if cfg["kind"] == "ollama":
                tags = client.get(_root(cfg) + "/api/tags"); tags.raise_for_status()
                result["models"] = [m["name"] for m in tags.json().get("models", [])]
                if cfg["model"]:
                    res = client.post(_root(cfg) + "/api/show", json={"model": cfg["model"]}); res.raise_for_status()
                    info = res.json()
                    result["vision"] = "vision" in info["capabilities"] if "capabilities" in info else None
                    result["reasoning"] = (info.get("thinking") or {}).get("values", [])
                    active = client.get(_root(cfg) + "/api/ps")
                    if active.is_success:
                        item = next((m for m in active.json().get("models", []) if m.get("name") == cfg["model"]), {})
                        result["context_tokens"] = item.get("context_length")
            elif cfg["kind"] == "lmstudio":
                res = client.get(_root(cfg) + "/api/v1/models"); res.raise_for_status()
                models = res.json().get("models", [])
                result["models"] = [m["key"] for m in models if m.get("type") == "llm"]
                info = next((m for m in models if m.get("key") == cfg["model"] or any(i.get("id") == cfg["model"] for i in m.get("loaded_instances", []))), {})
                caps = info.get("capabilities", {})
                result["vision"] = caps.get("vision")
                result["reasoning"] = caps.get("reasoning", {}).get("allowed_options", [])
                instances = info.get("loaded_instances", [])
                result["context_tokens"] = min((i["config"]["context_length"] for i in instances if i.get("config", {}).get("context_length")), default=None)
            else:
                res = client.get(cfg["base_url"] + "/models"); res.raise_for_status()
                models = res.json().get("data", [])
                result["models"] = [m["id"] for m in models]
                if cfg["kind"] == "openrouter":
                    info = next((m for m in models if m["id"] == cfg["model"]), {})
                    result["vision"] = "image" in info.get("architecture", {}).get("input_modalities", [])
                    result["context_tokens"] = info.get("context_length")
                    result["reasoning"] = info.get("reasoning", {}).get("supported_efforts", [])
            result["available"] = True
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        pass
    return result


def parse_json(text: str, schema: dict) -> dict:
    text = text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
    try:
        data = json.loads(text)
    except ValueError:
        raise InferenceError("The model returned invalid JSON. Try schema mode or a different model.") from None
    errors = list(Draft202012Validator(schema).iter_errors(data))
    if errors:
        raise InferenceError("The model response does not match the required structure: " + "; ".join("/".join(map(str, e.path)) or "$" for e in errors[:4]))
    return data


@dataclass
class Result:
    text: str
    usage: dict
    mode: str
    seconds: float


class Endpoint:
    def __init__(self, config: dict, check=lambda: None, subscription=None):
        self.cfg = config
        self.check = check
        self.subscription = subscription
        self.info = capabilities(config) if config["provider"] != "chatgpt_subscription" else {}

    def budget(self, system: str, content: list, schema=None) -> int:
        text = system + "\n" + "\n".join(p.get("text", "") for p in content)
        if schema:
            text += json.dumps(schema)
        # Conservative byte estimate; image allowance is intentionally generous.
        estimate = math.ceil(len(text.encode("utf-8")) / 2) + 2048 * sum(p.get("type") == "image_url" for p in content) + 512
        context = min(self.cfg["context_tokens"], self.info.get("context_tokens") or self.cfg["context_tokens"])
        if estimate + 512 > context:
            raise InferenceError("This request exceeds the configured context budget. Increase context in the model server and AI settings, or choose a larger-context model.")
        return min(self.cfg["max_tokens"], context - estimate)

    def ask(self, system: str, content: list, schema=None, name="answer") -> Result:
        self.check()
        if not self.cfg["model"]:
            raise InferenceError("Choose a model in AI settings.")
        images = [p["image_url"]["url"] for p in content if p.get("type") == "image_url"]
        if images and (self.cfg.get("vision") == "no" or (self.info.get("vision") is False and self.cfg.get("vision") != "yes")):
            raise InferenceError("This task needs a vision model. Configure guide vision in AI settings.")
        limit = self.budget(system, content, schema)
        mode = self.cfg["format"] if schema else "text"
        mode = "schema" if mode == "auto" else mode
        effort = self.cfg["reasoning"]
        if self.cfg["provider"] != "chatgpt_subscription" and self.cfg["kind"] in {"ollama", "lmstudio", "openrouter"} and effort != "default":
            names = self.info.get("reasoning", [])
            mapped = {"on": True, "off": False}.get(effort, effort) if self.cfg["kind"] == "ollama" else effort
            if mapped not in names:
                raise InferenceError("The selected thinking setting is not confirmed by this model. Refresh capabilities or choose Model default.")
        started = time.monotonic()
        corrective = ""
        for attempt in range(2 if schema else 1):
            prompt = system + corrective
            if schema:
                prompt += "\nReturn ONE JSON object, not the schema. Required JSON schema:\n" + json.dumps(schema, ensure_ascii=False)
            with server_slot(self.cfg, self.check):
                self.check()
                if self.cfg["provider"] == "chatgpt_subscription":
                    if not self.subscription:
                        raise InferenceError("Subscription owner approval is required.")
                    data = self.subscription(prompt, content)
                    result = Result(data["text"], data.get("usage", {}), "application-validated" if schema else "text", time.monotonic() - started)
                else:
                    result = self._http(prompt, content, schema, name, mode, effort, limit)
            if not schema:
                return result
            try:
                parse_json(result.text, schema)
                return result
            except InferenceError as exc:
                if attempt:
                    raise
                corrective = "\nYour previous answer was invalid. " + str(exc) + " Reply again with the required data."
        raise InferenceError("No usable response")

    def _http(self, system, content, schema, name, mode, effort, limit):
        cfg = self.cfg
        messages = [{"role": "system", "content": system}, {"role": "user", "content": content}]
        body = {"model": cfg["model"], "messages": messages, "max_tokens": limit, "stream": False}
        if cfg["temperature"] is not None and cfg["temperature"] != "default":
            body["temperature"] = cfg["temperature"]
        url = cfg["base_url"] + "/chat/completions"
        native_lm = cfg["kind"] == "lmstudio" and effort != "default"
        if cfg["kind"] == "ollama":
            messages = [{"role": "system", "content": system}, {"role": "user", "content": "\n".join(p.get("text", "") for p in content)}]
            images = [p["image_url"]["url"].split(",", 1)[1] for p in content if p.get("type") == "image_url"]
            if images:
                messages[1]["images"] = images
            url = _root(cfg) + "/api/chat"
            body = {"model": cfg["model"], "messages": messages, "stream": False,
                    "options": {"num_ctx": cfg["context_tokens"], "num_predict": limit}}
            if cfg["temperature"] is not None and cfg["temperature"] != "default":
                body["options"]["temperature"] = cfg["temperature"]
            if schema and mode != "prompt":
                body["format"] = schema if mode == "schema" else "json"
            if effort != "default":
                body["think"] = {"on": True, "off": False}.get(effort, effort)
        elif native_lm:
            url = _root(cfg) + "/api/v1/chat"
            body = {"model": cfg["model"], "system_prompt": system, "input": [
                {"type": "image", "data_url": p["image_url"]["url"]} if p.get("type") == "image_url" else {"type": "text", "content": p.get("text", "")}
                for p in content], "stream": False, "store": False, "reasoning": effort,
                "context_length": cfg["context_tokens"], "max_output_tokens": limit}
            if cfg["temperature"] is not None and cfg["temperature"] != "default":
                body["temperature"] = cfg["temperature"]
            mode = "application-validated" if schema else "text"
        else:
            if schema and mode == "schema":
                body["response_format"] = {"type": "json_schema", "json_schema": {"name": name, "strict": True, "schema": schema}}
            elif schema and mode == "json":
                body["response_format"] = {"type": "json_object"}
            if cfg["kind"] == "openrouter":
                body["provider"] = {"data_collection": "deny"}
                if effort != "default":
                    body["reasoning"] = {"effort": effort}
            elif cfg["kind"] == "openai":
                body["max_completion_tokens"] = body.pop("max_tokens")
                if effort != "default":
                    body["reasoning_effort"] = effort
                    body.pop("temperature", None)
        headers = {"Authorization": f"Bearer {cfg['api_key']}"} if cfg.get("api_key") else {}
        began = time.monotonic()
        with httpx.Client(timeout=cfg["timeout"], headers=headers) as client:
            transient = 0
            while True:
                self.check()
                try:
                    response = client.post(url, json=body)
                except httpx.HTTPError:
                    raise InferenceError("Could not reach the AI server, or the request timed out. Check its address, loaded model and timeout.") from None
                if response.status_code in {429, 502, 503, 504} and transient < 2:
                    transient += 1
                    for _ in range(4 * transient):
                        self.check(); time.sleep(.25)
                    continue
                if response.status_code in {400, 422} and schema and cfg["format"] == "auto":
                    # Downgrade only explicit format incompatibility, never authentication/context errors.
                    error = response.text.lower()
                    if any(x in error for x in ("response_format", "json_schema", "unsupported format")):
                        if "response_format" in body:
                            body.pop("response_format")
                            if mode == "schema":
                                mode = "json"; body["response_format"] = {"type": "json_object"}
                            else:
                                mode = "application-validated"
                            continue
                        if "format" in body:
                            body.pop("format")
                            if mode == "schema":
                                mode = "json"
                                body["format"] = "json"
                            else:
                                mode = "application-validated"
                            continue
                if response.status_code in {401, 403}:
                    raise InferenceError("AI server authentication failed. Check the configured API key and access.")
                if not response.is_success:
                    raise InferenceError(f"AI server returned HTTP {response.status_code}. Check model context, output limits and supported settings.")
                try:
                    data = response.json()
                    if cfg["kind"] == "ollama":
                        text = data["message"]["content"]
                        usage = {"prompt_tokens": data.get("prompt_eval_count"), "completion_tokens": data.get("eval_count")}
                        finish = data.get("done_reason")
                    elif native_lm:
                        text = "".join(p.get("content", "") for p in data.get("output", []) if p.get("type") == "message")
                        stats = data.get("stats", {})
                        usage = {"prompt_tokens": stats.get("input_tokens"), "completion_tokens": stats.get("total_output_tokens")}
                        finish = None
                    else:
                        choice = data["choices"][0]
                        text = choice["message"].get("content") or ""
                        usage = data.get("usage", {})
                        finish = choice.get("finish_reason")
                except (ValueError, KeyError, TypeError, IndexError):
                    raise InferenceError("AI server returned an unexpected response.") from None
                if finish == "length":
                    raise InferenceError("The answer reached the output limit. Increase output/context limits or choose another model.")
                if not text.strip():
                    raise InferenceError("The model returned no answer text. Check output limits and thinking settings.")
                return Result(text, usage, mode, time.monotonic() - began)
