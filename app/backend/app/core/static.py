"""Static frontend and SPA fallback middleware."""
from fastapi.responses import HTMLResponse
from starlette.concurrency import run_in_threadpool

from app.core.base_path import BASE_PATH, public_path
from app.core.foundation import *

_static_app = StaticFiles(directory=str(STATIC_DIR)) if STATIC_DIR.exists() else None

async def _index_response(index):
    html = await run_in_threadpool(index.read_text, encoding="utf-8")
    html = html.replace(
        '<meta name="knitting-base-path" content="" />',
        f'<meta name="knitting-base-path" content="{BASE_PATH}" />',
    )
    # Resolve the built entry assets from the application root, including on SPA fallback URLs.
    html = re.sub(r'((?:src|href)=")\./', lambda match: match[1] + public_path("/"), html)
    response = HTMLResponse(html, headers={"Cache-Control": "no-cache"})
    return _apply_security_headers(response, is_html=True)


async def spa_static_middleware(request: Request, call_next):
    path = request.url.path

    # Always pass API and data requests to FastAPI's router
    if path.startswith("/api/") or path.startswith("/data/"):
        return await call_next(request)

    # Try to serve as a static file
    if _static_app is not None:
        static_path = path.lstrip("/") or "index.html"
        candidate = (STATIC_DIR / static_path).resolve()
        if not candidate.is_relative_to(STATIC_DIR.resolve()):
            return await call_next(request)
        if candidate.is_file():
            if static_path == "index.html":
                return await _index_response(candidate)
            resp = FileResponse(str(candidate))
            ct = resp.media_type or ""
            return _apply_security_headers(resp, is_html="text/html" in ct)

    # Preserve the SPA fallback for requests outside the API and data routes.
    index = STATIC_DIR / "index.html"
    if index.exists():
        return await _index_response(index)

    return await call_next(request)

__all__ = [name for name in globals() if not name.startswith("__")]
