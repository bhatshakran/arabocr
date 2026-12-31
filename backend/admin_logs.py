from __future__ import annotations

import asyncio
import json
import logging
from logging.handlers import RotatingFileHandler
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

_LOGGING_INITIALIZED = False


def setup_file_logging(log_dir: Path) -> Path:
    """Attach rotating app & error file handlers to root + uvicorn loggers."""
    global _LOGGING_INITIALIZED
    target_dir = Path(log_dir)
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
        probe = target_dir / ".write-test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
    except OSError:
        target_dir = Path("/tmp/mutalaah-logs")
        target_dir.mkdir(parents=True, exist_ok=True)

    if _LOGGING_INITIALIZED:
        return target_dir
    _LOGGING_INITIALIZED = True

    fmt = logging.Formatter(
        "%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    app_handler = RotatingFileHandler(
        target_dir / "mutalaah.log",
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    app_handler.setLevel(logging.INFO)
    app_handler.setFormatter(fmt)

    err_handler = RotatingFileHandler(
        target_dir / "mutalaah-error.log",
        maxBytes=3 * 1024 * 1024,
        backupCount=3,
        encoding="utf-8",
    )
    err_handler.setLevel(logging.WARNING)
    err_handler.setFormatter(fmt)

    for logger_name in ("", "uvicorn", "uvicorn.error", "uvicorn.access", "mutalaah"):
        lg = logging.getLogger(logger_name)
        if lg.level == logging.NOTSET or lg.level > logging.INFO:
            lg.setLevel(logging.INFO)
        if not any(getattr(h, "baseFilename", None) == app_handler.baseFilename for h in lg.handlers):
            lg.addHandler(app_handler)
        if not any(getattr(h, "baseFilename", None) == err_handler.baseFilename for h in lg.handlers):
            lg.addHandler(err_handler)

    logging.getLogger("mutalaah").info("Mutalaah file logging initialized at %s", target_dir)
    return target_dir


def _tail_lines(path: Path, max_lines: int) -> list[str]:
    if not path.is_file():
        return []
    max_lines = max(1, min(max_lines, 5000))
    chunk_size = 8192
    data = b""
    try:
        with path.open("rb") as fh:
            fh.seek(0, 2)
            pos = fh.tell()
            while pos > 0 and data.count(b"\n") <= max_lines:
                read_len = min(chunk_size, pos)
                pos -= read_len
                fh.seek(pos)
                data = fh.read(read_len) + data
    except PermissionError:
        return [f"[WARNING] Permission denied reading {path.name} (fix with: chmod 644 {path})"]
    lines = data.decode("utf-8", errors="replace").splitlines()
    return lines[-max_lines:]


def _matches_filter(line: str, q: str = "", level: str = "") -> bool:
    if level:
        lv = level.upper()
        up = line.upper()
        if lv == "ERROR" and not any(t in up for t in ("[ERROR]", "[CRITICAL]", "TRACEBACK", "EXCEPTION", " 500 ", " 502 ", " 503 ")):
            return False
        if lv == "WARNING" and not any(t in up for t in ("[WARNING]", "[ERROR]", "[CRITICAL]", " 401 ", " 403 ", " 404 ", " 429 ")):
            return False
        if lv == "INFO" and "[INFO]" not in up and " 200 " not in up:
            return False
    if q and q.lower() not in line.lower():
        return False
    return True


def create_admin_logs_router(*, log_dir: Path, auth: Any) -> APIRouter:
    router = APIRouter(prefix="/api/admin/logs", tags=["admin-logs"])
    sources_map = {
        "app": ("Mutalaah App", log_dir / "mutalaah.log", True),
        "errors": ("Errors & Warnings", log_dir / "mutalaah-error.log", True),
        "caddy": ("Caddy Access", log_dir / "caddy-access.log", False),
    }

    async def _require_admin(request: Request) -> None:
        user = getattr(request.state, "user", None)
        if user is None:
            user = await asyncio.to_thread(auth.resolve_request_user, request)
        if getattr(auth, "require_auth", False) and not getattr(user, "is_admin", False):
            raise HTTPException(status_code=403, detail="Admin privileges required.")

    def _resolve_source(source: str) -> tuple[str, Path, bool]:
        if source not in sources_map:
            raise HTTPException(status_code=400, detail=f"Unknown log source '{source}'.")
        return sources_map[source]

    @router.get("/sources")
    async def list_sources(request: Request) -> JSONResponse:
        await _require_admin(request)
        items = []
        for key, (label, path, clearable) in sources_map.items():
            exists = path.is_file()
            stat = path.stat() if exists else None
            items.append(
                {
                    "id": key,
                    "label": label,
                    "exists": exists,
                    "sizeBytes": stat.st_size if stat else 0,
                    "updatedAt": (
                        datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
                        if stat
                        else ""
                    ),
                    "clearable": clearable,
                }
            )
        return JSONResponse({"ok": True, "sources": items}, headers={"Cache-Control": "no-store"})

    @router.get("/tail")
    async def tail_log(
        request: Request,
        source: str = Query("app"),
        lines: int = Query(250, ge=10, le=2000),
        q: str = Query(""),
        level: str = Query(""),
    ) -> JSONResponse:
        await _require_admin(request)
        label, path, _ = _resolve_source(source)
        raw_lines = await asyncio.to_thread(_tail_lines, path, lines)
        filtered = [ln for ln in raw_lines if _matches_filter(ln, q=q, level=level)]
        return JSONResponse(
            {
                "ok": True,
                "source": source,
                "label": label,
                "exists": path.is_file(),
                "lines": filtered,
            },
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/stream")
    async def stream_log(
        request: Request,
        source: str = Query("app"),
        lines: int = Query(150, ge=0, le=1000),
    ) -> StreamingResponse:
        await _require_admin(request)
        _, path, _ = _resolve_source(source)

        async def event_gen():
            initial = await asyncio.to_thread(_tail_lines, path, lines) if lines > 0 else []
            for ln in initial:
                yield f"data: {json.dumps({'line': ln}, ensure_ascii=False)}\n\n"
            pos = path.stat().st_size if path.is_file() else 0
            ticks = 0
            while True:
                if await request.is_disconnected():
                    break
                if path.is_file():
                    size = path.stat().st_size
                    if size < pos:
                        pos = 0
                    if size > pos:
                        try:
                            with path.open("rb") as fh:
                                fh.seek(pos)
                                chunk = fh.read(size - pos)
                                pos = fh.tell()
                            for ln in chunk.decode("utf-8", errors="replace").splitlines():
                                yield f"data: {json.dumps({'line': ln}, ensure_ascii=False)}\n\n"
                        except PermissionError:
                            pass
                ticks += 1
                if ticks % 30 == 0:
                    yield ": keepalive\n\n"
                await asyncio.sleep(0.5)

        return StreamingResponse(
            event_gen(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @router.get("/download")
    async def download_log(request: Request, source: str = Query("app")) -> FileResponse:
        await _require_admin(request)
        _, path, _ = _resolve_source(source)
        if not path.is_file():
            raise HTTPException(status_code=404, detail="Log file not created yet.")
        return FileResponse(path, media_type="text/plain; charset=utf-8", filename=path.name)

    @router.post("/clear")
    async def clear_log(request: Request, source: str = Query("app")) -> JSONResponse:
        await _require_admin(request)
        _, path, clearable = _resolve_source(source)
        if not clearable:
            raise HTTPException(status_code=400, detail="This log file is managed externally.")
        if path.is_file():
            path.write_text("", encoding="utf-8")
        logging.getLogger("mutalaah").info("Admin cleared log source '%s'", source)
        return JSONResponse({"ok": True, "source": source}, headers={"Cache-Control": "no-store"})

    return router
