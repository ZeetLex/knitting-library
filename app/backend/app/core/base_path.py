"""Browser-facing paths for a prefix-stripping reverse proxy."""
import os
import re


def normalize_base_path(value: str) -> str:
    path = value.strip()
    if path in ("", "/"):
        return ""
    if path.endswith("/"):
        path = path[:-1]
    if not re.fullmatch(r"(?:/[A-Za-z0-9._~-]+)+", path) or any(
        segment in (".", "..") for segment in path.split("/")
    ):
        raise ValueError("KNITTING_BASE_PATH must be a path such as /knitting or /apps/knitting")
    return path


BASE_PATH = normalize_base_path(os.getenv("KNITTING_BASE_PATH", ""))


def public_path(path: str) -> str:
    return BASE_PATH + path
