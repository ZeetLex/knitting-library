"""Guide adapter for the shared endpoint layer, with validated checkpoints and context partitioning.

Reader and size parsing adapted from wight-trash/knitting-library (MIT); see NOTICE.
"""
from __future__ import annotations

import base64
import json
import re
import time
from dataclasses import dataclass, field



class AIError(RuntimeError):
    """The model could not give a usable answer. The message is safe to show in logs, never contains the key."""


@dataclass
class AIConfig:
    api_key: str
    model: str = ""
    base_url: str = ""
    max_tokens: int = 64000
    reasoning_effort: str | None = "low"   # "low", "medium", "high" or None for the provider default
    timeout: float = 600.0
    retries: int = 3
    app_title: str = "Knitting Library"


@dataclass
class Answer:
    data: dict
    mode: str                         # "strict" or "json_object"
    usage: dict = field(default_factory=dict)
    seconds: float = 0.0
    finish_reason: str | None = None

    @property
    def cost(self) -> float:
        return float(self.usage.get("cost") or 0.0)


def image_part(jpeg: bytes) -> dict:
    return {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()}}


def text_part(text: str) -> dict:
    return {"type": "text", "text": text}


def _shape(parsed: dict, schema: dict) -> tuple[dict, list[str]]:
    """Unwrap common wrappers and list required top-level keys that are missing. Models in plain JSON mode sometimes
    nest the data under "properties" or one outer key, or echo the schema itself."""
    required = list(schema.get("required") or [])
    if required and not any(k in parsed for k in required):
        inner = parsed.get("properties")
        if isinstance(inner, dict) and any(k in inner for k in required) and not all(isinstance(v, dict) and "type" in v for v in inner.values()):
            parsed = inner
        elif len(parsed) == 1 and isinstance(next(iter(parsed.values())), dict):
            parsed = next(iter(parsed.values()))
    for junk in ("$schema", "$id", "$defs", "additionalProperties"):
        parsed.pop(junk, None)
    missing = [k for k in required if k not in parsed]
    echoed = isinstance(parsed.get("properties"), dict) and isinstance(parsed.get("required"), list)
    if echoed:
        missing = missing or ["(the answer repeated the schema instead of giving data)"]
    return parsed, missing


_JSON_TYPES = {
    "object": lambda v: isinstance(v, dict),
    "array": lambda v: isinstance(v, list),
    "string": lambda v: isinstance(v, str),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
    "boolean": lambda v: isinstance(v, bool),
    "null": lambda v: v is None,
}


def schema_problems(value, schema: dict, root: dict | None = None, path: str = "$", limit: int = 8) -> list[str]:
    """Where `value` does not match `schema`, for the subset of JSON Schema the answer schemas use (type, properties,
    required, items, enum, anyOf, $ref to #/$defs). Extra properties are allowed: they are harmless, and the code
    reads only what it knows. Strict providers enforce the schema themselves; this catches the ones that do not, and
    the plain JSON fallback, before a wrong shape reaches the builder and crashes it."""
    root = root if root is not None else schema
    out: list[str] = []

    def walk(v, sch, where):
        if len(out) >= limit or not isinstance(sch, dict):
            return
        ref = sch.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/"):
            target = root
            for part in ref[2:].split("/"):
                target = target.get(part, {}) if isinstance(target, dict) else {}
            walk(v, target, where)
            return
        if "anyOf" in sch:
            if not any(not schema_problems(v, alt, root, where, 1) for alt in sch["anyOf"]):
                out.append(f"{where}: matches none of the allowed forms")
            return
        types = sch.get("type")
        if types is not None:
            allowed = types if isinstance(types, list) else [types]
            if not any(_JSON_TYPES.get(t, lambda _v: True)(v) for t in allowed):
                out.append(f"{where}: should be {' or '.join(allowed)}, got {type(v).__name__}")
                return
        if "enum" in sch and v not in sch["enum"]:
            out.append(f"{where}: {str(v)[:40]!r} is not one of the allowed values")
            return
        if isinstance(v, dict):
            for key in sch.get("required") or []:
                if key not in v:
                    out.append(f"{where}.{key}: missing")
            for key, sub in (sch.get("properties") or {}).items():
                if key in v:
                    walk(v[key], sub, f"{where}.{key}")
        elif isinstance(v, list) and isinstance(sch.get("items"), dict):
            for i, item in enumerate(v):
                walk(item, sch["items"], f"{where}[{i}]")

    walk(value, schema, path)
    return out[:limit]


