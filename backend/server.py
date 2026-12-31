from __future__ import annotations

import argparse
import asyncio
import atexit
import base64
import hashlib
import http.client
import urllib.parse
import io
import json
import os
import re
import shutil
import ssl
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

import cv2
import fitz  # PyMuPDF
import numpy as np
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request as FastAPIRequest, UploadFile
from admin_logs import create_admin_logs_router, setup_file_logging
from cloud_persistence import (
    LibraryStore,
    PdfBlobStorage,
    SupabaseAuthVerifier,
    create_library_router,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from page_ocr import (
    PageOcrError,
    PageOcrMonthlyLimitExceeded,
    PageOcrProviderUnavailable,
    PageOcrService,
)
from pydantic import BaseModel, Field

# Accept legacy environment variable names from existing installations.
for _key, _value in list(os.environ.items()):
    if _key.startswith("MUTAALA_"):
        os.environ.setdefault("MUTALAAH_" + _key[len("MUTAALA_"):], _value)

APP_DIR = Path(__file__).resolve().parent
EXECUTABLE_DIR = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else APP_DIR
CONFIG_DIR = Path(os.environ.get("MUTALAAH_CONFIG_DIR") or EXECUTABLE_DIR).expanduser().resolve()
DATA_DIR = Path(os.environ.get("MUTALAAH_DATA_DIR") or (CONFIG_DIR / "captionreader_data")).expanduser().resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)

# Load configuration without overriding variables supplied by the desktop shell or hosting platform.
for candidate in (
    Path(os.environ.get("MUTALAAH_ENV_FILE") or ""),
    CONFIG_DIR / ".env",
    CONFIG_DIR / "captionreader.env",
    APP_DIR / ".env",
    APP_DIR / "captionreader.env",
):
    if str(candidate) and candidate.is_file():
        load_dotenv(candidate, override=False)

# Apply aliases again after .env is loaded (legacy configuration files remain supported).
for _key, _value in list(os.environ.items()):
    if _key.startswith("MUTAALA_"):
        os.environ.setdefault("MUTALAAH_" + _key[len("MUTAALA_"):], _value)

# Windows windowed PyInstaller builds may have no standard streams. Uvicorn expects them.
if sys.stdout is None:
    sys.stdout = open(DATA_DIR / "backend.log", "a", encoding="utf-8", buffering=1)
if sys.stderr is None:
    sys.stderr = open(DATA_DIR / "backend.log", "a", encoding="utf-8", buffering=1)

try:
    import litellm  # type: ignore

    litellm.drop_params = True
    litellm.suppress_debug_info = True
    _HAS_LITELLM = True
except ImportError:
    litellm = None  # type: ignore
    _HAS_LITELLM = False

GEMINI_API_KEY = (
    os.environ.get("GEMINI_API_KEY")
    or os.environ.get("GOOGLE_API_KEY")
    or os.environ.get("CAPTIONREADER_GEMINI_API_KEY")
    or ""
).strip()
OPENAI_API_KEY = (
    os.environ.get("OPENAI_API_KEY")
    or os.environ.get("CAPTIONREADER_OPENAI_API_KEY")
    or ""
).strip()
ANTHROPIC_API_KEY = (os.environ.get("ANTHROPIC_API_KEY") or "").strip()
OPENROUTER_API_KEY = (os.environ.get("OPENROUTER_API_KEY") or "").strip()
GROQ_API_KEY = (os.environ.get("GROQ_API_KEY") or "").strip()
DEEPSEEK_API_KEY = (os.environ.get("DEEPSEEK_API_KEY") or "").strip()
LLM_API_KEY = (os.environ.get("LLM_API_KEY") or "").strip()
OLLAMA_API_BASE = (os.environ.get("OLLAMA_API_BASE") or "").strip()
DEFAULT_OLLAMA_API_BASE = (OLLAMA_API_BASE or "http://127.0.0.1:11434").rstrip("/")
OLLAMA_NUM_CTX = max(4096, int(os.environ.get("OLLAMA_NUM_CTX") or "16384"))

OPENAI_CHAT_URL = (
    os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    + "/chat/completions"
)
GEMINI_OPENAI_COMPAT_URL = (
    os.environ.get(
        "GEMINI_BASE_URL",
        "https://generativelanguage.googleapis.com/v1beta/openai",
    ).rstrip("/")
    + "/chat/completions"
)
DEEPSEEK_CHAT_URL = (
    os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
    + "/chat/completions"
)
OPENROUTER_CHAT_URL = (
    os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").rstrip("/")
    + "/chat/completions"
)

ALLOWED_LLM_MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{2,128}$")
ALLOWED_OPENAI_MODEL_RE = ALLOWED_LLM_MODEL_RE


_DEPRECATED_MODEL_REMAP = {
    "gemini/gemini-2.5-flash": "gemini/gemini-3.5-flash-lite",
    "gemini/gemini-2.5-pro": "gemini/gemini-3.8-flash",
    "gemini/gemini-3-pro-preview": "gemini/gemini-3.8-flash",
    "deepseek/deepseek-chat": "deepseek/deepseek-flash",
    "deepseek/deepseek-reasoner": "deepseek/deepseek-flash",
    "deepseek/deepseek-v4-flash": "deepseek/deepseek-flash",
}


def _normalize_llm_model(model: str | None, fallback: str | None = None) -> str:
    raw = str(model or "").strip()
    if not raw or not ALLOWED_LLM_MODEL_RE.match(raw):
        raw = str(fallback or "gemini/gemini-3.5-flash-lite").strip()
    if "/" in raw:
        prov, rest = raw.split("/", 1)
        prov_l = prov.strip().lower()
        if prov_l in {"google", "google_ai_studio", "aistudio"}:
            prov_l = "gemini"
        elif prov_l == "qwen":
            prov_l = "openrouter"
            rest = f"qwen/{rest.strip()}"
        elif prov_l == "deepseek" and (":free" in rest.lower() or "v4.1" in rest.lower() or (OPENROUTER_API_KEY and not DEEPSEEK_API_KEY)):
            prov_l = "openrouter"
            rest = f"deepseek/{rest.strip()}"
        norm = f"{prov_l}/{rest.strip()}"
    else:
        low = raw.lower()
        if low.startswith("gemini"):
            norm = f"gemini/{raw}"
        elif low.startswith(("gpt-", "o1", "o3", "o4", "chatgpt-")):
            norm = f"openai/{raw}"
        elif low.startswith("claude"):
            norm = f"anthropic/{raw}"
        elif low.startswith("deepseek"):
            norm = f"deepseek/{raw}"
        elif low.startswith(("command-r7b-arabic", "aya-expanse", "translategemma", "gemma4", "fanar", "hf.co/")):
            norm = f"ollama_chat/{raw}"
        else:
            norm = raw
    return _DEPRECATED_MODEL_REMAP.get(norm.lower(), norm)


def _llm_provider_of(model: str) -> str:
    norm = _normalize_llm_model(model)
    if "/" in norm:
        return norm.split("/", 1)[0].strip().lower()
    return "openai"


_OLLAMA_PROBE_CACHE: dict[str, Any] = {"ts": 0.0, "ok": False, "models": []}
_OLLAMA_PROBE_LOCK = threading.Lock()


def _probe_ollama(force: bool = False) -> tuple[bool, list[str]]:
    now = time.monotonic()
    with _OLLAMA_PROBE_LOCK:
        if not force and (now - float(_OLLAMA_PROBE_CACHE["ts"])) < 15.0:
            return bool(_OLLAMA_PROBE_CACHE["ok"]), list(_OLLAMA_PROBE_CACHE["models"])
    ok = False
    models: list[str] = []
    try:
        req = Request(f"{DEFAULT_OLLAMA_API_BASE}/api/tags", headers={"Accept": "application/json"}, method="GET")
        with urlopen(req, timeout=0.35) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace") or "{}")
            models = [str(m.get("name") or "") for m in (data.get("models") or []) if isinstance(m, dict) and m.get("name")]
            ok = True
    except Exception:
        ok = False
    with _OLLAMA_PROBE_LOCK:
        _OLLAMA_PROBE_CACHE["ts"] = now
        _OLLAMA_PROBE_CACHE["ok"] = ok
        _OLLAMA_PROBE_CACHE["models"] = models
    return ok, models


def _configured_llm_providers() -> list[str]:
    provs: list[str] = []
    if GEMINI_API_KEY:
        provs.append("gemini")
    if OPENAI_API_KEY:
        provs.append("openai")
    if ANTHROPIC_API_KEY:
        provs.append("anthropic")
    if OPENROUTER_API_KEY:
        provs.append("openrouter")
    if GROQ_API_KEY:
        provs.append("groq")
    if DEEPSEEK_API_KEY:
        provs.append("deepseek")
    ollama_ok = bool(OLLAMA_API_BASE) or _probe_ollama()[0]
    if ollama_ok:
        provs.extend(["ollama", "ollama_chat"])
    return provs


_EXPLICIT_LLM_MODEL_RAW = (
    os.environ.get("LLM_MODEL")
    or os.environ.get("MUTALAAH_LLM_MODEL")
    or os.environ.get("GEMINI_MODEL")
    or os.environ.get("CAPTIONREADER_GEMINI_MODEL")
    or ""
).strip()
if _EXPLICIT_LLM_MODEL_RAW:
    DEFAULT_LLM_MODEL = _normalize_llm_model(_EXPLICIT_LLM_MODEL_RAW)
    SERVER_MODEL_EXPLICIT = True
elif OPENROUTER_API_KEY:
    DEFAULT_LLM_MODEL = "openrouter/deepseek/deepseek-v4.1-flash"
    SERVER_MODEL_EXPLICIT = False
elif GEMINI_API_KEY:
    DEFAULT_LLM_MODEL = "gemini/gemini-3.5-flash-lite"
    SERVER_MODEL_EXPLICIT = False
elif OPENAI_API_KEY:
    DEFAULT_LLM_MODEL = _normalize_llm_model(
        os.environ.get("OPENAI_MODEL")
        or os.environ.get("CAPTIONREADER_OPENAI_MODEL")
        or "openai/gpt-4.1-mini"
    )
    SERVER_MODEL_EXPLICIT = False
elif ANTHROPIC_API_KEY:
    DEFAULT_LLM_MODEL = "anthropic/claude-sonnet-4-5"
    SERVER_MODEL_EXPLICIT = False
elif DEEPSEEK_API_KEY:
    DEFAULT_LLM_MODEL = "deepseek/deepseek-flash"
    SERVER_MODEL_EXPLICIT = False
elif GROQ_API_KEY:
    DEFAULT_LLM_MODEL = "groq/llama-3.3-70b-versatile"
    SERVER_MODEL_EXPLICIT = False
elif OLLAMA_API_BASE:
    DEFAULT_LLM_MODEL = "ollama_chat/command-r7b-arabic"
    SERVER_MODEL_EXPLICIT = False
else:
    DEFAULT_LLM_MODEL = "gemini/gemini-3.5-flash-lite"
    SERVER_MODEL_EXPLICIT = False

# Backward-compatible aliases
DEFAULT_OPENAI_MODEL = DEFAULT_LLM_MODEL
DEFAULT_GEMINI_MODEL = DEFAULT_LLM_MODEL
SESSION_ROOT = Path(tempfile.mkdtemp(prefix="mutalaah-pdf-"))
MAX_RENDER_SCALE = 4.0
MIN_RENDER_SCALE = 0.25
UPLOAD_CHUNK_SIZE = 1024 * 1024

ARABIC_WORD_OCR_PROMPT = (
    "The image contains exactly one printed Arabic vocabulary word. "
    "Some Arabic letters are correctly disconnected because letters such as ا د ذ ر ز و do not join to the following letter. "
    "Treat every Arabic glyph on the same baseline as ONE word even when visible gaps appear between letters. "
    "Ignore pictures, English labels, borders, and worksheet lines. "
    "Transcribe the Arabic word exactly as printed and preserve only the visible harakat or tanween. "
    "Return only the Arabic word, with no explanation, transliteration, quotation marks, or Markdown."
)

ARABIC_CHAR_PATTERN = re.compile(
    r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]"
)
ARABIC_RUN_PATTERN = re.compile(
    r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\s]+"
)


@dataclass(slots=True)
class PdfSession:
    session_id: str
    pdf_path: Path
    cache_dir: Path
    filename: str
    page_sizes: list[dict[str, float]]
    title: str
    pdf_hash: str


class PageWordMapRequest(BaseModel):
    provider: str = "auto"
    language_hints: list[str] = Field(default_factory=lambda: ["ar", "en"])
    render_scale: float | None = Field(default=None, ge=1.5, le=4.0)
    force: bool = False
    merge_arabic_fragments: bool = True
    reuse_existing: bool = False


class BoundingBoxRatio(BaseModel):
    x0: float = Field(ge=0.0, le=1.0)
    y0: float = Field(ge=0.0, le=1.0)
    x1: float = Field(ge=0.0, le=1.0)
    y1: float = Field(ge=0.0, le=1.0)


class WordRereadRequest(BaseModel):
    bbox_ratio: BoundingBoxRatio
    provider: str = "smart"
    gemini_api_key: str | None = None
    gemini_model: str = DEFAULT_GEMINI_MODEL
    padding_ratio: float = Field(default=0.25, ge=0.0, le=1.0)


class OcrWordRequest(BaseModel):
    x_ratio: float = Field(ge=0.0, le=1.0)
    y_ratio: float = Field(ge=0.0, le=1.0)
    provider: str = "smart"
    gemini_api_key: str | None = None
    gemini_model: str = DEFAULT_GEMINI_MODEL


class GeminiGenerateRequest(BaseModel):
    model: str = DEFAULT_OPENAI_MODEL
    api_key: str | None = None
    contents: list[dict[str, Any]] = Field(default_factory=list)
    messages: list[dict[str, Any]] | None = None
    generation_config: dict[str, Any] = Field(default_factory=dict)
    meta: dict[str, Any] | None = None


class ClientTelemetryBatchRequest(BaseModel):
    events: list[dict[str, Any]] = Field(default_factory=list)


class UpdateCachedPageRequest(BaseModel):
    pdf_hash: str
    page_number: int = Field(ge=1)
    words: list[dict[str, Any]] = Field(default_factory=list)
    provider: str | None = None
    provider_version: str | None = None
    render_scale: float | None = None
    page_text: str | None = None


class BulkReplaceWordRequest(BaseModel):
    find_text: str
    replace_text: str
    exact_match: bool = True


_sessions: dict[str, PdfSession] = {}
_sessions_lock = threading.Lock()
_ocr_cache: dict[str, dict[str, Any]] = {}
_ocr_cache_lock = threading.Lock()


def cleanup_sessions() -> None:
    shutil.rmtree(SESSION_ROOT, ignore_errors=True)


atexit.register(cleanup_sessions)

app = FastAPI(title="Mutalaah PDF and Arabic OCR service", docs_url=None, redoc_url=None)

cors_origins = [
    value.strip()
    for value in os.environ.get(
        "MUTALAAH_CORS_ORIGINS",
        "http://localhost,http://127.0.0.1,https://localhost,capacitor://localhost,tauri://localhost,http://tauri.localhost,https://tauri.localhost",
    ).split(",")
    if value.strip()
]


page_ocr_service = PageOcrService(DATA_DIR / "ocr_cache.sqlite3")
auth_verifier = SupabaseAuthVerifier()
pdf_blob_storage = PdfBlobStorage(DATA_DIR / "pdfs")
library_store = LibraryStore(DATA_DIR / "mutalaah_library.sqlite3", pdf_blob_storage)
LOG_DIR = setup_file_logging(DATA_DIR / "logs")
app.include_router(create_admin_logs_router(log_dir=LOG_DIR, auth=auth_verifier))
PERSIST_UPLOADED_PDFS = os.environ.get("MUTALAAH_PERSIST_PDFS", "1").strip().lower() not in {"0", "false", "no"}

