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
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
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

OPENAI_API_KEY = (
    os.environ.get("OPENAI_API_KEY")
    or os.environ.get("CAPTIONREADER_OPENAI_API_KEY")
    or ""
).strip()
OPENAI_CHAT_URL = (
    os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    + "/chat/completions"
)
DEFAULT_OPENAI_MODEL = "gpt-4.1-mini"
# Legacy aliases kept so existing imports/references continue to work seamlessly.
GEMINI_API_KEY = OPENAI_API_KEY
DEFAULT_GEMINI_MODEL = DEFAULT_OPENAI_MODEL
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
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

page_ocr_service = PageOcrService(DATA_DIR / "ocr_cache.sqlite3")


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

    if payload is not None and url.lower().startswith("https://api.openai.com/"):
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


def _resolve_openai_model(_model: str | None) -> str:
    return DEFAULT_OPENAI_MODEL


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


def _call_openai_chat(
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
    resolved_model = _resolve_openai_model(model)
    reasoning = _is_reasoning_model(resolved_model)
    norm_tag, norm_page = _parse_ai_tag(telemetry_tag, page_number)
    payload: dict[str, Any] = {
        "model": resolved_model,
        "messages": messages,
    }
    max_tokens = (
        cfg.get("max_completion_tokens")
        or cfg.get("maxOutputTokens")
        or cfg.get("max_tokens")
    )
    payload["temperature"] = 1
    if reasoning:
        lower_m = resolved_model.lower()
        req_effort = str(cfg.get("reasoningEffort") or cfg.get("reasoning_effort") or "minimal").strip().lower()
        if lower_m.startswith(("o1", "o3", "o4")) and req_effort == "minimal":
            req_effort = "low"
        if not lower_m.startswith(("gpt-5-pro", "gpt-5-chat")):
            payload["reasoning_effort"] = req_effort
        if max_tokens is not None:
            payload["max_completion_tokens"] = max(int(max_tokens), 500)
    else:
        if max_tokens is not None:
            payload["max_completion_tokens"] = int(max_tokens)
    if cfg.get("responseMimeType") == "application/json" or cfg.get("response_format"):
        payload["response_format"] = cfg.get("response_format") or {"type": "json_object"}

    cache_key = hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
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
        response = _request_json(
            OPENAI_CHAT_URL,
            payload,
            headers={"Authorization": f"Bearer {api_key}"},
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

    latency_ms = int((time.perf_counter() - t0) * 1000)
    text = _extract_openai_text(response)
    usage = response.get("usage") if isinstance(response.get("usage"), dict) else {}
    in_tokens = int(usage.get("prompt_tokens") or 0)
    out_tokens = int(usage.get("completion_tokens") or 0)
    prompt_details = usage.get("prompt_tokens_details") if isinstance(usage.get("prompt_tokens_details"), dict) else {}
    cached_tokens = int(prompt_details.get("cached_tokens") or 0)
    used_model = str(response.get("model") or payload["model"])
    cost_usd = page_ocr_service.estimate_ai_cost_usd(used_model, in_tokens, cached_tokens, out_tokens)
    page_ocr_service.record_telemetry_event(
        event_type="ai",
        tag=norm_tag,
        model=used_model,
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

    result = {
        "candidates": [{"content": {"parts": [{"text": text}]}}],
        "choices": response.get("choices", []),
        "model": used_model,
        "text": text,
        "usage": {
            "promptTokens": in_tokens,
            "cachedTokens": cached_tokens,
            "completionTokens": out_tokens,
            "costUsd": cost_usd,
            "latencyMs": latency_ms,
        },
    }
    if text:
        with _AI_RESPONSE_CACHE_LOCK:
            if len(_AI_RESPONSE_CACHE) >= _AI_RESPONSE_CACHE_MAX:
                _AI_RESPONSE_CACHE.pop(next(iter(_AI_RESPONSE_CACHE)))
            _AI_RESPONSE_CACHE[cache_key] = result
    return result


def _recognize_with_openai(image_png: bytes, api_key: str, model: str) -> tuple[str, str]:
    if not api_key:
        raise RuntimeError("No OpenAI API key is configured.")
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
    result = _call_openai_chat(
        api_key=api_key,
        model=_resolve_openai_model(model),
        messages=messages,
        generation_config={"temperature": 1, "maxOutputTokens": 96},
        timeout=25.0,
        telemetry_tag="reread",
    )
    raw = result.get("text", "").strip()
    return _clean_recognized_arabic(raw), raw


_recognize_with_gemini = _recognize_with_openai


def _recognize_word_crop(
    image_png: bytes,
    request: OcrWordRequest,
) -> tuple[str, str, list[str]]:
    provider = request.provider.strip().lower()
    if provider not in {"smart", "gemini", "openai"}:
        raise ValueError("Unsupported OCR provider.")

    attempts: list[str] = []
    gemini_api_key = (request.gemini_api_key or GEMINI_API_KEY).strip()
    if not gemini_api_key:
        raise RuntimeError("OpenAI Vision requires OPENAI_API_KEY in .env or an API key in Vocabulary settings.")

    resolved_model = _resolve_openai_model(request.gemini_model)
    try:
        text, _ = _recognize_with_openai(image_png, gemini_api_key, resolved_model)
        return text, f"OpenAI Vision · {resolved_model}", attempts
    except Exception as exc:
        attempts.append(f"OpenAI: {exc}")
        raise RuntimeError(attempts[-1]) from exc


@app.get("/api/config")
async def get_config() -> JSONResponse:
    # Never return the secret itself; the browser only needs to know whether the
    # local backend can serve OpenAI requests.
    return JSONResponse(
        {
            "aiProvider": "openai",
            "aiConfigured": bool(OPENAI_API_KEY),
            "aiModel": DEFAULT_OPENAI_MODEL,
            "openaiConfigured": bool(OPENAI_API_KEY),
            "openaiModel": DEFAULT_OPENAI_MODEL,
            "geminiConfigured": bool(OPENAI_API_KEY),
            "geminiModel": DEFAULT_OPENAI_MODEL,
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
    api_key = (request.api_key or OPENAI_API_KEY).strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="OpenAI is not configured. Add OPENAI_API_KEY to .env or captionreader.env.",
        )
    model = _resolve_openai_model(request.model)
    if not re.fullmatch(r"[A-Za-z0-9._:-]+", model):
        raise HTTPException(status_code=400, detail="Invalid OpenAI model name.")
    messages = request.messages if request.messages else _convert_contents_to_openai_messages(request.contents)
    if not messages:
        raise HTTPException(status_code=400, detail="AI request contents cannot be empty.")

    try:
        result = await asyncio.to_thread(
            _call_openai_chat,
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
        raise HTTPException(status_code=502, detail=f"OpenAI request failed: {exc}") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {
        "ok": True,
        "renderer": "PyMuPDF",
        "rendererVersion": getattr(fitz, "VersionBind", "unknown"),
        "wordSelection": "cached page OCR word polygons",
        "lowConfidenceRereader": "OpenAI Vision exact polygon crop",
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

    return JSONResponse(
        {
            "sessionId": session_id,
            "filename": original_name,
            "title": title,
            "pdfHash": pdf_hash,
            "pageCount": len(page_sizes),
            "pageSizes": page_sizes,
            "renderBackend": "PyMuPDF",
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
        shutil.rmtree(session.pdf_path.parent, ignore_errors=True)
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