def _strip_fences(s: str) -> str:
    s = s.strip()
    s = re.sub(r"^```(?:json)?\s*", "", s)
    return re.sub(r"\s*```$", "", s)


class Client:
    """Guide-facing adapter with persistent, validated request checkpoints."""
    def __init__(self, config, vision_config=None, check=lambda: None, subscription=None, checkpoint=None):
        from types import SimpleNamespace
        from app.ai.endpoints import Endpoint
        self.cfg = SimpleNamespace(**config)
        self.endpoint = Endpoint(config, check, subscription)
        self.vision = Endpoint(vision_config or config, check, subscription)
        self.checkpoint = checkpoint

    def close(self):
        pass

    def _prompt(self, system):
        return system + "\nWrite warning messages in interface language " + getattr(self.cfg, "language", "en") + ". Preserve the source language and wording of quoted pattern instructions."

    def _request(self, system, content, schema=None, name="answer", endpoint=None):
        import hashlib
        from app.ai.endpoints import InferenceError, parse_json
        system = self._prompt(system)
        key = hashlib.sha256(json.dumps([system, content, schema, name], sort_keys=True).encode()).hexdigest()
        cached = self.checkpoint(key, None) if self.checkpoint else None
        if cached:
            return Answer(**cached)
        try:
            result = (endpoint or self.endpoint).ask(system, content, schema, name)
            data = parse_json(result.text, schema) if schema else {"text": result.text}
        except InferenceError as exc:
            raise AIError(str(exc)) from None
        ans = Answer(data, result.mode, result.usage, result.seconds)
        if self.checkpoint:
            self.checkpoint(key, {"data": ans.data, "mode": ans.mode, "usage": ans.usage, "seconds": ans.seconds})
        return ans

    def json(self, system, content, schema, name, **kwargs):
        from app.ai.endpoints import InferenceError
        try:
            self.endpoint.budget(self._prompt(system), content, schema)
        except InferenceError:
            # Partition only text, keeping task context and all source content.
            if any(p.get("type") == "image_url" for p in content):
                raise AIError("Too many images for this context. Use a larger context model.")
            text = "\n".join(p.get("text", "") for p in content)
            marker = "Section text:\n" if "Section text:\n" in text else "Pattern text, page by page:\n"
            header, sep, source = text.partition(marker)
            if not sep:
                header, source = "", text
            pieces = source.splitlines(keepends=True)
            if len(pieces) < 2:
                raise AIError("A source paragraph exceeds the model context. Increase its context budget.")
            middle = len(pieces) // 2
            answers = [self.json(system, [text_part(header + sep + "".join(part))], schema, name)
                       for part in (pieces[:middle], pieces[middle:])]
            def merge(a, b):
                if isinstance(a, dict) and isinstance(b, dict):
                    return {k: merge(a.get(k), b.get(k)) for k in dict.fromkeys([*a, *b])}
                if isinstance(a, list) and isinstance(b, list):
                    out = list(a)
                    for item in b:
                        if item not in out:
                            out.append(item)
                    return out
                return a if a is not None and a != "" else b
            return Answer(merge(answers[0].data, answers[1].data), "partitioned", {
                k: sum((a.usage.get(k) or 0) for a in answers) for k in ("prompt_tokens", "completion_tokens")},
                sum(a.seconds for a in answers))
        return self._request(system, content, schema, name)

    def text(self, system, content, **kwargs):
        return self._request(system, content, endpoint=self.vision)