_PUBLIC_API_PATHS = {"/api/health", "/api/config"}


@app.middleware("http")
async def supabase_auth_gate(request: FastAPIRequest, call_next):
    path = request.url.path or ""
    if request.method == "OPTIONS" or not path.startswith("/api/") or path in _PUBLIC_API_PATHS:
        return await call_next(request)
    try:
        user = await asyncio.to_thread(auth_verifier.resolve_request_user, request)
        if path.startswith("/api/admin/") and auth_verifier.require_auth and not user.is_admin:
            return JSONResponse({"detail": "Admin privileges required."}, status_code=403)
        request.state.user = user
    except HTTPException as exc:
        return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
    return await call_next(request)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

class SafeStaticFiles(StaticFiles):
    """Serve the frontend without making environment files or private keys public."""

    async def get_response(self, path: str, scope: dict[str, Any]) -> Response:
        requested = Path(path)
        blocked_suffixes = {".pem", ".key", ".p12", ".pfx", ".crt", ".sqlite", ".sqlite3", ".sqlite3-wal", ".sqlite3-shm", ".db", ".log"}
        if any(part.startswith(".") or part.lower() in {"captionreader_data", "migration-backups"} for part in requested.parts):
            return Response(status_code=404)
        if requested.name.lower() in {"captionreader.env"} or requested.suffix.lower() in blocked_suffixes:
            return Response(status_code=404)
        return await super().get_response(path, scope)


def _get_session(session_id: str) -> PdfSession:
    with _sessions_lock:
        session = _sessions.get(session_id)
    if session is None or not session.pdf_path.exists():
        raise HTTPException(status_code=404, detail="PDF session was not found or has expired.")
    return session


def _inspect_pdf(pdf_path: Path) -> tuple[list[dict[str, float]], str]:
    try:
        with fitz.open(pdf_path) as document:
            if document.page_count < 1:
                raise ValueError("The PDF has no pages.")
            sizes: list[dict[str, float]] = []
            for page_index in range(document.page_count):
                page = document.load_page(page_index)
                rect = page.rect
                sizes.append(
                    {
                        "width": round(float(rect.width), 3),
                        "height": round(float(rect.height), 3),
                        "rotation": float(page.rotation or 0),
                    }
                )
            title = str(document.metadata.get("title") or "").strip()
            return sizes, title
    except Exception as exc:
        raise ValueError(f"The selected file could not be opened as a PDF: {exc}") from exc


def _render_page(session: PdfSession, page_number: int, scale: float) -> tuple[bytes, str]:
    page_index = page_number - 1
    rounded_scale = round(scale, 3)
    cache_key = hashlib.sha1(f"{page_number}:{rounded_scale}".encode("ascii")).hexdigest()[:16]
    cache_file = session.cache_dir / f"page-{page_number}-{cache_key}.png"
    if cache_file.exists():
        return cache_file.read_bytes(), "image/png"

    with fitz.open(session.pdf_path) as document:
        if page_index < 0 or page_index >= document.page_count:
            raise HTTPException(status_code=404, detail="PDF page was not found.")
        page = document.load_page(page_index)
        matrix = fitz.Matrix(rounded_scale, rounded_scale)
        pixmap = page.get_pixmap(matrix=matrix, alpha=False, annots=True)
        image = pixmap.tobytes("png")

    try:
        cache_file.write_bytes(image)
    except OSError:
        pass
    return image, "image/png"


def _render_page_array(session: PdfSession, page_number: int, scale: float = MAX_RENDER_SCALE) -> np.ndarray:
    image_bytes, _ = _render_page(session, page_number, scale)
    encoded = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("The rendered PDF page could not be decoded for OCR.")
    return image


def _crop_page_bbox_ratio(
    image: np.ndarray,
    bbox: BoundingBoxRatio,
    padding_ratio: float,
) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    height, width = image.shape[:2]
    x0 = int(round(bbox.x0 * width))
    y0 = int(round(bbox.y0 * height))
    x1 = int(round(bbox.x1 * width))
    y1 = int(round(bbox.y1 * height))
    if x1 <= x0 or y1 <= y0:
        raise ValueError("The selected word polygon has an invalid bounding box.")

    pad_x = max(10, int((x1 - x0) * padding_ratio))
    pad_y = max(10, int((y1 - y0) * padding_ratio))
    x0 = max(0, x0 - pad_x)
    y0 = max(0, y0 - pad_y)
    x1 = min(width, x1 + pad_x)
    y1 = min(height, y1 + pad_y)
    crop = image[y0:y1, x0:x1].copy()
    if crop.size == 0:
        raise ValueError("The selected word crop is empty.")

    border = max(18, int(max(crop.shape[:2]) * 0.08))
    crop = cv2.copyMakeBorder(
        crop,
        border,
        border,
        border,
        border,
        cv2.BORDER_CONSTANT,
        value=(255, 255, 255),
    )
    return crop, (x0, y0, x1, y1)


def _extract_page_text(session: PdfSession, page_number: int) -> dict[str, Any]:
    page_index = page_number - 1
    with fitz.open(session.pdf_path) as document:
        if page_index < 0 or page_index >= document.page_count:
            raise HTTPException(status_code=404, detail="PDF page was not found.")
        page = document.load_page(page_index)
        rect = page.rect
        raw_words = page.get_text("words", sort=True)
        words: list[dict[str, Any]] = []
        for item in raw_words:
            if len(item) < 5:
                continue
            text = str(item[4] or "").strip()
            if not text:
                continue
            words.append(
                {
                    "x0": round(float(item[0]), 3),
                    "y0": round(float(item[1]), 3),
                    "x1": round(float(item[2]), 3),
                    "y1": round(float(item[3]), 3),
                    "text": text,
                    "block": int(item[5]) if len(item) > 5 else 0,
                    "line": int(item[6]) if len(item) > 6 else 0,
                    "index": int(item[7]) if len(item) > 7 else 0,
                }
            )
        # Merge embedded-PDF Arabic fragments split by TJ kerning after non-joining letters (e.g. زو + جته -> زوجته)
        if words and rect.width > 0 and rect.height > 0:
            pw_r, ph_r = float(rect.width), float(rect.height)
            norm_in = [
                {
                    "text": w["text"],
                    "confidence": 1.0,
                    "bboxRatio": {
                        "x0": max(0.0, min(1.0, w["x0"] / pw_r)),
                        "y0": max(0.0, min(1.0, w["y0"] / ph_r)),
                        "x1": max(0.0, min(1.0, w["x1"] / pw_r)),
                        "y1": max(0.0, min(1.0, w["y1"] / ph_r)),
                    },
                    "polygon": [],
                    "breakAfter": "SPACE",
                    "block": w["block"],
                    "line": w["line"],
                }
                for w in words
            ]
            merged_norm = page_ocr_service._merge_arabic_fragments(
                norm_in,
                image_width=int(round(pw_r * 3.0)),
                image_height=int(round(ph_r * 3.0)),
            )
            merged_norm = page_ocr_service._filter_watermark_words(merged_norm)
            words = [
                {
                    "x0": round(float(mw["bboxRatio"]["x0"]) * pw_r, 3),
                    "y0": round(float(mw["bboxRatio"]["y0"]) * ph_r, 3),
                    "x1": round(float(mw["bboxRatio"]["x1"]) * pw_r, 3),
                    "y1": round(float(mw["bboxRatio"]["y1"]) * ph_r, 3),
                    "text": mw["text"],
                    "block": int(mw.get("block", 0)),
                    "line": int(mw.get("line", 0)),
                    "index": idx,
                }
                for idx, mw in enumerate(merged_norm)
            ]
        page_text = page.get_text("text", sort=True).replace("\x00", " ").strip()
        return {
            "page": page_number,
            "width": float(rect.width),
            "height": float(rect.height),
            "text": page_text,
            "words": words,
        }


def _bbox_distance(x: float, y: float, box: tuple[int, int, int, int]) -> float:
    x0, y0, x1, y1 = box
    dx = 0.0 if x0 <= x <= x1 else min(abs(x - x0), abs(x - x1))
    dy = 0.0 if y0 <= y <= y1 else min(abs(y - y0), abs(y - y1))
    return float((dx * dx + dy * dy) ** 0.5)


