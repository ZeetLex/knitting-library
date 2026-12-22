"""HTTP security, CSRF, proxy, upload, and outbound URL validation helpers."""
import logging
from urllib.parse import parse_qsl

from app.core.foundation import _apply_security_headers, security_headers, _parse_trusted_proxies, _ip_in_networks, _is_trusted_proxy, _get_forwarded_proto, _is_secure_request, _get_client_ip, _redact_sensitive, _blocked_outbound_ip, _validate_public_url, _validate_file_magic, csrf_cookie_guard


def redact_access_log_url(record: logging.LogRecord) -> bool:
    """Remove credential-bearing query strings from Uvicorn access records."""
    # Uvicorn logs (client, method, request target, HTTP version, status).
    if isinstance(record.args, tuple) and len(record.args) == 5 and isinstance(record.args[2], str):
        client, method, target, version, status = record.args
        path, separator, query = target.partition("?")
        if separator and (
            path == "/api/auth/oidc/callback"
            or any(key.lower() in {"token", "challenge_token"} for key, _ in parse_qsl(query))
        ):
            record.args = client, method, path + "?[REDACTED]", version, status
    return True

__all__ = [name for name in globals() if not name.startswith("__")]