def _isolate_tapped_word(
    image: np.ndarray,
    tap_x: float,
    tap_y: float,
) -> tuple[np.ndarray, tuple[int, int, int, int], dict[str, Any]]:
    """Isolate one printed word without relying on OCR word segmentation.

    Arabic letters such as د, ذ, ر, ز and و do not join to the following letter. A normal
    OCR detector may therefore return several boxes for one linguistic word. This routine
    uses page geometry and ink clustering first, deliberately joining same-baseline glyphs
    before the recognizer sees the crop.
    """

    page_h, page_w = image.shape[:2]
    window_w = int(min(900, max(420, page_w * 0.24)))
    window_h = int(min(520, max(220, page_h * 0.10)))
    origin_x = int(max(0, min(page_w - window_w, tap_x - window_w / 2)))
    origin_y = int(max(0, min(page_h - window_h, tap_y - window_h / 2)))
    roi = image[origin_y : origin_y + window_h, origin_x : origin_x + window_w].copy()
    local_x = float(tap_x - origin_x)
    local_y = float(tap_y - origin_y)

    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    enhanced = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)
    adaptive = cv2.adaptiveThreshold(
        enhanced,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY_INV,
        35,
        13,
    )
    _, otsu = cv2.threshold(enhanced, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    binary = cv2.bitwise_and(adaptive, otsu)

    # Remove worksheet/card rules. Otherwise the underline can connect every glyph in the row.
    horizontal_kernel = max(45, int(window_w * 0.22))
    vertical_kernel = max(55, int(window_h * 0.45))
    horizontal_lines = cv2.morphologyEx(
        binary,
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (horizontal_kernel, 2)),
    )
    vertical_lines = cv2.morphologyEx(
        binary,
        cv2.MORPH_OPEN,
        cv2.getStructuringElement(cv2.MORPH_RECT, (2, vertical_kernel)),
    )
    rule_mask = cv2.bitwise_or(horizontal_lines, vertical_lines)

    # Many language workbooks print one vocabulary word directly above a writing line.
    # Detect that line before removing it; it gives us a strong, OCR-independent word region.
    underline_candidates: list[tuple[float, tuple[int, int, int, int]]] = []
    row_ink = np.count_nonzero(horizontal_lines, axis=1)
    active_rows = np.flatnonzero(row_ink >= max(42, int(window_w * 0.12))).tolist()
    row_groups: list[list[int]] = []
    for row in active_rows:
        if not row_groups or row > row_groups[-1][-1] + 1:
            row_groups.append([row])
        else:
            row_groups[-1].append(row)
    for group in row_groups:
        ly0, ly1 = group[0], group[-1] + 1
        ys, xs = np.nonzero(horizontal_lines[ly0:ly1, :])
        if not len(xs):
            continue
        lx0, lx1 = int(xs.min()), int(xs.max()) + 1
        line_center_y = (ly0 + ly1) / 2
        delta_y = line_center_y - local_y
        if not (-30 <= delta_y <= 145):
            continue
        if lx1 - lx0 < window_w * 0.16:
            continue
        if not (lx0 - 45 <= local_x <= lx1 + 45):
            continue
        underline_candidates.append((abs(delta_y), (lx0, ly0, lx1, ly1)))
    underline_box = min(underline_candidates, key=lambda item: item[0])[1] if underline_candidates else None

    clean = cv2.bitwise_and(binary, cv2.bitwise_not(rule_mask))

    component_count, labels, stats, _ = cv2.connectedComponentsWithStats(clean, 8)
    filtered = np.zeros_like(clean)
    components: list[tuple[int, int, int, int, int]] = []
    for index in range(1, component_count):
        x, y, width, height, area = map(int, stats[index])
        if area < 3:
            continue
        if width > window_w * 0.7 or height > window_h * 0.8:
            continue
        filtered[labels == index] = 255
        components.append((x, y, x + width, y + height, area))

    substantial = [item for item in components if item[4] >= 18 and item[3] - item[1] >= 5]
    candidates = substantial or components
    if not candidates:
        raise ValueError("No printed ink could be isolated near that tap.")

    seed = min(candidates, key=lambda item: _bbox_distance(local_x, local_y, item[:4]))
    seed_center_y = (seed[1] + seed[3]) / 2
    seed_height = max(12, seed[3] - seed[1])
    nearby = [
        item
        for item in substantial
        if abs(((item[1] + item[3]) / 2) - seed_center_y) <= max(45, seed_height * 1.6)
    ]
    heights = [item[3] - item[1] for item in nearby if 8 <= item[3] - item[1] <= window_h * 0.5]
    glyph_height = float(np.median(heights)) if heights else float(seed_height)
    glyph_height = max(18.0, min(glyph_height, 90.0))

    # A wide horizontal dilation is intentional. It joins disconnected Arabic letter groups
    # such as د + و + د + ة into one word region before recognition.
    join_x = max(110, int(glyph_height * 4.2))
    # Connect harakat and isolated dots to the main letter bodies before horizontal grouping.
    # A small vertical kernel causes taps near a dot to select only that dot instead of the word.
    join_y = max(62, int(glyph_height * 2.25))
    grouped = cv2.dilate(
        filtered,
        cv2.getStructuringElement(cv2.MORPH_RECT, (join_x, join_y)),
        iterations=1,
    )

    band_half = max(105.0, glyph_height * 2.5)
    band = np.zeros_like(grouped)
    band_y0 = max(0, int(seed_center_y - band_half))
    band_y1 = min(window_h, int(seed_center_y + band_half))
    band[band_y0:band_y1, :] = grouped[band_y0:band_y1, :]

    contours, _ = cv2.findContours(band, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    grouped_boxes: list[tuple[float, tuple[int, int, int, int]]] = []
    for contour in contours:
        x, y, width, height = cv2.boundingRect(contour)
        if width < 8 or height < 8:
            continue
        box = (x, y, x + width, y + height)
        distance = _bbox_distance(local_x, local_y, box)
        grouped_boxes.append((distance - min(width, 300) * 0.05, box))
    if not grouped_boxes:
        raise ValueError("The scan could not group the printed letters near that tap.")

    _, grouped_box = min(grouped_boxes, key=lambda item: item[0])
    gx0, gy0, gx1, gy1 = grouped_box
    component_padding = max(8, int(glyph_height * 0.8))
    selected: list[tuple[int, int, int, int, int]] = []

    if underline_box is not None:
        ux0, uy0, ux1, uy1 = underline_box
        line_y = (uy0 + uy1) / 2
        text_top = line_y - max(138.0, glyph_height * 4.0)
        text_bottom = line_y + max(24.0, glyph_height * 0.9)
        for component in components:
            x0, y0, x1, y1, _ = component
            center_x = (x0 + x1) / 2
            center_y = (y0 + y1) / 2
            if ux0 - 30 <= center_x <= ux1 + 30 and text_top <= center_y <= text_bottom:
                selected.append(component)
    else:
        for component in components:
            x0, y0, x1, y1, _ = component
            center_x = (x0 + x1) / 2
            center_y = (y0 + y1) / 2
            if gx0 - component_padding <= center_x <= gx1 + component_padding:
                if gy0 - component_padding <= center_y <= gy1 + component_padding:
                    # The user's tap is the strongest vertical cue. Restrict the final crop to the
                    # text line around that tap so nearby illustrations are not sent to the OCR model.
                    tap_band_half = max(82.0, glyph_height * 2.8)
                    if abs(center_y - local_y) <= tap_band_half:
                        selected.append(component)

    if selected:
        raw_x0 = min(item[0] for item in selected)
        raw_y0 = min(item[1] for item in selected)
        raw_x1 = max(item[2] for item in selected)
        raw_y1 = max(item[3] for item in selected)
    else:
        raw_x0, raw_y0, raw_x1, raw_y1 = grouped_box

    pad_x = max(16, int(glyph_height * 0.45))
    pad_y = max(16, int(glyph_height * 0.45))
    raw_x0 = max(0, raw_x0 - pad_x)
    raw_y0 = max(0, raw_y0 - pad_y)
    raw_x1 = min(window_w, raw_x1 + pad_x)
    raw_y1 = min(window_h, raw_y1 + pad_y)

    crop = roi[raw_y0:raw_y1, raw_x0:raw_x1].copy()
    local_rule_mask = rule_mask[raw_y0:raw_y1, raw_x0:raw_x1]
    # Remove thin worksheet lines from the recognition image. Letter strokes remain readable
    # even where a three-pixel rule crossed the baseline.
    crop[local_rule_mask > 0] = (255, 255, 255)
    border = max(20, int(glyph_height * 0.55))
    crop = cv2.copyMakeBorder(
        crop,
        border,
        border,
        border,
        border,
        cv2.BORDER_CONSTANT,
        value=(255, 255, 255),
    )

    page_box = (
        origin_x + raw_x0,
        origin_y + raw_y0,
        origin_x + raw_x1,
        origin_y + raw_y1,
    )
    diagnostics = {
        "glyphHeight": round(glyph_height, 2),
        "joinPixels": join_x,
        "window": {"x": origin_x, "y": origin_y, "width": window_w, "height": window_h},
        "componentCount": len(components),
        "underlineDetected": underline_box is not None,
    }
    return crop, page_box, diagnostics
def _encode_png(image: np.ndarray) -> bytes:
    ok, encoded = cv2.imencode(".png", image, [cv2.IMWRITE_PNG_COMPRESSION, 6])
    if not ok:
        raise ValueError("The isolated word image could not be encoded.")
    return encoded.tobytes()


_CACHED_SSL_CONTEXT: ssl.SSLContext | None = None
_SSL_CONTEXT_LOCK = threading.Lock()


def _create_https_context() -> ssl.SSLContext:
    """Build and cache a verified TLS context using OS roots, certifi, and optional local CA roots."""
    global _CACHED_SSL_CONTEXT
    if _CACHED_SSL_CONTEXT is not None:
        return _CACHED_SSL_CONTEXT

    with _SSL_CONTEXT_LOCK:
        if _CACHED_SSL_CONTEXT is not None:
            return _CACHED_SSL_CONTEXT

        context = ssl.create_default_context()
        try:
            import certifi

            context.load_verify_locations(cafile=certifi.where())
        except ImportError:
            pass

        extra_ca_bundle = (
            os.environ.get("OPENAI_CA_BUNDLE")
            or os.environ.get("GEMINI_CA_BUNDLE")
            or os.environ.get("REQUESTS_CA_BUNDLE")
            or ""
        ).strip()
        if extra_ca_bundle:
            ca_path = Path(extra_ca_bundle).expanduser()
            if not ca_path.is_file():
                raise RuntimeError(
                    f"GEMINI_CA_BUNDLE does not point to a readable CA certificate file: {ca_path}"
                )
            context.load_verify_locations(cafile=str(ca_path))

        _CACHED_SSL_CONTEXT = context
        return context


class _KeepAliveHttpsPool:
    """Thread-safe persistent TLS connection pool for low-latency OpenAI calls."""

    def __init__(self, max_per_host: int = 4) -> None:
        self._max_per_host = max_per_host
        self._lock = threading.Lock()
        self._pool: dict[tuple[str, int], list[http.client.HTTPSConnection]] = {}

    def _checkout(self, host: str, port: int, timeout: float) -> http.client.HTTPSConnection:
        key = (host, port)
        with self._lock:
            bucket = self._pool.get(key)
            while bucket:
                conn = bucket.pop()
                if conn.sock is not None:
                    conn.timeout = timeout
                    return conn
        return http.client.HTTPSConnection(
            host,
            port,
            timeout=timeout,
            context=_create_https_context(),
        )

    def _checkin(self, host: str, port: int, conn: http.client.HTTPSConnection) -> None:
        if conn.sock is None:
            return
        key = (host, port)
        with self._lock:
            bucket = self._pool.setdefault(key, [])
            if len(bucket) < self._max_per_host:
                bucket.append(conn)
            else:
                try:
                    conn.close()
                except Exception:
                    pass

    def post_json(
        self,
        url: str,
        body_bytes: bytes,
        headers: dict[str, str],
        timeout: float,
    ) -> tuple[int, str]:
        parsed = urllib.parse.urlsplit(url)
        host = parsed.hostname or "api.openai.com"
        port = parsed.port or 443
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"

        req_headers = {
            "Host": host,
            "Connection": "keep-alive",
            **headers,
        }

        for attempt in range(2):
            conn = self._checkout(host, port, timeout)
            try:
                conn.request("POST", path, body=body_bytes, headers=req_headers)
                resp = conn.getresponse()
                raw = resp.read().decode("utf-8", errors="replace")
                status = resp.status
                conn_hdr = (resp.getheader("Connection") or "").lower()
                if "close" in conn_hdr or status >= 500:
                    conn.close()
                else:
                    self._checkin(host, port, conn)
                return status, raw
            except (http.client.HTTPException, OSError):
                try:
                    conn.close()
                except Exception:
                    pass
                if attempt == 1:
                    raise
        raise RuntimeError("Failed to complete keep-alive HTTPS request.")


_OPENAI_HTTPS_POOL = _KeepAliveHttpsPool(max_per_host=4)
_AI_RESPONSE_CACHE: dict[str, dict[str, Any]] = {}
_AI_RESPONSE_CACHE_LOCK = threading.Lock()
_AI_RESPONSE_CACHE_MAX = 512
_REASONING_MODEL_RE = re.compile(r"^(?:gpt-5|o1|o3|o4)(?:$|[-_])", re.IGNORECASE)


def _is_reasoning_model(model: str) -> bool:
    return bool(_REASONING_MODEL_RE.match(str(model or "").strip()))


def _request_json(
    url: str,
    payload: dict[str, Any] | None = None,
    *,
    headers: dict[str, str] | None = None,
    timeout: float = 90.0,
) -> dict[str, Any]:
    body = None if payload is None else json.dumps(payload, separators=(",", ":")).encode("utf-8")
    request_headers = {"Accept": "application/json"}
    if payload is not None:
        request_headers["Content-Type"] = "application/json"
    if headers:
        request_headers.update(headers)

    if payload is not None and url.lower().startswith(("https://api.openai.com/", "https://generativelanguage.googleapis.com/", "https://api.deepseek.com/", "https://openrouter.ai/")):
        try:
            status, raw = _OPENAI_HTTPS_POOL.post_json(url, body or b"", request_headers, timeout)
            if 200 <= status < 300:
                return json.loads(raw) if raw else {}
            try:
                data = json.loads(raw)
                message = data.get("error") or data.get("message") or raw
                if isinstance(message, dict):
                    message = message.get("message") or json.dumps(message)
            except Exception:
                message = raw or f"HTTP {status}"
            raise RuntimeError(f"HTTP {status}: {message}")
        except ssl.SSLCertVerificationError as exc:
            raise RuntimeError(
                "TLS certificate verification failed. Update the certifi package with "
                "'python -m pip install --upgrade certifi'. If your network uses HTTPS "
                "inspection, set GEMINI_CA_BUNDLE to the trusted root CA PEM file in .env. "
                "Certificate verification has not been disabled."
            ) from exc

    request = Request(url, data=body, headers=request_headers, method="POST" if payload is not None else "GET")
    try:
        request_options: dict[str, Any] = {"timeout": timeout}
        if url.lower().startswith("https://"):
            request_options["context"] = _create_https_context()
        with urlopen(request, **request_options) as response:
            raw = response.read().decode("utf-8", errors="replace")
            return json.loads(raw) if raw else {}
    except HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            data = json.loads(raw)
            message = data.get("error") or data.get("message") or raw
            if isinstance(message, dict):
                message = message.get("message") or json.dumps(message)
        except Exception:
            message = raw or str(exc)
        raise RuntimeError(f"HTTP {exc.code}: {message}") from exc
    except URLError as exc:
        reason = exc.reason or exc
        if isinstance(reason, ssl.SSLCertVerificationError):
            raise RuntimeError(
                "TLS certificate verification failed. Update the certifi package with "
                "'python -m pip install --upgrade certifi'. If your network uses HTTPS "
                "inspection, set GEMINI_CA_BUNDLE to the trusted root CA PEM file in .env. "
                "Certificate verification has not been disabled."
            ) from exc
        raise RuntimeError(str(reason)) from exc


def _clean_recognized_arabic(value: str) -> str:
    text = str(value or "")
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = text.replace("```arabic", "").replace("```", "").strip()
    runs = [match.group(0).strip() for match in ARABIC_RUN_PATTERN.finditer(text)]
    runs = [run for run in runs if ARABIC_CHAR_PATTERN.search(run)]
    if not runs:
        raise ValueError("The OCR provider did not return Arabic text for the selected crop.")
    # The crop intentionally contains one lexical word. Remove model-inserted spaces between
    # disconnected Arabic glyph groups, while preserving all combining marks and harakat.
    best = max(runs, key=lambda item: len(re.sub(r"\s+", "", item)))
    best = re.sub(r"\s+", "", best)
    best = best.strip("\u060c\u061b\u061f.,:;!?()[]{}\"'`ـ-")
    if not best or not ARABIC_CHAR_PATTERN.search(best):
        raise ValueError("The OCR provider returned an empty Arabic word.")
    return best


def _resolve_llm_model(model: str | None) -> str:
    candidate = str(model or "").strip()
    if candidate and ALLOWED_LLM_MODEL_RE.match(candidate):
        return _normalize_llm_model(candidate, fallback=DEFAULT_LLM_MODEL)
    return DEFAULT_LLM_MODEL


_resolve_openai_model = _resolve_llm_model


def _resolve_provider_api_key(model: str, override_key: str | None = None) -> str:
    explicit = str(override_key or "").strip()
    if explicit:
        return explicit
    prov = _llm_provider_of(model)
    mapping = {
        "gemini": GEMINI_API_KEY,
        "openai": OPENAI_API_KEY,
        "anthropic": ANTHROPIC_API_KEY,
        "openrouter": OPENROUTER_API_KEY,
        "groq": GROQ_API_KEY,
        "deepseek": DEEPSEEK_API_KEY,
    }
    return mapping.get(prov) or LLM_API_KEY or ""


def _provider_needs_api_key(model: str) -> bool:
    prov = _llm_provider_of(model)
    return prov not in {"ollama", "ollama_chat", "vertex_ai", "bedrock"}


def _convert_contents_to_openai_messages(
    contents: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = []
    for item in contents:
        if not isinstance(item, dict):
            continue
        role = item.get("role", "user")
        if role == "model":
            role = "assistant"
        elif role not in {"system", "user", "assistant"}:
            role = "user"
        parts = item.get("parts") or []
        content_blocks: list[dict[str, Any]] = []
        for part in parts:
            if not isinstance(part, dict):
                continue
            if "text" in part and isinstance(part["text"], str):
                content_blocks.append({"type": "text", "text": part["text"]})
            elif "inline_data" in part or "inlineData" in part:
                raw = part.get("inline_data") or part.get("inlineData") or {}
                mime = raw.get("mime_type") or raw.get("mimeType") or "image/png"
                data = raw.get("data") or ""
                if data:
                    content_blocks.append(
                        {
                            "type": "image_url",
                            "image_url": {"url": f"data:{mime};base64,{data}"},
                        }
                    )
        if content_blocks:
            if len(content_blocks) == 1 and content_blocks[0]["type"] == "text":
                messages.append({"role": role, "content": content_blocks[0]["text"]})
            else:
                messages.append({"role": role, "content": content_blocks})
    return messages


def _extract_openai_text(response: dict[str, Any]) -> str:
    choices = response.get("choices") or []
    if not choices:
        return ""
    msg = choices[0].get("message") or {}
    content = msg.get("content")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        return "".join(
            str(part.get("text") or "")
            for part in content
            if isinstance(part, dict) and part.get("type") == "text"
        ).strip()
    return ""



_JSON_KEY_AFTER_COMMA_RE = re.compile(r'^\s*"(?:\\.|[^"\\\r\n]){1,80}"\s*:')


def _repair_unescaped_quotes_in_json(src: str) -> str:
    """Context-aware state machine that:
    1) Escapes raw newlines/tabs and unescaped inner double quotes inside JSON string values.
    2) Inserts missing commas between adjacent array elements (}{, ]{, "") or object properties.
    3) Strips trailing incomplete key/colon fragments and closes truncated brackets/braces."""
    out: list[str] = []
    stack: list[str] = []  # "{" or "["
    in_string = False
    is_key_string = False
    escaped = False
    expect_key = False
    last_tok = ""  # "", "open", "colon", "comma", "value_end", "key_end"
    n = len(src)
    i = 0

    def _maybe_insert_comma(next_starts: str) -> None:
        nonlocal expect_key, last_tok
        if last_tok != "value_end":
            return
        parent = stack[-1] if stack else ""
        if parent == "[" and next_starts in ("{", "[", '"', "prim"):
            out.append(",")
            last_tok = "comma"
        elif parent == "{" and next_starts == '"':
            out.append(",")
            expect_key = True
            last_tok = "comma"

    while i < n:
        ch = src[i]
        if in_string:
            if escaped:
                out.append(ch)
                escaped = False
            elif ch == "\\":
                out.append(ch)
                escaped = True
            elif ch == "\n":
                out.append("\\n")
            elif ch == "\r":
                out.append("\\r")
            elif ch == "\t":
                out.append("\\t")
            elif ch == '"':
                j = i + 1
                while j < n and src[j] in " \t\r\n":
                    j += 1
                nxt = src[j] if j < n else ""
                is_closing = False
                if is_key_string:
                    is_closing = nxt == ":"
                else:
                    if nxt in ("", "}", "]"):
                        is_closing = True
                    elif nxt == ",":
                        parent = stack[-1] if stack else ""
                        if parent == "{":
                            is_closing = bool(_JSON_KEY_AFTER_COMMA_RE.match(src[j + 1 : j + 120]))
                        elif parent == "[":
                            k = j + 1
                            while k < n and src[k] in " \t\r\n":
                                k += 1
                            after_comma = src[k] if k < n else ""
                            is_closing = after_comma in ('"', "{", "[", "-", "t", "f", "n") or after_comma.isdigit()
                        else:
                            is_closing = True
                    elif nxt == '"' and (stack[-1] if stack else "") == "{":
                        is_closing = bool(_JSON_KEY_AFTER_COMMA_RE.match(src[j : j + 120]))
                if is_closing:
                    out.append('"')
                    in_string = False
                    last_tok = "key_end" if is_key_string else "value_end"
                    is_key_string = False
                else:
                    out.append('\\"')
            else:
                out.append(ch)
        else:
            if ch in " \t\r\n":
                out.append(ch)
            elif ch == '"':
                _maybe_insert_comma('"')
                in_string = True
                is_key_string = expect_key
                expect_key = False
                out.append(ch)
            elif ch == "{":
                _maybe_insert_comma("{")
                stack.append("{")
                expect_key = True
                last_tok = "open"
                out.append(ch)
            elif ch == "[":
                _maybe_insert_comma("[")
                stack.append("[")
                expect_key = False
                last_tok = "open"
                out.append(ch)
            elif ch == "}":
                if stack and stack[-1] == "{":
                    stack.pop()
                expect_key = False
                last_tok = "value_end"
                out.append(ch)
            elif ch == "]":
                if stack and stack[-1] == "[":
                    stack.pop()
                expect_key = False
                last_tok = "value_end"
                out.append(ch)
            elif ch == ":":
                expect_key = False
                last_tok = "colon"
                out.append(ch)
            elif ch == ",":
                expect_key = bool(stack and stack[-1] == "{")
                last_tok = "comma"
                out.append(ch)
            else:
                if ch in "-0123456789tfn" and last_tok == "value_end":
                    _maybe_insert_comma("prim")
                out.append(ch)
                if ch in "0123456789el":
                    last_tok = "value_end"
        i += 1

    if in_string:
        if escaped and out:
            out.pop()
        out.append('"')

    res = "".join(out).rstrip()
    res = re.sub(r',\s*"[^"]*"\s*:\s*$', "", res)
    res = re.sub(r',\s*"[^"]*"\s*$', "", res)
    res = re.sub(r"[,:]\s*$", "", res)
    res = re.sub(r",\s*([}\]])", r"\1", res)
    while stack:
        top = stack.pop()
        res += "}" if top == "{" else "]"
    res = re.sub(r",\s*([}\]])", r"\1", res)
    return res


def _salvage_items_array_json(src: str) -> dict[str, Any] | None:
    """Last-resort recovery for {"items":[...]} arrays: extract every parseable {...} object."""
    m = re.search(r'"items"\s*:\s*\[', src)
    if not m:
        return None
    s = src[m.end() :]
    items: list[dict[str, Any]] = []
    n = len(s)
    i = 0
    while i < n:
        if s[i] != "{":
            i += 1
            continue
        depth = 0
        in_str = False
        esc = False
        j = i
        while j < n:
            c = s[j]
            if in_str:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    k = j + 1
                    while k < n and s[k] in " \t\r\n":
                        k += 1
                    nxt = s[k] if k < n else ""
                    if nxt in ("", ":", "}", "]", ",") or _JSON_KEY_AFTER_COMMA_RE.match(s[k : k + 120]):
                        in_str = False
            else:
                if c == '"':
                    in_str = True
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        chunk = s[i : j + 1]
                        obj = None
                        try:
                            obj = json.loads(chunk)
                        except Exception:
                            try:
                                obj = json.loads(_repair_unescaped_quotes_in_json(chunk))
                            except Exception:
                                obj = None
                        if isinstance(obj, dict) and (obj.get("m") or obj.get("meaning") or obj.get("t") or obj.get("translation")):
                            items.append(obj)
                        i = j
                        break
            j += 1
        i += 1
    return {"items": items} if items else None



def _salvage_words_object_json(src: str) -> dict[str, Any] | None:
    """Last-resort recovery for {"words":{"0":{...},"1":{...}}} objects:
    extracts every individually parseable "key":{...} entry so 1 bad entry in a large
    page-preload response never discards the other 150+ valid words."""
    m = re.search(r'"(?:words|glossary|entries)"\s*:\s*\{', src)
    body = src[m.end() :] if m else src
    entry_start_re = re.compile(r'"((?:\\.|[^"\\\r\n]){1,80})"\s*:\s*\{')
    words: dict[str, dict[str, Any]] = {}
    n = len(body)
    pos = 0
    while pos < n:
        em = entry_start_re.search(body, pos)
        if not em:
            break
        key = em.group(1)
        brace_start = em.end() - 1
        depth = 0
        in_str = False
        esc = False
        j = brace_start
        found_end = -1
        while j < n:
            c = body[j]
            if in_str:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    k = j + 1
                    while k < n and body[k] in " \t\r\n":
                        k += 1
                    nxt = body[k] if k < n else ""
                    if nxt in ("", ":", "}", "]", ",") or _JSON_KEY_AFTER_COMMA_RE.match(body[k : k + 120]):
                        in_str = False
            else:
                if c == '"':
                    in_str = True
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                    if depth == 0:
                        found_end = j
                        break
            j += 1
        if found_end > brace_start:
            chunk = body[brace_start : found_end + 1]
            obj = None
            try:
                obj = json.loads(chunk)
            except Exception:
                try:
                    obj = json.loads(_repair_unescaped_quotes_in_json(chunk))
                except Exception:
                    obj = None
            if isinstance(obj, dict) and (obj.get("m") or obj.get("meaning") or obj.get("t") or obj.get("translation")):
                words[key] = obj
            pos = found_end + 1
        else:
            pos = em.end()
    return {"words": words} if words else None

def _try_normalize_json_text(raw: str) -> tuple[str, bool]:
    """Return (clean_json_text, is_valid_json) after stripping fences and repairing common LLM syntax bugs."""
    stripped = re.sub(r"<think>[\s\S]*?</think>", "", str(raw or ""), flags=re.IGNORECASE).strip()
    stripped = re.sub(r"^```(?:json)?\s*", "", stripped, flags=re.IGNORECASE)
    stripped = re.sub(r"\s*```$", "", stripped).strip()
    start = stripped.find("{")
    end = stripped.rfind("}")
    sliced = stripped[start : end + 1] if (start >= 0 and end > start) else (stripped[start:] if start >= 0 else stripped)

    for candidate in (stripped, sliced):
        if not candidate:
            continue
        try:
            parsed = json.loads(candidate)
            if isinstance(parsed, dict):
                return candidate, True
        except Exception:
            pass

    repaired = _repair_unescaped_quotes_in_json(sliced)
    try:
        parsed = json.loads(repaired)
        if isinstance(parsed, dict):
            return json.dumps(parsed, ensure_ascii=False, separators=(",", ":")), True
    except Exception:
        pass

    salvaged = _salvage_items_array_json(sliced)
    if salvaged is not None:
        return json.dumps(salvaged, ensure_ascii=False, separators=(",", ":")), True

    salvaged_words = _salvage_words_object_json(sliced)
    if salvaged_words is not None:
        return json.dumps(salvaged_words, ensure_ascii=False, separators=(",", ":")), True

    return stripped or str(raw or ""), False


def _parse_ai_tag(raw_tag: str, page_hint: int = 0) -> tuple[str, int]:
    t = str(raw_tag or "").strip().lower()
    page_num = max(0, int(page_hint or 0))
    m = re.match(r"^p(\d+)-(preload|fill|half1|half2|tashkil)$", t)
    if m:
        if page_num <= 0:
            page_num = int(m.group(1))
        kind = m.group(2)
        if kind in {"half1", "half2"}:
            kind = "preload"
        return kind, page_num
    if t in {"word", "preload", "fill", "sentence", "box", "handwriting", "tashkil", "reread"}:
        return t, page_num
    if "preload" in t:
        return "preload", page_num
    if "fill" in t:
        return "fill", page_num
    if "sentence" in t:
        return "sentence", page_num
    if "box" in t:
        return "box", page_num
    if "tashkil" in t:
        return "tashkil", page_num
    if "reread" in t:
        return "reread", page_num
    return (t or "other"), page_num


def _invoke_llm_backend(
    *,
    resolved_model: str,
    api_key: str,
    messages: list[dict[str, Any]],
    temperature: float | None,
    max_tokens: int | None,
    reasoning_effort: str | None,
    response_format: dict[str, Any] | None,
    extra_body: dict[str, Any] | None = None,
    timeout: float,
) -> tuple[dict[str, Any], float | None]:
    """Execute a chat/vision completion via LiteLLM (preferred) or zero-dependency native HTTP fallback."""
    prov = _llm_provider_of(resolved_model)
    bare_model = resolved_model.split("/", 1)[1] if "/" in resolved_model else resolved_model

    # Path 1: LiteLLM unified router (supports Gemini, OpenAI, Anthropic, Groq, DeepSeek, OpenRouter, Ollama, Vertex...)
    if _HAS_LITELLM and litellm is not None:
        kwargs: dict[str, Any] = {
            "model": resolved_model,
            "messages": messages,
            "timeout": timeout,
            "drop_params": True,
        }
        if api_key:
            kwargs["api_key"] = api_key
        if prov in {"ollama", "ollama_chat"}:
            kwargs["api_base"] = DEFAULT_OLLAMA_API_BASE
            kwargs["num_ctx"] = OLLAMA_NUM_CTX
        if prov == "openrouter":
            kwargs["extra_headers"] = {
                "HTTP-Referer": "https://mutalaah.local",
                "X-Title": "Mutalaah",
            }
        if temperature is not None:
            kwargs["temperature"] = temperature
        if max_tokens is not None:
            kwargs["max_tokens"] = max_tokens
        if reasoning_effort:
            kwargs["reasoning_effort"] = reasoning_effort
        if response_format:
            kwargs["response_format"] = response_format
        if extra_body:
            kwargs["extra_body"] = extra_body

        try:
            resp_obj = litellm.completion(**kwargs)
        except Exception as exc:
            err_l = str(exc).lower()
            if ("reasoning_effort" in kwargs or "extra_body" in kwargs) and any(
                k in err_l for k in ("thinking", "reasoning", "minimal", "none", "extra_body", "invalid", "400")
            ):
                retry_kw = dict(kwargs)
                retry_kw.pop("extra_body", None)
                if prov == "gemini" and retry_kw.get("reasoning_effort") in {"minimal", "none"}:
                    retry_kw["reasoning_effort"] = "low"
                else:
                    retry_kw.pop("reasoning_effort", None)
                try:
                    resp_obj = litellm.completion(**retry_kw)
                except Exception:
                    retry_kw.pop("reasoning_effort", None)
                    resp_obj = litellm.completion(**retry_kw)
            else:
                raise
        resp_dict = resp_obj.model_dump() if hasattr(resp_obj, "model_dump") else dict(resp_obj)
        litellm_cost: float | None = None
        try:
            c_val = litellm.completion_cost(completion_response=resp_obj)
            if isinstance(c_val, (int, float)) and c_val >= 0:
                litellm_cost = round(float(c_val), 8)
        except Exception:
            litellm_cost = None
        return resp_dict, litellm_cost

    # Path 2: Native zero-dependency fallback for Gemini, OpenAI, DeepSeek & OpenRouter
    req_headers: dict[str, str] = {"Authorization": f"Bearer {api_key}"}
    if prov == "gemini":
        url = GEMINI_OPENAI_COMPAT_URL
    elif prov == "openai":
        url = OPENAI_CHAT_URL
    elif prov == "deepseek":
        url = DEEPSEEK_CHAT_URL
    elif prov == "openrouter":
        url = OPENROUTER_CHAT_URL
        req_headers["HTTP-Referer"] = "https://mutalaah.local"
        req_headers["X-Title"] = "Mutalaah"
    elif prov in {"ollama", "ollama_chat"}:
        url = f"{DEFAULT_OLLAMA_API_BASE}/v1/chat/completions"
        req_headers = {}
    else:
        raise RuntimeError(
            f"Provider '{prov}' requires LiteLLM. Install it in your backend environment with: pip install litellm"
        )

    payload: dict[str, Any] = {
        "model": bare_model,
        "messages": messages,
    }
    if temperature is not None:
        payload["temperature"] = temperature
    if max_tokens is not None:
        if prov == "openai":
            payload["max_completion_tokens"] = max_tokens
        else:
            payload["max_tokens"] = max_tokens
    if reasoning_effort:
        payload["reasoning_effort"] = reasoning_effort
    if response_format:
        payload["response_format"] = response_format
    if extra_body:
        payload.update(extra_body)

    try:
        resp_dict = _request_json(
            url,
            payload,
            headers=req_headers,
            timeout=timeout,
        )
    except RuntimeError as exc:
        if ("reasoning_effort" in payload or extra_body) and "HTTP 400" in str(exc):
            payload.pop("reasoning_effort", None)
            if extra_body:
                for ek in extra_body:
                    payload.pop(ek, None)
            resp_dict = _request_json(
                url,
                payload,
                headers=req_headers,
                timeout=timeout,
            )
        else:
            raise
    return resp_dict, None



# ==============================================================================
# Optional Local Hybrid Engine: CAMeL Tools (Offline Arabic Sarf/Nahw) + TranslateGemma
# ==============================================================================
_CAMEL_STATE: dict[str, Any] = {"loaded": False, "available": False, "disambiguator": None, "analyzer": None}
_CAMEL_LOCK = threading.Lock()

_CAMEL_POS_MAP = {
    "verb": ("verb", "فعل"),
    "verb_pseudo": ("verb", "فعل ناقص"),
    "noun": ("noun", "اسم"),
    "noun_prop": ("proper noun", "اسم علم"),
    "noun_num": ("noun", "عدد"),
    "noun_quant": ("noun", "اسم كمية"),
    "adj": ("adjective", "صفة"),
    "adj_comp": ("adjective", "اسم تفضيل"),
    "adj_num": ("adjective", "عدد ترتيبي"),
    "adv": ("adverb", "ظرف"),
    "adv_interrog": ("adverb", "ظرف استفهام"),
    "adv_rel": ("adverb", "ظرف موصول"),
    "pron": ("pronoun", "ضمير"),
    "pron_dem": ("pronoun", "اسم إشارة"),
    "pron_exclam": ("pronoun", "أداة تعجب"),
    "pron_interrog": ("pronoun", "اسم استفهام"),
    "pron_rel": ("pronoun", "اسم موصول"),
    "prep": ("preposition", "حرف جر"),
    "conj": ("conjunction", "حرف عطف"),
    "conj_sub": ("conjunction", "حرف مصدري"),
    "part": ("particle", "حرف"),
    "part_neg": ("particle", "حرف نفي"),
    "part_fut": ("particle", "حرف استقبال"),
    "part_interrog": ("particle", "حرف استفهام"),
    "part_verb": ("particle", "حرف تحقيق"),
    "part_voc": ("particle", "حرف نداء"),
    "abbrev": ("noun", "اختصار"),
    "interj": ("particle", "اسم فعل / تعجب"),
}

_CAMEL_ASP_MAP = {"p": ("الماضي", "past"), "i": ("المضارع", "present"), "c": ("الأمر", "imperative")}
_CAMEL_GEN_MAP = {"m": "مذكر", "f": "مؤنث"}
_CAMEL_NUM_MAP = {"s": "مفرد", "d": "مثنى", "p": "جمع"}
_CAMEL_CAS_MAP = {"n": "مرفوع", "a": "منصوب", "g": "مجرور"}
_CAMEL_STT_MAP = {"d": "معرفة", "i": "نكرة", "c": "مضاف"}

_TRANSLATEGEMMA_LANG_CODES = {
    "english": ("English", "en"),
    "arabic": ("Arabic", "ar"),
    "urdu": ("Urdu", "ur"),
    "hindi": ("Hindi", "hi"),
}
_TRANSLATEGEMMA_DIALECT_CODES = {
    "levantine": ("Arabic (Levantine)", "ar-PS"),
    "egyptian": ("Arabic (Egyptian)", "ar-EG"),
    "gulf": ("Arabic (Gulf)", "ar-SA"),
    "maghrebi": ("Arabic (Maghrebi)", "ar-MA"),
    "classical": ("Arabic", "ar"),
    "msa": ("Arabic", "ar"),
    "auto": ("Arabic", "ar"),
}


def _has_camel_tools_pkg() -> bool:
    import importlib.util

    try:
        return importlib.util.find_spec("camel_tools") is not None
    except Exception:
        return False


def _get_camel_tools() -> tuple[bool, Any, Any]:
    """Lazily load CAMeL Tools MLE disambiguator & morphology analyzer if installed."""
    with _CAMEL_LOCK:
        if _CAMEL_STATE["loaded"]:
            return (
                bool(_CAMEL_STATE["available"]),
                _CAMEL_STATE["disambiguator"],
                _CAMEL_STATE["analyzer"],
            )
        _CAMEL_STATE["loaded"] = True
        if not _has_camel_tools_pkg():
            return False, None, None
        disambig = None
        analyzer = None
        try:
            from camel_tools.disambig.mle import MLEDisambiguator  # type: ignore

            disambig = MLEDisambiguator.pretrained()
        except Exception:
            disambig = None
        try:
            from camel_tools.morphology.analyzer import Analyzer  # type: ignore
            from camel_tools.morphology.database import MorphologyDB  # type: ignore

            db = MorphologyDB.builtin_db()
            analyzer = Analyzer(db)
        except Exception:
            analyzer = None
        available = bool(disambig or analyzer)
        _CAMEL_STATE["available"] = available
        _CAMEL_STATE["disambiguator"] = disambig
        _CAMEL_STATE["analyzer"] = analyzer
        return available, disambig, analyzer


def _ar_norm_simple(s: str) -> str:
    s = re.sub(r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]", "", str(s or ""))
    s = re.sub(r"[أإآٱ]", "ا", s).replace("ى", "ي").replace("ة", "ه")
    return re.sub(r"[^\w]", "", s).strip()


def _camel_analysis_to_fields(word: str, analysis: dict[str, Any]) -> dict[str, Any]:
    diac = str(analysis.get("diac") or word).strip()
    lex = str(analysis.get("lex") or diac).split("_")[0].strip()
    raw_root = str(analysis.get("root") or "").strip()
    root_clean = ""
    if raw_root and raw_root not in {"NTWS", "N/A", "na"}:
        root_clean = " ".join(ch for ch in raw_root.replace(".", "") if ch.strip())
    raw_pos = str(analysis.get("pos") or "noun").strip().lower()
    pos_en, gram_ar = _CAMEL_POS_MAP.get(raw_pos, ("noun", "اسم"))
    asp_code = str(analysis.get("asp") or "").strip().lower()
    tense_ar, tense_en = _CAMEL_ASP_MAP.get(asp_code, ("", ""))
    if pos_en == "verb" and tense_ar:
        gram_ar = f"فعل {tense_ar}"
    gender_ar = _CAMEL_GEN_MAP.get(str(analysis.get("gen") or "").lower(), "")
    number_ar = _CAMEL_NUM_MAP.get(str(analysis.get("num") or "").lower(), "")
    case_ar = _CAMEL_CAS_MAP.get(str(analysis.get("cas") or "").lower(), "")
    def_ar = _CAMEL_STT_MAP.get(str(analysis.get("stt") or "").lower(), "")
    gloss_raw = str(analysis.get("gloss") or "").replace(";", ", ").replace("_", " ").strip()
    gloss_clean = re.sub(r"\s+", " ", gloss_raw)

    morph: dict[str, str] = {}
    if root_clean:
        morph["root"] = root_clean
    if tense_en:
        morph["tense"] = tense_en
    if gender_ar:
        morph["gender"] = gender_ar
    if number_ar:
        morph["number"] = number_ar
    if case_ar:
        morph["case"] = case_ar
    if def_ar:
        morph["definiteness"] = def_ar
    if pos_en == "verb" and lex:
        morph["past"] = lex
    elif pos_en in {"noun", "adjective"} and lex:
        morph["singular"] = lex

    return {
        "vocalizedForm": diac,
        "lemma": lex or diac,
        "partOfSpeech": pos_en,
        "grammarLabel": gram_ar,
        "root": root_clean,
        "gloss": gloss_clean,
        "arabicMorphology": morph,
    }


def _analyze_arabic_words_camel(words: list[str], context: str = "") -> dict[str, dict[str, Any]]:
    """Return offline CAMeL Tools morphological analysis keyed by normalized word."""
    available, disambig, analyzer = _get_camel_tools()
    if not available:
        return {}
    out: dict[str, dict[str, Any]] = {}
    if disambig and context:
        try:
            tokens = [t for t in re.findall(r"[\u0600-\u06FF]+", context) if t]
            if tokens:
                disambig_res = disambig.disambiguate(tokens[:220])
                for dw in disambig_res:
                    analyses = getattr(dw, "analyses", None) or []
                    if not analyses:
                        continue
                    top_an = getattr(analyses[0], "analysis", None) or {}
                    surf = str(getattr(dw, "word", "") or "")
                    nk = _ar_norm_simple(surf)
                    if nk and nk not in out:
                        out[nk] = _camel_analysis_to_fields(surf, top_an)
        except Exception:
            pass
    for w in words:
        nk = _ar_norm_simple(w)
        if not nk or nk in out:
            continue
        if disambig:
            try:
                res = disambig.disambiguate([w])
                analyses = getattr(res[0], "analyses", None) if res else None
                if analyses:
                    top_an = getattr(analyses[0], "analysis", None) or {}
                    out[nk] = _camel_analysis_to_fields(w, top_an)
                    continue
            except Exception:
                pass
        if analyzer:
            try:
                analyses = analyzer.analyze(w)
                if analyses:
                    out[nk] = _camel_analysis_to_fields(w, analyses[0])
            except Exception:
                pass
    return out


def _is_translategemma_model(model: str) -> bool:
    return "translategemma" in str(model or "").lower()


def _build_translategemma_prompt(
    text: str,
    *,
    source_lang: str = "Arabic",
    target_lang: str = "English",
    dialect: str = "auto",
) -> str:
    if str(source_lang or "").lower() in {"arabic", "auto"}:
        src_name, src_code = _TRANSLATEGEMMA_DIALECT_CODES.get(
            str(dialect or "auto").lower(), ("Arabic", "ar")
        )
    else:
        src_name, src_code = _TRANSLATEGEMMA_LANG_CODES.get(
            str(source_lang or "English").lower(), ("English", "en")
        )
    tgt_name, tgt_code = _TRANSLATEGEMMA_LANG_CODES.get(
        str(target_lang or "English").lower(), (target_lang or "English", "en")
    )
    return (
        f"You are a professional {src_name} ({src_code}) to {tgt_name} ({tgt_code}) translator. "
        f"Your goal is to accurately convey the meaning and nuances of the original {src_name} text "
        f"while adhering to {tgt_name} grammar, vocabulary, and cultural sensitivities.\n"
        f"Produce only the {tgt_name} translation, without any additional explanations or commentary. "
        f"Please translate the following {src_name} text into {tgt_name}:\n\n\n{text}"
    )


def _run_translategemma_raw(
    *,
    resolved_model: str,
    api_key: str,
    prompt_text: str,
    max_tokens: int = 1024,
    timeout: float = 90.0,
) -> str:
    resp_dict, _ = _invoke_llm_backend(
        resolved_model=resolved_model,
        api_key=api_key,
        messages=[{"role": "user", "content": prompt_text}],
        temperature=0.1,
        max_tokens=max_tokens,
        reasoning_effort=None,
        response_format=None,
        extra_body={"options": {"num_ctx": OLLAMA_NUM_CTX}},
        timeout=timeout,
    )
    return _extract_openai_text(resp_dict).strip()


def _call_translategemma_hybrid(
    *,
    resolved_model: str,
    api_key: str,
    meta: dict[str, Any],
    timeout: float,
    telemetry_tag: str,
    book_hash: str,
    page_number: int,
) -> dict[str, Any]:
    """Hybrid offline pipeline: CAMeL Tools (morphology) + TranslateGemma (translation) -> Mutalaah JSON."""
    t0 = time.perf_counter()
    task = str(meta.get("task") or "").strip().lower()
    target_lang = str(meta.get("targetLanguage") or "English").strip() or "English"
    source_lang = str(meta.get("sourceLanguage") or "Arabic").strip() or "Arabic"
    dialect = str(meta.get("dialect") or "auto").strip().lower() or "auto"
    norm_tag, norm_page = _parse_ai_tag(telemetry_tag or task, page_number)
    camel_ok, _, _ = _get_camel_tools()
    source_label = (
        f"CAMeL Tools + {resolved_model}" if camel_ok else f"{resolved_model} (local)"
    )

    if task == "word":
        word = str(meta.get("word") or "").strip()
        context = str(meta.get("context") or "").strip()
        morph_map = _analyze_arabic_words_camel([word], context=context) if ARABIC_CHAR_PATTERN.search(word) else {}
        cm = morph_map.get(_ar_norm_simple(word), {})

        # Translate word in target language (and English meaning if target_lang != English)
        en_trans = _run_translategemma_raw(
            resolved_model=resolved_model,
            api_key=api_key,
            prompt_text=_build_translategemma_prompt(
                word, source_lang=source_lang, target_lang="English", dialect=dialect
            ),
            max_tokens=160,
            timeout=timeout,
        )
        if target_lang.lower() == "english":
            tgt_trans = en_trans
        else:
            tgt_trans = _run_translategemma_raw(
                resolved_model=resolved_model,
                api_key=api_key,
                prompt_text=_build_translategemma_prompt(
                    word, source_lang=source_lang, target_lang=target_lang, dialect=dialect
                ),
                max_tokens=160,
                timeout=timeout,
            )
        meaning_str = en_trans or cm.get("gloss") or tgt_trans
        if cm.get("gloss") and en_trans and cm["gloss"].lower() not in en_trans.lower():
            meaning_str = f"{en_trans} ({cm['gloss']})"

        out_obj: dict[str, Any] = {
            "language": "Arabic" if ARABIC_CHAR_PATTERN.search(word) else source_lang,
            "direction": "rtl" if ARABIC_CHAR_PATTERN.search(word) else "ltr",
            "word": word,
            "vocalizedForm": cm.get("vocalizedForm") or word,
            "lemma": cm.get("lemma") or word,
            "partOfSpeech": cm.get("partOfSpeech") or "unknown",
            "grammarLabel": cm.get("grammarLabel") or "",
            "meaning": meaning_str or "—",
            "translation": tgt_trans or meaning_str or "—",
            "source": source_label,
        }
        if cm.get("arabicMorphology"):
            out_obj["arabicMorphology"] = cm["arabicMorphology"]
        if cm.get("root"):
            out_obj["root"] = cm["root"]
        text = json.dumps(out_obj, ensure_ascii=False, separators=(",", ":"))

    elif task == "sentence":
        sentence = str(meta.get("sentence") or "").strip()
        tgt_trans = _run_translategemma_raw(
            resolved_model=resolved_model,
            api_key=api_key,
            prompt_text=_build_translategemma_prompt(
                sentence, source_lang=source_lang, target_lang=target_lang, dialect=dialect
            ),
            max_tokens=600,
            timeout=timeout,
        )
        ar_tokens = [t for t in re.findall(r"[\u0600-\u06FF]+", sentence) if len(t) >= 3]
        morph_map = _analyze_arabic_words_camel(ar_tokens, context=sentence)
        vocalized_sent = sentence
        key_words = []
        seen_kw: set[str] = set()
        for tok in ar_tokens:
            nk = _ar_norm_simple(tok)
            if not nk or nk in seen_kw:
                continue
            seen_kw.add(nk)
            cm = morph_map.get(nk)
            if cm and (cm.get("root") or cm.get("gloss")):
                key_words.append(
                    {
                        "word": cm.get("vocalizedForm") or tok,
                        "root": cm.get("root") or "",
                        "meaning": cm.get("gloss") or "",
                    }
                )
            if len(key_words) >= 6:
                break
        out_obj = {
            "sentence": vocalized_sent,
            "translation": tgt_trans or "—",
            "meaning": tgt_trans or "—",
            "grammar": "Offline CAMeL Tools morphological analysis" if camel_ok else "Install camel-tools for offline i'rab/root breakdown.",
            "keyWords": key_words,
            "source": source_label,
        }
        text = json.dumps(out_obj, ensure_ascii=False, separators=(",", ":"))

    elif task == "preload":
        target_words = [str(w).strip() for w in (meta.get("targetWords") or []) if str(w).strip()]
        context = str(meta.get("context") or "").strip()
        morph_map = _analyze_arabic_words_camel(target_words, context=context)
        words_out: dict[str, dict[str, Any]] = {}
        batch_sz = 20
        for start in range(0, len(target_words), batch_sz):
            chunk = target_words[start : start + batch_sz]
            numbered_src = "\n".join(f"{idx + 1}. {w}" for idx, w in enumerate(chunk))
            raw_tr = _run_translategemma_raw(
                resolved_model=resolved_model,
                api_key=api_key,
                prompt_text=_build_translategemma_prompt(
                    numbered_src, source_lang=source_lang, target_lang=target_lang, dialect=dialect
                ),
                max_tokens=1200,
                timeout=timeout,
            )
            tr_lines: dict[int, str] = {}
            plain_lines = [ln.strip() for ln in raw_tr.splitlines() if ln.strip()]
            for ln in plain_lines:
                m_num = re.match(r"^(\d+)[.)\-:]\s*(.+)$", ln)
                if m_num:
                    tr_lines[int(m_num.group(1)) - 1] = m_num.group(2).strip()
            for offset, w in enumerate(chunk):
                global_i = start + offset
                tr_val = tr_lines.get(offset) or (plain_lines[offset] if offset < len(plain_lines) else "")
                tr_val = re.sub(r"^\d+[.)\-:]\s*", "", tr_val).strip()
                cm = morph_map.get(_ar_norm_simple(w), {})
                m_val = tr_val if target_lang.lower() == "english" else (cm.get("gloss") or tr_val)
                t_val = tr_val or m_val
                if not m_val and not t_val:
                    continue
                entry_c: dict[str, Any] = {
                    "v": cm.get("vocalizedForm") or w,
                    "l": cm.get("lemma") or "",
                    "r": cm.get("root") or "",
                    "p": cm.get("partOfSpeech") or "",
                    "g": cm.get("grammarLabel") or "",
                    "m": m_val or t_val,
                    "t": t_val or m_val,
                }
                words_out[str(global_i)] = {k: v for k, v in entry_c.items() if v}
        text = json.dumps({"words": words_out}, ensure_ascii=False, separators=(",", ":"))
    else:
        raise ValueError(f"Unsupported TranslateGemma hybrid task: {task}")

    latency_ms = int((time.perf_counter() - t0) * 1000)
    page_ocr_service.record_telemetry_event(
        event_type="ai",
        tag=norm_tag,
        model=resolved_model,
        book_hash=book_hash,
        page_number=norm_page,
        cost_usd=0.0,
        latency_ms=latency_ms,
        cache_hit=False,
        status="ok",
    )
    return {
        "candidates": [{"content": {"parts": [{"text": text}]}}],
        "choices": [{"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        "model": resolved_model,
        "provider": _llm_provider_of(resolved_model),
        "router": "camel+translategemma" if camel_ok else "translategemma",
        "text": text,
        "usage": {
            "promptTokens": 0,
            "cachedTokens": 0,
            "completionTokens": 0,
            "costUsd": 0.0,
            "latencyMs": latency_ms,
        },
    }


def _call_llm_chat(
    *,
    api_key: str,
    model: str,
    messages: list[dict[str, Any]],
    generation_config: dict[str, Any] | None = None,
    timeout: float = 90.0,
    telemetry_tag: str = "",
    book_hash: str = "",
    book_title: str = "",
    page_number: int = 0,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    cfg = generation_config or {}
    resolved_model = _resolve_llm_model(model)
    prov = _llm_provider_of(resolved_model)
    bare_lower = (resolved_model.split("/", 1)[1] if "/" in resolved_model else resolved_model).lower()
    reasoning = _is_reasoning_model(bare_lower)
    norm_tag, norm_page = _parse_ai_tag(telemetry_tag, page_number)

    max_tokens_raw = (
        cfg.get("max_completion_tokens")
        or cfg.get("maxOutputTokens")
        or cfg.get("max_tokens")
    )
    max_tokens: int | None = int(max_tokens_raw) if max_tokens_raw is not None else None
    response_format: dict[str, Any] | None = None
    if cfg.get("responseMimeType") == "application/json" or cfg.get("response_format"):
        response_format = cfg.get("response_format") or {"type": "json_object"}

    temperature: float | None = None
    reasoning_effort: str | None = None
    extra_body: dict[str, Any] | None = None

    if prov == "openai" and reasoning:
        temperature = 1.0
        req_effort = str(cfg.get("reasoningEffort") or cfg.get("reasoning_effort") or "minimal").strip().lower()
        if bare_lower.startswith(("o1", "o3", "o4")) and req_effort == "minimal":
            req_effort = "low"
        if not bare_lower.startswith(("gpt-5-pro", "gpt-5-chat")):
            reasoning_effort = req_effort
        if max_tokens is not None:
            max_tokens = max(max_tokens, 500)
    elif prov == "gemini":
        req_temp = cfg.get("temperature")
        is_gemini_3_or_4 = bool(re.match(r"^gemini-(?:[3-9]|1\d)", bare_lower))
        if is_gemini_3_or_4:
            # Per Google's Gemini 3.5/3.8/4 migration guide: leave temperature unset (omitted).
            temperature = None
            if "flash-lite" in bare_lower:
                # Avoid paying output-rate thinking tokens on Flash-Lite structured JSON lookups
                reasoning_effort = "none" if response_format is not None else "minimal"
            elif any(k in bare_lower for k in ("3.7", "3.8", "3.9", "gemini-4", "-pro")):
                reasoning_effort = "low"
            else:
                reasoning_effort = "minimal"
            min_thinking_cap = 2048 if norm_tag == "reread" else 4096
            if max_tokens is not None:
                max_tokens = max(max_tokens, min_thinking_cap)
        else:
            temperature = float(req_temp) if isinstance(req_temp, (int, float)) else 0.25
            if "2.5-flash" in bare_lower:
                reasoning_effort = "none"
            elif "2.5-pro" in bare_lower:
                reasoning_effort = "low"
                if max_tokens is not None:
                    max_tokens = max(max_tokens, 2048)
    elif prov == "deepseek":
        req_temp = cfg.get("temperature")
        temperature = float(req_temp) if isinstance(req_temp, (int, float)) else 0.25
        # DeepSeek V4.1 Flash / V4 Pro enable thinking mode by default; disable on JSON endpoints
        # so hidden CoT tokens don't multiply output spend on dictionary & preload calls.
        if response_format is not None or norm_tag in {"preload", "fill", "word", "tashkil", "reread"}:
            reasoning_effort = "none"
            extra_body = {"thinking": {"type": "disabled"}}
    elif prov == "openrouter":
        req_temp = cfg.get("temperature")
        temperature = float(req_temp) if isinstance(req_temp, (int, float)) else 0.25
        # Request exact real-time USD billing in usage.cost and disable reasoning tokens on JSON calls
        or_extra: dict[str, Any] = {"usage": {"include": True}}
        if response_format is not None or norm_tag in {"preload", "fill", "word", "tashkil", "reread"}:
            if any(k in bare_lower for k in ("deepseek", "qwen3.7", "qwen3.8", "gemini-3", "gemini-4")):
                or_extra["reasoning"] = {"effort": "none"}
        extra_body = or_extra
    elif prov in {"ollama", "ollama_chat"}:
        req_temp = cfg.get("temperature")
        temperature = float(req_temp) if isinstance(req_temp, (int, float)) else 0.2
        extra_body = {"options": {"num_ctx": OLLAMA_NUM_CTX}}
        if response_format is not None and any(k in bare_lower for k in ("qwen3", "deepseek", "gemma4")):
            extra_body["think"] = False
    else:
        req_temp = cfg.get("temperature")
        temperature = float(req_temp) if isinstance(req_temp, (int, float)) else 0.25

    cache_sig = {
        "model": resolved_model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "reasoning_effort": reasoning_effort,
        "response_format": response_format,
        "extra_body": extra_body,
    }
    cache_key = hashlib.sha256(
        json.dumps(cache_sig, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    with _AI_RESPONSE_CACHE_LOCK:
        cached = _AI_RESPONSE_CACHE.get(cache_key)
        if cached is not None:
            page_ocr_service.record_telemetry_event(
                event_type="ai",
                tag=norm_tag,
                model=str(cached.get("model") or resolved_model),
                book_hash=book_hash,
                book_title=book_title,
                page_number=norm_page,
                cost_usd=0.0,
                latency_ms=int((time.perf_counter() - t0) * 1000),
                cache_hit=True,
                status="ok",
            )
            return cached

    try:
        response, litellm_cost = _invoke_llm_backend(
            resolved_model=resolved_model,
            api_key=api_key,
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            reasoning_effort=reasoning_effort,
            response_format=response_format,
            extra_body=extra_body,
            timeout=timeout,
        )
    except Exception:
        page_ocr_service.record_telemetry_event(
            event_type="ai",
            tag=norm_tag,
            model=resolved_model,
            book_hash=book_hash,
            book_title=book_title,
            page_number=norm_page,
            cost_usd=0.0,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            cache_hit=False,
            status="error",
        )
        raise

    choices_0 = (response.get("choices") or [{}])[0] or {}
    finish_reason = str(choices_0.get("finish_reason") or "").lower()
    text = _extract_openai_text(response)
    json_ok = True
    if response_format is not None:
        normalized_text, json_ok = _try_normalize_json_text(text)
        if json_ok and finish_reason not in {"length", "max_tokens"}:
            text = normalized_text
        elif finish_reason in {"length", "max_tokens"} or not json_ok:
            retry_max = max(8192, (max_tokens or 4096) * 2)
            retry_messages = list(messages)
            if not json_ok:
                retry_messages.append(
                    {
                        "role": "user",
                        "content": (
                            "Your previous output had invalid JSON syntax. Return ONLY strictly valid minified "
                            "RFC-8259 JSON matching the requested schema. Never use unescaped double quotes inside "
                            "string values (use single quotes or «» instead)."
                        ),
                    }
                )
            try:
                response, litellm_cost = _invoke_llm_backend(
                    resolved_model=resolved_model,
                    api_key=api_key,
                    messages=retry_messages,
                    temperature=temperature,
                    max_tokens=min(retry_max, 28000),
                    reasoning_effort=reasoning_effort,
                    response_format=response_format,
                    extra_body=extra_body,
                    timeout=timeout,
                )
                choices_0 = (response.get("choices") or [{}])[0] or {}
                finish_reason = str(choices_0.get("finish_reason") or "").lower()
                text = _extract_openai_text(response)
                normalized_text, json_ok = _try_normalize_json_text(text)
                if json_ok:
                    text = normalized_text
            except Exception:
                if json_ok:
                    text = normalized_text
    latency_ms = int((time.perf_counter() - t0) * 1000)
    usage = response.get("usage") if isinstance(response.get("usage"), dict) else {}
    in_tokens = int(usage.get("prompt_tokens") or 0)
    out_tokens = int(usage.get("completion_tokens") or 0)
    prompt_details = usage.get("prompt_tokens_details") if isinstance(usage.get("prompt_tokens_details"), dict) else {}
    cached_tokens = int(prompt_details.get("cached_tokens") or 0)
    used_model = str(response.get("model") or resolved_model)
    provider_reported_cost: float | None = None
    raw_u_cost = usage.get("cost")
    if isinstance(raw_u_cost, (int, float)) and raw_u_cost >= 0:
        provider_reported_cost = round(float(raw_u_cost), 8)
    cost_usd = (
        provider_reported_cost
        if provider_reported_cost is not None
        else (
            litellm_cost
            if litellm_cost is not None
            else page_ocr_service.estimate_ai_cost_usd(resolved_model, in_tokens, cached_tokens, out_tokens)
        )
    )
    page_ocr_service.record_telemetry_event(
        event_type="ai",
        tag=norm_tag,
        model=resolved_model,
        book_hash=book_hash,
        book_title=book_title,
        page_number=norm_page,
        input_tokens=in_tokens,
        cached_tokens=cached_tokens,
        output_tokens=out_tokens,
        cost_usd=cost_usd,
        latency_ms=latency_ms,
        cache_hit=False,
        status="ok",
    )

    safe_choices = response.get("choices") or []
    if response_format is not None and json_ok and safe_choices and isinstance(safe_choices[0], dict):
        # Ensure choices[0].message.content matches the repaired/validated JSON text!
        safe_choices = [dict(c) if isinstance(c, dict) else c for c in safe_choices]
        msg_0 = dict(safe_choices[0].get("message") or {})
        msg_0["content"] = text
        safe_choices[0]["message"] = msg_0

    result = {
        "candidates": [{"content": {"parts": [{"text": text}]}}],
        "choices": safe_choices,
        "model": resolved_model,
        "provider": prov,
        "router": "litellm" if _HAS_LITELLM else "native",
        "text": text,
        "usage": {
            "promptTokens": in_tokens,
            "cachedTokens": cached_tokens,
            "completionTokens": out_tokens,
            "costUsd": cost_usd,
            "latencyMs": latency_ms,
        },
    }
    if text and json_ok and finish_reason not in {"length", "max_tokens"}:
        with _AI_RESPONSE_CACHE_LOCK:
            if len(_AI_RESPONSE_CACHE) >= _AI_RESPONSE_CACHE_MAX:
                _AI_RESPONSE_CACHE.pop(next(iter(_AI_RESPONSE_CACHE)))
            _AI_RESPONSE_CACHE[cache_key] = result
    return result


_call_openai_chat = _call_llm_chat


def _recognize_with_llm(image_png: bytes, api_key: str, model: str) -> tuple[str, str]:
    resolved_model = _resolve_llm_model(model)
    if _provider_needs_api_key(resolved_model) and not api_key:
        prov = _llm_provider_of(resolved_model).upper()
        raise RuntimeError(f"No {prov}_API_KEY is configured for model '{resolved_model}'.")
    image_b64 = base64.b64encode(image_png).decode("ascii")
    messages = [
        {
            "role": "user",
            "content": [
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:image/png;base64,{image_b64}"},
                },
                {"type": "text", "text": ARABIC_WORD_OCR_PROMPT},
            ],
        }
    ]
    result = _call_llm_chat(
        api_key=api_key,
        model=resolved_model,
        messages=messages,
        generation_config={"temperature": 0.2, "maxOutputTokens": 96},
        timeout=25.0,
        telemetry_tag="reread",
    )
    raw = result.get("text", "").strip()
    return _clean_recognized_arabic(raw), raw


_recognize_with_openai = _recognize_with_llm
_recognize_with_gemini = _recognize_with_llm


def _recognize_word_crop(
    image_png: bytes,
    request: OcrWordRequest,
) -> tuple[str, str, list[str]]:
    provider = request.provider.strip().lower()
    if provider not in {"smart", "gemini", "openai", "litellm", "llm"}:
        raise ValueError("Unsupported OCR provider.")

    attempts: list[str] = []
    resolved_model = _resolve_llm_model(request.gemini_model)
    api_key = _resolve_provider_api_key(resolved_model, request.gemini_api_key)
    prov_name = _llm_provider_of(resolved_model)
    if _provider_needs_api_key(resolved_model) and not api_key:
        raise RuntimeError(
            f"Vision reread requires {prov_name.upper()}_API_KEY in .env (or an API key in Settings) for '{resolved_model}'."
        )

    try:
        text, _ = _recognize_with_llm(image_png, api_key, resolved_model)
        label_prefix = "Gemini Vision" if prov_name == "gemini" else f"{prov_name.title()} Vision"
        return text, f"{label_prefix} · {resolved_model}", attempts
    except Exception as exc:
        attempts.append(f"{prov_name}: {exc}")
        raise RuntimeError(attempts[-1]) from exc


@app.get("/api/config")
async def get_config() -> JSONResponse:
    # Never return secrets; expose active provider/model & LiteLLM availability for the frontend.
    configured = _configured_llm_providers()
    ollama_ok, ollama_models = _probe_ollama()
    active_provider = _llm_provider_of(DEFAULT_LLM_MODEL)
    any_configured = bool(configured) or bool(LLM_API_KEY)
    return JSONResponse(
        {
            "aiProvider": active_provider,
            "aiConfigured": any_configured,
            "aiModel": DEFAULT_LLM_MODEL,
            "litellmInstalled": _HAS_LITELLM,
            "camelToolsInstalled": _has_camel_tools_pkg(),
            "ollamaReachable": ollama_ok,
            "ollamaModels": ollama_models,
            "configuredProviders": configured,
            "serverModelExplicit": SERVER_MODEL_EXPLICIT,
            "openaiConfigured": bool(OPENAI_API_KEY),
            "openaiModel": DEFAULT_LLM_MODEL,
            "geminiConfigured": any_configured,
            "geminiModel": DEFAULT_LLM_MODEL,
            "authRequired": auth_verifier.require_auth,
            "cloudSyncEnabled": True,
            "r2Enabled": pdf_blob_storage.r2_enabled,
            "supabaseUrl": auth_verifier.supabase_url,
            "supabasePublishableKey": auth_verifier.supabase_publishable_key,
        },
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/openai/generate")
@app.post("/api/ai/generate")
@app.post("/api/gemini/generate")
async def gemini_generate(
    request: GeminiGenerateRequest,
    tag: str = "",
    book_hash: str = "",
    page: int = 0,
) -> JSONResponse:
    model = _resolve_llm_model(request.model)
    if not ALLOWED_LLM_MODEL_RE.match(model):
        raise HTTPException(status_code=400, detail="Invalid AI model name.")
    api_key = _resolve_provider_api_key(model, request.api_key)
    prov = _llm_provider_of(model)
    if _provider_needs_api_key(model) and not api_key:
        raise HTTPException(
            status_code=503,
            detail=f"{prov.upper()}_API_KEY is not configured. Add {prov.upper()}_API_KEY to .env or captionreader.env, or pick another configured model in Settings.",
        )
    messages = request.messages if request.messages else _convert_contents_to_openai_messages(request.contents)
    if not messages:
        raise HTTPException(status_code=400, detail="AI request contents cannot be empty.")

    try:
        if _is_translategemma_model(model) and request.meta and request.meta.get("task") in {"word", "sentence", "preload"}:
            result = await asyncio.to_thread(
                _call_translategemma_hybrid,
                resolved_model=model,
                api_key=api_key,
                meta=request.meta,
                timeout=180.0,
                telemetry_tag=tag,
                book_hash=book_hash,
                page_number=page,
            )
        else:
            result = await asyncio.to_thread(
                _call_llm_chat,
                api_key=api_key,
                model=model,
                messages=messages,
                generation_config=request.generation_config or {},
                timeout=180.0,
                telemetry_tag=tag,
                book_hash=book_hash,
                page_number=page,
            )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI request ({model}) failed: {exc}") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "renderer": "PyMuPDF",
        "rendererVersion": getattr(fitz, "VersionBind", "unknown"),
        "wordSelection": "cached page OCR word polygons",
        "lowConfidenceRereader": "LiteLLM Vision exact polygon crop",
    }


@app.get("/api/ocr/providers/status")
async def ocr_providers_status() -> dict[str, Any]:
    return await asyncio.to_thread(page_ocr_service.status)


@app.post("/api/pdf/open")
async def open_pdf(pdf: UploadFile = File(...)) -> JSONResponse:
    original_name = Path(pdf.filename or "document.pdf").name
    if not original_name.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Please select a PDF file.")

    session_id = uuid.uuid4().hex
    session_dir = SESSION_ROOT / session_id
    session_dir.mkdir(parents=True, exist_ok=False)
    pdf_path = session_dir / "document.pdf"
    cache_dir = session_dir / "pages"
    cache_dir.mkdir()

    try:
        digest = hashlib.sha256()
        with pdf_path.open("wb") as destination:
            while chunk := await pdf.read(UPLOAD_CHUNK_SIZE):
                digest.update(chunk)
                destination.write(chunk)
        await pdf.close()
        pdf_hash = digest.hexdigest()
        page_sizes, title = await asyncio.to_thread(_inspect_pdf, pdf_path)
    except ValueError as exc:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"The PDF could not be prepared: {exc}") from exc

    session = PdfSession(
        session_id=session_id,
        pdf_path=pdf_path,
        cache_dir=cache_dir,
        filename=original_name,
        page_sizes=page_sizes,
        title=title,
        pdf_hash=pdf_hash,
    )
    with _sessions_lock:
        _sessions[session_id] = session
    try:
        await asyncio.to_thread(
            page_ocr_service.record_pdf_metadata,
            pdf_hash,
            original_name,
            title,
            len(page_sizes),
        )
    except Exception:
        pass

    if PERSIST_UPLOADED_PDFS:
        try:
            dest_pdf, storage_key = await asyncio.to_thread(pdf_blob_storage.save_pdf, pdf_hash, pdf_path)
            await asyncio.to_thread(
                library_store.register_pdf,
                pdf_hash=pdf_hash,
                filename=original_name,
                title=title,
                page_count=len(page_sizes),
                size_bytes=dest_pdf.stat().st_size,
                storage_key=storage_key,
            )
        except Exception:
            pass

    return JSONResponse(
        {
            "sessionId": session_id,
            "filename": original_name,
            "title": title,
            "pdfHash": pdf_hash,
            "pageCount": len(page_sizes),
            "pageSizes": page_sizes,
            "renderBackend": "PyMuPDF",
            "persisted": PERSIST_UPLOADED_PDFS,
        },
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/pdf/open-stored/{pdf_hash}")
async def open_stored_pdf(pdf_hash: str, filename: str = "") -> JSONResponse:
    """Open an already-persisted PDF directly from VPS disk / Cloudflare R2 without re-uploading."""
    clean_hash = str(pdf_hash or "").strip()
    try:
        stored_path = await asyncio.to_thread(pdf_blob_storage.ensure_local, clean_hash)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if stored_path is None or not stored_path.is_file():
        raise HTTPException(status_code=404, detail="Stored PDF not found on server.")

    session_id = uuid.uuid4().hex
    session_dir = SESSION_ROOT / session_id
    cache_dir = session_dir / "pages"
    cache_dir.mkdir(parents=True, exist_ok=False)
    try:
        page_sizes, title = await asyncio.to_thread(_inspect_pdf, stored_path)
    except Exception as exc:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=f"Could not inspect stored PDF: {exc}") from exc

    resolved_name = Path(filename or f"{clean_hash[:12]}.pdf").name
    session = PdfSession(
        session_id=session_id,
        pdf_path=stored_path,
        cache_dir=cache_dir,
        filename=resolved_name,
        page_sizes=page_sizes,
        title=title,
        pdf_hash=clean_hash,
    )
    with _sessions_lock:
        _sessions[session_id] = session

    return JSONResponse(
        {
            "sessionId": session_id,
            "filename": resolved_name,
            "title": title,
            "pdfHash": clean_hash,
            "pageCount": len(page_sizes),
            "pageSizes": page_sizes,
            "renderBackend": "PyMuPDF",
            "persisted": True,
        },
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/pdf/{session_id}/page/{page_number}")
async def render_page(session_id: str, page_number: int, scale: float = 1.0) -> Response:
    session = _get_session(session_id)
    safe_scale = min(MAX_RENDER_SCALE, max(MIN_RENDER_SCALE, float(scale)))
    try:
        image, media_type = await asyncio.to_thread(_render_page, session, page_number, safe_scale)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Page {page_number} could not be rendered: {exc}") from exc
    return Response(
        content=image,
        media_type=media_type,
        headers={
            "Cache-Control": "private, max-age=3600",
            "X-CaptionReader-Render-Scale": str(round(safe_scale, 3)),
        },
    )



HEADING_RE = re.compile(
    r"^(?:باب|فصل|مبحث|مطلب|تمهيد|مقدمة|خاتمة|الجزء|القسم|Chapter|Part|Section|Unit|Lesson)\b[^\n]{0,90}$",
    re.IGNORECASE | re.MULTILINE,
)

@app.get("/api/pdf/{session_id}/headings")
async def pdf_headings(session_id: str) -> JSONResponse:
    session = _get_session(session_id)
    try:
        def _scan_headings() -> list[dict[str, Any]]:
            items: list[dict[str, Any]] = []
            seen: set[tuple[int, str]] = set()
            with fitz.open(session.pdf_path) as document:
                max_pages = min(document.page_count, 400)
                for page_idx in range(max_pages):
                    page_num = page_idx + 1
                    page = document.load_page(page_idx)
                    text = page.get_text("text") or ""
                    for line in text.splitlines():
                        cleaned = " ".join(line.split()).strip()
                        if len(cleaned) < 3 or len(cleaned) > 95:
                            continue
                        if HEADING_RE.match(cleaned):
                            key = (page_num, cleaned)
                            if key not in seen:
                                seen.add(key)
                                items.append({"level": 1, "title": cleaned, "page": page_num})
                                if len(items) >= 120:
                                    return items
            return items
        items = await asyncio.to_thread(_scan_headings)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not detect PDF headings: {exc}") from exc
    return JSONResponse({"items": items}, headers={"Cache-Control": "no-store"})

@app.get("/api/pdf/{session_id}/toc")
async def pdf_toc(session_id: str) -> JSONResponse:
    session = _get_session(session_id)
    try:
        def _extract_toc() -> list[dict[str, Any]]:
            with fitz.open(session.pdf_path) as document:
                raw_toc = document.get_toc(simple=True) or []
                items: list[dict[str, Any]] = []
                for entry in raw_toc:
                    if len(entry) >= 3:
                        level = int(entry[0] or 1)
                        title = str(entry[1] or "").strip()
                        page_num = max(1, int(entry[2] or 1))
                        if title:
                            items.append({"level": level, "title": title, "page": page_num})
                return items
        items = await asyncio.to_thread(_extract_toc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Could not read PDF sections: {exc}") from exc
    return JSONResponse({"items": items}, headers={"Cache-Control": "no-store"})

@app.get("/api/pdf/{session_id}/page/{page_number}/text")
async def page_text(session_id: str, page_number: int) -> JSONResponse:
    session = _get_session(session_id)
    try:
        result = await asyncio.to_thread(_extract_page_text, session, page_number)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Text for page {page_number} could not be extracted: {exc}") from exc
    return JSONResponse(result, headers={"Cache-Control": "private, max-age=3600"})


@app.post("/api/pdf/{session_id}/page/{page_number}/word-map")
async def page_word_map(
    session_id: str,
    page_number: int,
    request: PageWordMapRequest,
) -> JSONResponse:
    session = _get_session(session_id)
    render_scale = request.render_scale or page_ocr_service.default_render_scale
    render_scale = min(MAX_RENDER_SCALE, max(1.5, float(render_scale)))
    try:
        page_image = await asyncio.to_thread(_render_page_array, session, page_number, render_scale)
        image_height, image_width = page_image.shape[:2]
        image_png = await asyncio.to_thread(_encode_png, page_image)
        result = await asyncio.to_thread(
            page_ocr_service.map_page,
            pdf_hash=session.pdf_hash,
            page_number=page_number,
            image_bytes=image_png,
            image_width=image_width,
            image_height=image_height,
            provider=request.provider,
            language_hints=request.language_hints,
            render_scale=render_scale,
            force=request.force,
            merge_arabic_fragments=request.merge_arabic_fragments,
            reuse_existing=request.reuse_existing,
        )
    except HTTPException:
        raise
    except PageOcrMonthlyLimitExceeded as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except PageOcrProviderUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "message": str(exc),
                "kind": "provider-not-configured",
                "fallback": "tap-ocr",
            },
        ) from exc
    except PageOcrError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Page OCR failed: {exc}") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.post("/api/pdf/{session_id}/page/{page_number}/reread-word")
async def reread_word(
    session_id: str,
    page_number: int,
    request: WordRereadRequest,
) -> JSONResponse:
    session = _get_session(session_id)
    if request.provider.strip().lower() == "tesseract":
        raise HTTPException(
            status_code=400,
            detail="Browser Tesseract rereading must run in the browser, not through the local backend.",
        )
    try:
        page_image = await asyncio.to_thread(_render_page_array, session, page_number, MAX_RENDER_SCALE)
        image_height, image_width = page_image.shape[:2]
        crop, box = await asyncio.to_thread(
            _crop_page_bbox_ratio,
            page_image,
            request.bbox_ratio,
            request.padding_ratio,
        )
        crop_png = await asyncio.to_thread(_encode_png, crop)
        if request.provider.strip().lower() == "gemini-browser":
            x0, y0, x1, y1 = box
            return JSONResponse(
                {
                    "imageBase64": base64.b64encode(crop_png).decode("ascii"),
                    "provider": "Gemini Vision · browser key",
                    "page": page_number,
                    "bboxRatio": {
                        "x0": x0 / image_width,
                        "y0": y0 / image_height,
                        "x1": x1 / image_width,
                        "y1": y1 / image_height,
                    },
                },
                headers={"Cache-Control": "no-store"},
            )
        ocr_request = OcrWordRequest(
            x_ratio=(request.bbox_ratio.x0 + request.bbox_ratio.x1) / 2,
            y_ratio=(request.bbox_ratio.y0 + request.bbox_ratio.y1) / 2,
            provider=request.provider,
            gemini_api_key=request.gemini_api_key,
            gemini_model=request.gemini_model,
        )
        text, used_provider, attempts = await asyncio.to_thread(_recognize_word_crop, crop_png, ocr_request)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    x0, y0, x1, y1 = box
    return JSONResponse(
        {
            "text": text,
            "provider": used_provider,
            "page": page_number,
            "bboxRatio": {
                "x0": x0 / image_width,
                "y0": y0 / image_height,
                "x1": x1 / image_width,
                "y1": y1 / image_height,
            },
            "attempts": attempts,
        },
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/pdf/{session_id}/page/{page_number}/ocr-word")
async def ocr_word(session_id: str, page_number: int, request: OcrWordRequest) -> JSONResponse:
    session = _get_session(session_id)
    provider = request.provider.strip().lower()
    cell_x = int(request.x_ratio * 200)
    cell_y = int(request.y_ratio * 250)
    cache_key = ":".join(
        [
            session_id,
            str(page_number),
            str(cell_x),
            str(cell_y),
            provider,
            request.gemini_model if provider in {"smart", "gemini", "openai"} else "",
        ]
    )
    with _ocr_cache_lock:
        cached = _ocr_cache.get(cache_key)
    if cached:
        return JSONResponse(cached, headers={"Cache-Control": "no-store", "X-CaptionReader-OCR-Cache": "hit"})

    try:
        page_image = await asyncio.to_thread(_render_page_array, session, page_number, MAX_RENDER_SCALE)
        page_height, page_width = page_image.shape[:2]
        tap_x = request.x_ratio * page_width
        tap_y = request.y_ratio * page_height
        crop, box, diagnostics = await asyncio.to_thread(_isolate_tapped_word, page_image, tap_x, tap_y)
        crop_png = await asyncio.to_thread(_encode_png, crop)
        if provider == "gemini-browser":
            x0, y0, x1, y1 = box
            result = {
                "imageBase64": base64.b64encode(crop_png).decode("ascii"),
                "provider": "Gemini Vision · browser key",
                "page": page_number,
                "bboxRatio": {
                    "x0": x0 / page_width,
                    "y0": y0 / page_height,
                    "x1": x1 / page_width,
                    "y1": y1 / page_height,
                },
                "diagnostics": diagnostics,
                "attempts": [],
            }
            with _ocr_cache_lock:
                _ocr_cache[cache_key] = result
            return JSONResponse(result, headers={"Cache-Control": "no-store", "X-CaptionReader-OCR-Cache": "miss"})
        text, used_provider, attempts = await asyncio.to_thread(_recognize_word_crop, crop_png, request)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "message": str(exc),
                "fallback": "tesseract",
                "setup": "Add OPENAI_API_KEY in .env or enter an API key in Vocabulary settings.",
            },
        ) from exc

    x0, y0, x1, y1 = box
    result = {
        "text": text,
        "provider": used_provider,
        "page": page_number,
        "bboxRatio": {
            "x0": x0 / page_width,
            "y0": y0 / page_height,
            "x1": x1 / page_width,
            "y1": y1 / page_height,
        },
        "diagnostics": diagnostics,
        "attempts": attempts,
    }
    with _ocr_cache_lock:
        _ocr_cache[cache_key] = result
    return JSONResponse(result, headers={"Cache-Control": "no-store", "X-CaptionReader-OCR-Cache": "miss"})



@app.post("/api/ocr/page-image")
async def page_image_word_map(
    image: UploadFile = File(...),
    pdf_hash: str = Form(...),
    page_number: int = Form(...),
    provider: str = Form("auto"),
    language_hints: str = Form('["ar","en"]'),
    render_scale: float = Form(3.0),
    force: bool = Form(False),
    merge_arabic_fragments: bool = Form(True),
    reuse_existing: bool = Form(False),
) -> JSONResponse:
    """OCR a rendered page image without uploading the original PDF.

    This endpoint is the mobile-safe path: PDF.js renders the page on-device and sends only
    the current page image to the configured OCR provider. Results use the same normalized
    polygons and persistent cache as desktop page OCR.
    """

    image_bytes = await image.read()
    await image.close()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="The page image was empty.")
    if len(image_bytes) > 30 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="The rendered page image exceeds 30 MB.")

    encoded = np.frombuffer(image_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if decoded is None:
        raise HTTPException(status_code=400, detail="The uploaded page image could not be decoded.")
    image_height, image_width = decoded.shape[:2]

    try:
        parsed_hints = json.loads(language_hints)
        if not isinstance(parsed_hints, list):
            raise ValueError
        hints = [str(value).strip() for value in parsed_hints if str(value).strip()]
    except Exception:
        hints = [value.strip() for value in language_hints.split(",") if value.strip()]
    if not hints:
        hints = ["ar", "en"]

    safe_hash = re.sub(r"[^a-fA-F0-9_-]", "", str(pdf_hash))[:128]
    if not safe_hash:
        raise HTTPException(status_code=400, detail="A stable PDF hash is required.")

    try:
        result = await asyncio.to_thread(
            page_ocr_service.map_page,
            pdf_hash=safe_hash,
            page_number=max(1, int(page_number)),
            image_bytes=image_bytes,
            image_width=image_width,
            image_height=image_height,
            provider=provider,
            language_hints=hints,
            render_scale=min(MAX_RENDER_SCALE, max(1.5, float(render_scale))),
            force=bool(force),
            merge_arabic_fragments=bool(merge_arabic_fragments),
            reuse_existing=bool(reuse_existing),
        )
    except PageOcrMonthlyLimitExceeded as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except PageOcrProviderUnavailable as exc:
        raise HTTPException(status_code=503, detail={"message": str(exc), "kind": "provider-not-configured"}) from exc
    except PageOcrError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.post("/api/ocr/reread-image")
async def reread_uploaded_word_image(
    image: UploadFile = File(...),
    provider: str = Form("smart"),
    gemini_api_key: str | None = Form(None),
    gemini_model: str = Form(DEFAULT_GEMINI_MODEL),
) -> JSONResponse:
    """Reread an exact word crop supplied by a mobile or browser client."""

    image_bytes = await image.read()
    await image.close()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="The word image was empty.")
    if len(image_bytes) > 6 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="The word image exceeds 6 MB.")
    request = OcrWordRequest(
        x_ratio=0.5,
        y_ratio=0.5,
        provider=provider,
        gemini_api_key=gemini_api_key,
        gemini_model=gemini_model,
    )
    try:
        text, used_provider, attempts = await asyncio.to_thread(_recognize_word_crop, image_bytes, request)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return JSONResponse(
        {"text": text, "provider": used_provider, "attempts": attempts},
        headers={"Cache-Control": "no-store"},
    )

@app.delete("/api/pdf/{session_id}")
async def close_pdf(session_id: str) -> dict[str, bool]:
    with _sessions_lock:
        session = _sessions.pop(session_id, None)
    if session:
        session_dir = SESSION_ROOT / session.session_id
        if session_dir.exists():
            shutil.rmtree(session_dir, ignore_errors=True)
    with _ocr_cache_lock:
        stale = [key for key in _ocr_cache if key.startswith(f"{session_id}:")]
        for key in stale:
            _ocr_cache.pop(key, None)
    return {"ok": True}



@app.get("/api/admin/cache/summary")
async def admin_cache_summary() -> JSONResponse:
    with _sessions_lock:
        session_meta = {
            s.pdf_hash: {
                "filename": s.filename,
                "title": s.title,
                "pageCount": len(s.page_sizes),
            }
            for s in _sessions.values()
        }
        active_sessions = [
            {
                "sessionId": s.session_id,
                "filename": s.filename,
                "title": s.title,
                "pdfHash": s.pdf_hash,
                "pageCount": len(s.page_sizes),
            }
            for s in _sessions.values()
        ]
    with _AI_RESPONSE_CACHE_LOCK:
        ai_mem_count = len(_AI_RESPONSE_CACHE)
    with _ocr_cache_lock:
        tap_ocr_mem_count = len(_ocr_cache)

    summary = await asyncio.to_thread(page_ocr_service.list_cache_directory, session_meta)
    summary["activeSessions"] = active_sessions
    summary["memoryCaches"] = {
        "aiResponses": ai_mem_count,
        "tapOcrCrops": tap_ocr_mem_count,
    }
    return JSONResponse(summary, headers={"Cache-Control": "no-store"})


@app.get("/api/admin/cache/page")
async def admin_cache_page(
    pdf_hash: str,
    page_number: int,
    provider: str | None = None,
    provider_version: str | None = None,
    render_scale: float | None = None,
) -> JSONResponse:
    detail = await asyncio.to_thread(
        page_ocr_service.get_cached_page_detail,
        pdf_hash=pdf_hash,
        page_number=page_number,
        provider=provider,
        provider_version=provider_version,
        render_scale=render_scale,
    )
    if detail is None:
        raise HTTPException(status_code=404, detail="Cached OCR page was not found.")
    return JSONResponse(detail, headers={"Cache-Control": "no-store"})


@app.get("/api/admin/cache/search")
async def admin_cache_search(q: str = "", limit: int = 80) -> JSONResponse:
    clean_q = str(q or "").strip()
    if not clean_q:
        return JSONResponse({"ok": True, "query": "", "results": []}, headers={"Cache-Control": "no-store"})
    results = await asyncio.to_thread(page_ocr_service.search_cache, clean_q, min(200, max(1, int(limit))))
    return JSONResponse({"ok": True, "query": clean_q, "results": results}, headers={"Cache-Control": "no-store"})


@app.delete("/api/admin/cache/page")
async def admin_cache_delete_page(
    pdf_hash: str,
    page_number: int,
    provider: str | None = None,
    provider_version: str | None = None,
    render_scale: float | None = None,
) -> JSONResponse:
    deleted = await asyncio.to_thread(
        page_ocr_service.delete_cached_page,
        pdf_hash=pdf_hash,
        page_number=page_number,
        provider=provider,
        provider_version=provider_version,
        render_scale=render_scale,
    )
    return JSONResponse({"ok": True, "deleted": deleted}, headers={"Cache-Control": "no-store"})


@app.delete("/api/admin/cache/pdf/{pdf_hash}")
async def admin_cache_delete_pdf(pdf_hash: str) -> JSONResponse:
    deleted = await asyncio.to_thread(page_ocr_service.delete_cached_pdf, pdf_hash)
    return JSONResponse({"ok": True, "deleted": deleted}, headers={"Cache-Control": "no-store"})

@app.put("/api/admin/cache/page")
async def admin_cache_update_page(request: UpdateCachedPageRequest) -> JSONResponse:
    updated = await asyncio.to_thread(
        page_ocr_service.update_cached_page_words,
        pdf_hash=request.pdf_hash,
        page_number=request.page_number,
        words=request.words,
        provider=request.provider,
        provider_version=request.provider_version,
        render_scale=request.render_scale,
        page_text=request.page_text,
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Cached OCR page was not found for update.")
    return JSONResponse(updated, headers={"Cache-Control": "no-store"})


@app.post("/api/admin/cache/pdf/{pdf_hash}/replace")
async def admin_cache_bulk_replace(pdf_hash: str, request: BulkReplaceWordRequest) -> JSONResponse:
    result = await asyncio.to_thread(
        page_ocr_service.bulk_replace_word_in_pdf,
        pdf_hash=pdf_hash,
        find_text=request.find_text,
        replace_text=request.replace_text,
        exact_match=request.exact_match,
    )
    return JSONResponse({"ok": True, **result}, headers={"Cache-Control": "no-store"})


@app.get("/api/admin/analytics")
async def admin_analytics(days: int = 30) -> JSONResponse:
    with _sessions_lock:
        session_meta = {
            s.pdf_hash: {
                "filename": s.filename,
                "title": s.title,
                "pageCount": len(s.page_sizes),
            }
            for s in _sessions.values()
        }
    with _AI_RESPONSE_CACHE_LOCK:
        ai_mem_count = len(_AI_RESPONSE_CACHE)
    with _ocr_cache_lock:
        tap_ocr_mem_count = len(_ocr_cache)

    safe_days = 0 if int(days) <= 0 else min(365, max(1, int(days)))
    data = await asyncio.to_thread(
        page_ocr_service.get_analytics_summary,
        days=safe_days,
        session_meta=session_meta,
    )
    data["memoryCaches"] = {
        "aiResponses": ai_mem_count,
        "tapOcrCrops": tap_ocr_mem_count,
    }
    return JSONResponse(data, headers={"Cache-Control": "no-store"})


@app.post("/api/admin/telemetry/client")
async def record_client_telemetry(request: ClientTelemetryBatchRequest) -> JSONResponse:
    saved = await asyncio.to_thread(page_ocr_service.record_telemetry_batch, request.events)
    return JSONResponse({"ok": True, "recorded": saved}, headers={"Cache-Control": "no-store"})


@app.delete("/api/admin/analytics")
async def admin_clear_analytics() -> JSONResponse:
    deleted = await asyncio.to_thread(page_ocr_service.clear_telemetry)
    return JSONResponse({"ok": True, "deleted": deleted}, headers={"Cache-Control": "no-store"})

@app.get("/api/admin/cache/pdf/{pdf_hash}/pages")
async def admin_cache_pdf_pages(pdf_hash: str) -> JSONResponse:
    data = await asyncio.to_thread(page_ocr_service.get_all_cached_pages_for_pdf, pdf_hash)
    return JSONResponse({"ok": True, **data}, headers={"Cache-Control": "no-store"})


@app.post("/api/admin/pack/export")
async def admin_export_offline_pack(
    pdf: UploadFile | None = File(None),
    srt: UploadFile | None = File(None),
    vocabulary_file: UploadFile | None = File(None),
    bundles_file: UploadFile | None = File(None),
    pdf_hash: str = Form(""),
    title: str = Form(""),
    pdf_name: str = Form(""),
    target_language: str = Form("English"),
    vocabulary_json: str = Form(""),
    bundles_json: str = Form(""),
) -> Response:
    """Build a self-contained, compressed .mutalaah offline book pack (ZIP archive).

    Combines the PDF, all cached SQLite OCR word maps, and browser IndexedDB glossaries/tashkil
    so any desktop or low-end mobile device can read the book 100% offline with zero OCR or API keys.
    """
    pdf_bytes = b""
    resolved_name = Path(pdf_name or (pdf.filename if pdf else "") or "book.pdf").name
    if pdf is not None:
        pdf_bytes = await pdf.read()
        await pdf.close()

    # Fallback: if client did not hold the PDF blob in IndexedDB, check active backend sessions by hash
    clean_hash = str(pdf_hash or "").strip()
    if not pdf_bytes and clean_hash:
        with _sessions_lock:
            matched_session = next((s for s in _sessions.values() if s.pdf_hash == clean_hash), None)
        if matched_session and matched_session.pdf_path.is_file():
            pdf_bytes = await asyncio.to_thread(matched_session.pdf_path.read_bytes)
            if not pdf_name:
                resolved_name = matched_session.filename

    if not pdf_bytes:
        raise HTTPException(
            status_code=400,
            detail="PDF file is required to build an offline pack. Open the book in the reader or pick the PDF file.",
        )

    pdf_sha256 = hashlib.sha256(pdf_bytes).hexdigest()
    lookup_hash = clean_hash or pdf_sha256

    srt_bytes = b""
    if srt is not None:
        srt_bytes = await srt.read()
        await srt.close()

    raw_vocab_text = vocabulary_json
    if vocabulary_file is not None:
        raw_vocab_bytes = await vocabulary_file.read()
        await vocabulary_file.close()
        if raw_vocab_bytes:
            raw_vocab_text = raw_vocab_bytes.decode("utf-8", errors="replace")

    raw_bundles_text = bundles_json
    if bundles_file is not None:
        raw_bundles_bytes = await bundles_file.read()
        await bundles_file.close()
        if raw_bundles_bytes:
            raw_bundles_text = raw_bundles_bytes.decode("utf-8", errors="replace")

    try:
        vocabulary = json.loads(raw_vocab_text) if raw_vocab_text else []
        if not isinstance(vocabulary, list):
            vocabulary = []
    except Exception:
        vocabulary = []

    try:
        bundles = json.loads(raw_bundles_text) if raw_bundles_text else []
        if not isinstance(bundles, list):
            bundles = []
    except Exception:
        bundles = []

    def _build_pack_zip() -> tuple[bytes, dict[str, Any]]:
        try:
            with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
                actual_page_count = int(doc.page_count)
                doc_title = str(doc.metadata.get("title") or "").strip()
        except Exception as exc:
            raise ValueError(f"Could not inspect PDF for offline pack: {exc}") from exc

        ocr_bundle = page_ocr_service.get_all_cached_pages_for_pdf(lookup_hash)
        if not ocr_bundle["pages"] and lookup_hash != pdf_sha256:
            ocr_bundle = page_ocr_service.get_all_cached_pages_for_pdf(pdf_sha256)

        pages_dict = ocr_bundle.get("pages") or {}
        final_title = (
            str(title or "").strip()
            or str(ocr_bundle.get("title") or "").strip()
            or doc_title
            or resolved_name.removesuffix(".pdf")
            or "Mutalaah Book"
        )
        final_pdf_name = resolved_name if resolved_name.lower().endswith(".pdf") else f"{resolved_name}.pdf"

        glossary_pages_count = sum(
            1 for b in bundles
            if isinstance(b, dict) and (b.get("kind") == "glossary" or str(b.get("id") or "").startswith("glossary:"))
        )

        manifest = {
            "format": "mutalaah-offline-pack-v1",
            "version": 1,
            "title": final_title,
            "pdfName": final_pdf_name,
            "pdfSha256": pdf_sha256,
            "sourcePdfHash": lookup_hash,
            "pageCount": actual_page_count,
            "cachedOcrPages": len(pages_dict),
            "cachedGlossaryPages": glossary_pages_count,
            "vocabularyCount": len(vocabulary),
            "partial": len(pages_dict) < actual_page_count,
            "targetLanguage": str(target_language or "English").strip(),
            "createdAt": page_ocr_service._utc_timestamp(),
        }

        out_buf = io.BytesIO()
        with zipfile.ZipFile(out_buf, mode="w") as zf:
            # Store PDF uncompressed (already compressed internally) for speed & low mobile RAM
            zf.writestr("book.pdf", pdf_bytes, compress_type=zipfile.ZIP_STORED)
            # Compress JSON payloads heavily with DEFLATE (typically 5x-7x smaller)
            zf.writestr(
                "manifest.json",
                json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                compress_type=zipfile.ZIP_DEFLATED,
                compresslevel=6,
            )
            zf.writestr(
                "pages.json",
                json.dumps(pages_dict, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                compress_type=zipfile.ZIP_DEFLATED,
                compresslevel=6,
            )
            zf.writestr(
                "vocabulary.json",
                json.dumps(vocabulary, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                compress_type=zipfile.ZIP_DEFLATED,
                compresslevel=6,
            )
            if bundles:
                zf.writestr(
                    "bundles.json",
                    json.dumps(bundles, ensure_ascii=False, separators=(",", ":")).encode("utf-8"),
                    compress_type=zipfile.ZIP_DEFLATED,
                    compresslevel=6,
                )
            if srt_bytes:
                zf.writestr(
                    "lesson.srt",
                    srt_bytes,
                    compress_type=zipfile.ZIP_DEFLATED,
                    compresslevel=6,
                )

        return out_buf.getvalue(), manifest

    try:
        zip_bytes, manifest = await asyncio.to_thread(_build_pack_zip)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Offline pack export failed: {exc}") from exc

    safe_ascii = re.sub(r"[^A-Za-z0-9._-]+", "_", manifest["title"]).strip("_") or "mutalaah-book"
    utf8_name = quote(f"{manifest['title']}.mutalaah")
    return Response(
        content=zip_bytes,
        media_type="application/octet-stream",
        headers={
            "Cache-Control": "no-store",
            'Content-Disposition': f'attachment; filename="{safe_ascii}.mutalaah"; filename*=UTF-8\'\'{utf8_name}',
            "X-Mutalaah-Pack-Pages": str(manifest["cachedOcrPages"]),
            "X-Mutalaah-Pack-Vocab": str(manifest["vocabularyCount"]),
            "X-Mutalaah-Pack-Total-Pages": str(manifest["pageCount"]),
        },
    )




app.include_router(
    create_library_router(
        auth=auth_verifier,
        store=library_store,
        inspect_pdf_fn=_inspect_pdf,
        record_ocr_meta_fn=page_ocr_service.record_pdf_metadata,
    )
)

# Static files are optional. Tauri and Capacitor normally serve the frontend themselves.
FRONTEND_DIR = Path(os.environ.get("MUTALAAH_FRONTEND_DIR") or APP_DIR).expanduser().resolve()


@app.get("/feed")
@app.get("/feed/")
async def serve_cache_directory_page() -> Response:
    feed_file = FRONTEND_DIR / "feed.html"
    if not feed_file.is_file():
        raise HTTPException(
            status_code=404,
            detail="feed.html was not found in the frontend directory.",
        )
    return FileResponse(feed_file, media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})


@app.get("/ocr-studio")
@app.get("/ocr-studio/")
async def serve_ocr_correction_studio_page() -> Response:
    studio_file = FRONTEND_DIR / "ocr-studio.html"
    if not studio_file.is_file():
        raise HTTPException(
            status_code=404,
            detail="ocr-studio.html was not found in the frontend directory.",
        )
    return FileResponse(studio_file, media_type="text/html; charset=utf-8", headers={"Cache-Control": "no-store"})


if os.environ.get("MUTALAAH_API_ONLY", "0") != "1" and (FRONTEND_DIR / "index.html").is_file():
    app.mount("/", SafeStaticFiles(directory=FRONTEND_DIR, html=True), name="mutalaah")


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser(description="Mutalaah local OCR and PDF service")
    parser.add_argument("--host", default=os.environ.get("MUTALAAH_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("CAPTIONREADER_PORT", "9000")))
    parser.add_argument("--api-only", action="store_true")
    args = parser.parse_args()
    if args.api_only:
        os.environ["MUTALAAH_API_ONLY"] = "1"
    uvicorn.run(app, host=args.host or "127.0.0.1", port=args.port, log_level="info")
