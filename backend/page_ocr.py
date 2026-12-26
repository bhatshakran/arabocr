from __future__ import annotations

import html as html_lib
import importlib.util
import io
import json
import math
import os
import re
import sqlite3
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Iterable

ARABIC_PATTERN = re.compile(
    r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]"
)
ARABIC_COMBINING_RE = re.compile(
    r"[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]"
)
NARROW_ARABIC_CHARS = set("اأإآلرزدذوؤىيئ")
WIDE_ARABIC_CHARS = set("سشصضطظعغك")
ARABIC_NON_JOIN_LEFT = set("اأإآٱدذرزوؤةء")
# High-frequency standalone Arabic words ending in a non-joining letter (normalized: أ/إ/آ/ٱ->ا)
# that must NEVER be merged with a following word across a normal inter-word space.
ARABIC_STANDALONE_NONJOIN_WORDS = {
    "و", "او", "لا", "ما", "اذا", "اذ", "لو", "قد", "هذا", "هو", "انا", "بعد", "عند",
    "منذ", "غير", "نحو", "كانوا", "قالوا", "فيها", "منها", "عنها", "لها", "بها", "بما",
    "كما", "لما", "مما", "ابو", "ذو", "الا", "هنا", "بلا", "فلا", "ولا", "وما", "فما",
    "فاذا", "واذا", "فقد", "وقد", "وهو", "فهو", "فلو", "ولو", "اما", "لنا", "بنا",
    "منا", "عنا", "فينا", "الينا", "علينا", "عليها", "اليها", "صار", "دار", "كاد", "عاد",
    "زاد", "اراد", "راد", "ورد", "وجد", "عمد", "احد", "حد", "يد", "رد", "سد", "مد", "شد",
    "ضد", "ود", "ند", "بد", "اثر", "امر", "اخر", "خير", "شر", "بر", "بحر", "نهر", "دهر",
    "شهر", "ظهر", "قدر", "صدر", "بدر", "عذر", "نذر", "ذكر", "فكر", "شكر", "صبر", "خبر",
    "اثر", "سفر", "قمر", "عمر", "ثمر", "نصر", "مصر", "عصر", "قصر", "بصر", "كفر", "ظفر",
    "نظر", "خطر", "مطر", "سطر", "قطر", "وتر", "ستر", "شعر", "سعر", "بحر", "سحر", "فجر",
    "اجر", "حجر", "شجر", "زجر", "هجر", "نفر", "حفر", "غفر", "صفر", "عبر", "كبر", "قبر",
    "جبر", "حبر", "تبر", "وبر", "دار", "نار", "جار", "عار", "غار", "فار", "ثار", "سار",
    "طار", "حار", "بار", "تار", "مار", "كار", "هار", "يار", "ماء", "سماء", "بناء", "قضاء",
    "دعاء", "نداء", "لقاء", "بقاء", "فناء", "وفاء", "صفاء", "شفاء", "غذاء", "رداء", "شتاء",
    "مساء", "نساء", "جزاء", "عزاء", "هواء", "دواء", "سواء", "لواء", "رواء", "قواء", "نواء",
    "شيء", "مجيء", "بطيء", "رديء", "دنيء", "مليء", "بريء", "جريء", "مريء", "هنيء",
    "ابن", "ابا", "اخو", "اخا", "حمو", "فو", "ذوا", "ذا", "انما", "وانما", "فانما", "كلما",
    "طالما", "ريثما", "بينما", "حيثما", "كيفما", "اينما", "مهما", "عما", "فيما", "ليما",
    "كيما", "ربما", "سيما", "لاسيما", "اننا", "انا", "انها", "كانا", "كانها", "ليتها",
    "لعلها", "لكنها", "انهم", "انه", "انهما", "منهما", "فيهما", "عليهما", "اليهما", "بهما",
    "لهما", "عنهما", "مما", "عما", "حقا", "جدا", "ابدا", "غدا", "يدا", "احدا", "واحدا",
    "ايضا", "طبعا", "فعلا", "اصلا", "قطعا", "دوما", "يوما", "ليلا", "نهارا", "سرا", "جهرا",
    "كثيرا", "قليلا", "طويلا", "قصيرا", "سريعا", "بطيئا", "جميعا", "معا", "فورا", "تورا",
    "اولا", "ثانيا", "ثالثا", "رابعا", "خامسا", "سادسا", "سابعا", "ثامنا", "تاسعا", "عاشرا",
}
# Note: keep common verb stems like ذكر out of standalone guard when followed by a bound pronoun/suffix
# (e.g. ذكر + ناه -> ذكرناه, وجد + ت -> وجدت, عمد + وا -> عمدوا).
ARABIC_STANDALONE_NONJOIN_WORDS -= {"ذكر", "وجد", "عمد", "اراد", "ورد", "صار", "كاد", "عاد", "زاد", "نظر", "حفر", "غفر", "شكر", "صبر", "كفر", "ظفر", "فكر", "نصر", "عبر", "كبر", "جبر", "هجر", "زجر", "نفر", "سار", "طار", "حار", "ثار", "دار", "بناء"}

ARABIC_STANDALONE_START_WORDS = {
    "في", "من", "عن", "علي", "الي", "مع", "قد", "لم", "لن", "لا", "ما", "هو", "هي", "هم",
    "هن", "هما", "انت", "انتم", "انتن", "نحن", "انا", "هذا", "هذه", "هؤلاء", "ذلك", "تلك",
    "اولئك", "كان", "كانت", "كانوا", "يكون", "تكون", "ليس", "ليست", "ثم", "بل", "او", "و",
    "اذ", "اذا", "ان", "لو", "لولا", "كل", "بعض", "غير", "قبل", "بعد", "عند", "بين", "تحت",
    "فوق", "حول", "دون", "حتي", "منذ", "لكن", "التي", "الذي", "الذين", "اللواتي", "اللاتي",
    "له", "لها", "لهم", "لهما", "لنا", "لك", "لي", "به", "بها", "بهم", "بهما", "بنا", "بك",
    "بي", "فيه", "فيها", "فيهم", "فيهما", "فينا", "منه", "منها", "منهم", "منهما", "منا",
    "عنه", "عنها", "عنهم", "عنهما", "عنا", "اليه", "اليها", "اليهم", "اليهما", "الينا",
    "عليه", "عليها", "عليهم", "عليهما", "علينا", "مما", "عما", "فيما", "بما", "كما", "لما",
    "قال", "قالت", "قالوا", "يقول", "ذكر", "حيث", "كيف", "متي", "اين", "ماذا", "لماذا",
    "هنا", "هناك", "هنالك", "فقط", "ايضا", "جدا",
}
ARABIC_BASE_LETTERS = set("ابتثجحخدذرزسشصضطظعغفقكلمنهويىةأإآٱؤئء")
OPENING_SYMBOLS = "«‹([{\uFD3F“‘【〔⟨"
CLOSING_SEP_SYMBOLS = "»›)]}\uFD3E”’】〕⟩،؛,:!؟?…—–/\\|•·*=+~@#$%^&§۞۝"
ALL_SPECIAL_SYMBOLS = set(OPENING_SYMBOLS + CLOSING_SEP_SYMBOLS + '."\'<>-')
HTML_BLOCK_BREAK_RE = re.compile(
    r"<\s*(?:br\s*/?|/\s*(?:p|div|li|tr|h[1-6]|blockquote|pre))\s*>",
    re.IGNORECASE,
)
# Only strip actual HTML tags so raw << / >> / < / > quote symbols are never eaten
HTML_TAG_RE = re.compile(
    r"</?(?:p|div|span|br|b|i|u|em|strong|sub|sup|table|thead|tbody|tfoot|tr|td|th|h[1-6]|li|ul|ol|blockquote|pre|code|a|img|math|hr|small|big|mark|del|ins|font|center|section|article|header|footer|aside|nav|figure|figcaption)\b[^>]*>",
    re.IGNORECASE,
)
DOT_LEADER_RE = re.compile(r"[.·•…_\-–—]{3,}")
STANDALONE_NUM_RE = re.compile(r"^[\(\[\s]*[0-9\u0660-\u0669\u06F0-\u06F9]{1,5}[\)\]\s.:،-]*$")
SPACE_BREAKS = {"SPACE", "SURE_SPACE", "EOL_SURE_SPACE", "LINE_BREAK", "WIDE_SPACE"}
CLOUD_PROVIDERS = {"google_vision", "google_document_ai"}
WATERMARK_URL_OR_HANDLE_RE = re.compile(
    r"(?:https?://\S+|www\.[A-Za-z0-9-]+\.[A-Za-z]{2,}\S*|t\.me/\S+|fb\.com/\S+|"
    r"(?:twitter|telegram|facebook|instagram|whatsapp|youtube|tiktok)\s*[:：]?\s*@?[A-Za-z0-9_.-]*|"
    r"@[A-Za-z0-9_][A-Za-z0-9_.-]{2,})",
    re.IGNORECASE,
)
WATERMARK_PHRASE_RE = re.compile(
    r"(?:noor-?book|foulabook|kotobati|ketabpdf|ketab_?n|arab-?books|hindawi\.org|"
    r"تم\s+التحميل\s+من|حمل\s+المزيد\s+من\s+الكتب|مكتبة\s+نور|فولة\s+بوك|عصير\s+الكتب|"
    r"إليكم\s+كتابي|مكتبة\s+الكتب\s+الإلكترونية)",
    re.IGNORECASE,
)


class PageOcrError(RuntimeError):
    """Base error returned by the page-level OCR service."""


class PageOcrProviderUnavailable(PageOcrError):
    """Raised when a requested provider is not configured on the local backend."""


class PageOcrMonthlyLimitExceeded(PageOcrError):
    """Raised before a paid cloud call would exceed the configured safety limit."""


@dataclass(frozen=True, slots=True)
class ProviderDescriptor:
    key: str
    label: str
    version: str
    cloud: bool


class PageOcrService:
    """Persistent page OCR with provider-independent normalized word polygons.

    The frontend calls this service once per PDF page. The result is cached by PDF hash,
    page number, provider, provider/model version, language hints, and render scale. Taps are
    subsequently resolved locally against the cached word polygons and do not trigger OCR.
    """

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._db_lock = threading.RLock()
        self._provider_lock = threading.RLock()
        self._vision_client: Any | None = None
        self._document_ai_client: Any | None = None
        self._surya_bundle: dict[str, Any] | None = None
        self._surya_infer_lock = threading.Lock()
        self.monthly_page_limit = max(
            0,
            int(os.environ.get("CAPTIONREADER_OCR_MONTHLY_PAGE_LIMIT", "1000") or "1000"),
        )
        self.default_render_scale = min(
            4.0,
            max(1.5, float(os.environ.get("CAPTIONREADER_PAGE_OCR_SCALE", "3.0") or "3.0")),
        )
        self._initialize_database()

    @staticmethod
    def _utc_month() -> str:
        return datetime.now(timezone.utc).strftime("%Y-%m")

    @staticmethod
    def _utc_timestamp() -> str:
        return datetime.now(timezone.utc).isoformat(timespec="seconds")

    @contextmanager
    def _connect(self):
        connection = sqlite3.connect(self.db_path, timeout=30.0)
        try:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA journal_mode=WAL")
            connection.execute("PRAGMA foreign_keys=ON")
            with connection:
                yield connection
        finally:
            connection.close()

    def _initialize_database(self) -> None:
        with self._db_lock, self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS page_ocr_cache (
                    pdf_hash TEXT NOT NULL,
                    page_number INTEGER NOT NULL,
                    provider TEXT NOT NULL,
                    provider_version TEXT NOT NULL,
                    language_key TEXT NOT NULL,
                    render_scale REAL NOT NULL,
                    image_width INTEGER NOT NULL,
                    image_height INTEGER NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (
                        pdf_hash,
                        page_number,
                        provider,
                        provider_version,
                        language_key,
                        render_scale
                    )
                );

                CREATE TABLE IF NOT EXISTS page_ocr_usage (
                    month_key TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    pages INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (month_key, provider)
                );

                CREATE TABLE IF NOT EXISTS pdf_cache_meta (
                    pdf_hash TEXT PRIMARY KEY,
                    filename TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    page_count INTEGER NOT NULL DEFAULT 0,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS telemetry_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    day_key TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    tag TEXT NOT NULL DEFAULT '',
                    model TEXT NOT NULL DEFAULT '',
                    book_hash TEXT NOT NULL DEFAULT '',
                    book_title TEXT NOT NULL DEFAULT '',
                    page_number INTEGER NOT NULL DEFAULT 0,
                    input_tokens INTEGER NOT NULL DEFAULT 0,
                    cached_tokens INTEGER NOT NULL DEFAULT 0,
                    output_tokens INTEGER NOT NULL DEFAULT 0,
                    cost_usd REAL NOT NULL DEFAULT 0.0,
                    latency_ms INTEGER NOT NULL DEFAULT 0,
                    cache_hit INTEGER NOT NULL DEFAULT 0,
                    word_count INTEGER NOT NULL DEFAULT 0,
                    avg_confidence REAL NOT NULL DEFAULT 0.0,
                    deskew_angle REAL NOT NULL DEFAULT 0.0,
                    status TEXT NOT NULL DEFAULT 'ok'
                );

                CREATE INDEX IF NOT EXISTS idx_telemetry_day_type
                    ON telemetry_events(day_key, event_type);
                CREATE INDEX IF NOT EXISTS idx_telemetry_created
                    ON telemetry_events(created_at DESC);
                """
            )

    @staticmethod
    def _language_key(language_hints: Iterable[str]) -> str:
        values = [str(value).strip().lower() for value in language_hints if str(value).strip()]
        return ",".join(dict.fromkeys(values)) or "ar,en"

    @staticmethod
    def _has_package(module_name: str) -> bool:
        try:
            return importlib.util.find_spec(module_name) is not None
        except (ImportError, ModuleNotFoundError, AttributeError):
            return False

    @staticmethod
    def _credentials_hint() -> dict[str, Any]:
        credentials_path = str(os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or "").strip()
        api_key = bool(str(os.environ.get("CAPTIONREADER_GOOGLE_VISION_API_KEY") or "").strip())
        return {
            "credentialsPath": credentials_path,
            "credentialsFileExists": bool(credentials_path and Path(credentials_path).expanduser().exists()),
            "apiKeyConfigured": api_key,
        }

    def _google_vision_configured(self) -> bool:
        credentials = self._credentials_hint()
        return self._has_package("google.cloud.vision") and bool(
            credentials["credentialsFileExists"]
            or credentials["apiKeyConfigured"]
            or str(os.environ.get("GOOGLE_CLOUD_PROJECT") or "").strip()
            or str(os.environ.get("CAPTIONREADER_GOOGLE_CLOUD_PROJECT") or "").strip()
        )

    def _surya_installed(self) -> bool:
        return self._has_package("surya")

    def _surya_version_tag(self) -> str:
        try:
            import importlib.metadata

            ver = importlib.metadata.version("surya-ocr")
            return f"surya-ocr-{ver}-v5"
        except Exception:
            return "surya-local-v5"

    def _surya_api_mode(self) -> str:
        if not self._surya_installed():
            return "not-installed"
        if self._has_package("surya.inference"):
            return "v2"
        if self._has_package("surya.foundation"):
            return "v1-foundation"
        return "v1-legacy"

    def _resolve_default_provider(self) -> str:
        override = str(
            os.environ.get("CAPTIONREADER_PAGE_OCR_PROVIDER")
            or os.environ.get("MUTALAAH_PAGE_OCR_PROVIDER")
            or ""
        ).strip().lower()
        if override in {"surya", "google_vision", "google_document_ai"}:
            return override
        if self._document_ai_configured() and self._has_package("google.cloud.documentai_v1"):
            return "google_document_ai"
        if self._google_vision_configured():
            return "google_vision"
        if self._surya_installed():
            return "surya"
        return "google_vision"

    def provider_descriptor(self, provider: str) -> ProviderDescriptor:
        normalized = str(provider or "auto").strip().lower()
        if normalized in {"surya_ocr", "surya-ocr"}:
            normalized = "surya"
        if normalized == "auto":
            normalized = self._resolve_default_provider()

        if normalized == "surya":
            return ProviderDescriptor(
                key="surya",
                label="Surya OCR (local)",
                version=self._surya_version_tag(),
                cloud=False,
            )
        if normalized == "google_vision":
            return ProviderDescriptor(
                key=normalized,
                label="Google Cloud Vision",
                version="document-text-detection-v1",
                cloud=True,
            )
        if normalized == "google_document_ai":
            version = str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_PROCESSOR_VERSION") or "default")
            processor = str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_PROCESSOR_ID") or "unconfigured")
            return ProviderDescriptor(
                key=normalized,
                label="Google Document AI Enterprise OCR",
                version=f"processor:{processor}:{version}",
                cloud=True,
            )
        raise PageOcrProviderUnavailable(f"Unsupported page OCR provider: {provider}")

    def _document_ai_configured(self) -> bool:
        return all(
            str(os.environ.get(name) or "").strip()
            for name in (
                "CAPTIONREADER_GOOGLE_CLOUD_PROJECT",
                "CAPTIONREADER_DOCUMENT_AI_LOCATION",
                "CAPTIONREADER_DOCUMENT_AI_PROCESSOR_ID",
            )
        )

    def status(self) -> dict[str, Any]:
        credentials = self._credentials_hint()
        month = self._utc_month()
        usage = self.usage(month)
        with self._db_lock, self._connect() as connection:
            cache_count = int(connection.execute("SELECT COUNT(*) FROM page_ocr_cache").fetchone()[0])

        surya_installed = self._surya_installed()
        return {
            "ok": True,
            "defaultProvider": self._resolve_default_provider(),
            "defaultRenderScale": self.default_render_scale,
            "monthlyPageLimit": self.monthly_page_limit,
            "month": month,
            "usage": usage,
            "cachedPages": cache_count,
            "credentials": credentials,
            "providers": {
                "surya": {
                    "label": "Surya OCR (local)",
                    "packageInstalled": surya_installed,
                    "configured": surya_installed,
                    "cloud": False,
                    "apiMode": self._surya_api_mode(),
                    "version": self._surya_version_tag() if surya_installed else "",
                },
                "google_vision": {
                    "label": "Google Cloud Vision",
                    "packageInstalled": self._has_package("google.cloud.vision"),
                    "configured": bool(
                        credentials["credentialsFileExists"]
                        or credentials["apiKeyConfigured"]
                        or str(os.environ.get("GOOGLE_CLOUD_PROJECT") or "").strip()
                        or str(os.environ.get("CAPTIONREADER_GOOGLE_CLOUD_PROJECT") or "").strip()
                    ),
                    "cloud": True,
                },
                "google_document_ai": {
                    "label": "Google Document AI Enterprise OCR",
                    "packageInstalled": self._has_package("google.cloud.documentai_v1"),
                    "configured": self._document_ai_configured()
                    and bool(
                        credentials["credentialsFileExists"]
                        or str(os.environ.get("GOOGLE_CLOUD_PROJECT") or "").strip()
                    ),
                    "cloud": True,
                    "project": str(os.environ.get("CAPTIONREADER_GOOGLE_CLOUD_PROJECT") or ""),
                    "location": str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_LOCATION") or ""),
                    "processorIdConfigured": bool(
                        str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_PROCESSOR_ID") or "").strip()
                    ),
                },
            },
        }

    def usage(self, month_key: str | None = None) -> dict[str, int]:
        month = month_key or self._utc_month()
        with self._db_lock, self._connect() as connection:
            rows = connection.execute(
                "SELECT provider, pages FROM page_ocr_usage WHERE month_key = ?",
                (month,),
            ).fetchall()
        return {str(row["provider"]): int(row["pages"]) for row in rows}


    def record_pdf_metadata(
        self,
        pdf_hash: str,
        filename: str = "",
        title: str = "",
        page_count: int = 0,
    ) -> None:
        clean_hash = str(pdf_hash or "").strip()
        if not clean_hash:
            return
        now = self._utc_timestamp()
        with self._db_lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO pdf_cache_meta (pdf_hash, filename, title, page_count, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(pdf_hash)
                DO UPDATE SET
                    filename = CASE WHEN excluded.filename != '' THEN excluded.filename ELSE pdf_cache_meta.filename END,
                    title = CASE WHEN excluded.title != '' THEN excluded.title ELSE pdf_cache_meta.title END,
                    page_count = CASE WHEN excluded.page_count > 0 THEN excluded.page_count ELSE pdf_cache_meta.page_count END,
                    updated_at = excluded.updated_at
                """,
                (
                    clean_hash,
                    str(filename or "").strip(),
                    str(title or "").strip(),
                    max(0, int(page_count or 0)),
                    now,
                ),
            )

    def list_cache_directory(self, session_meta: dict[str, dict[str, Any]] | None = None) -> dict[str, Any]:
        """Return a structured directory of all cached PDFs, pages, word counts, and providers."""
        meta_by_hash: dict[str, dict[str, Any]] = {}
        with self._db_lock, self._connect() as connection:
            meta_rows = connection.execute(
                "SELECT pdf_hash, filename, title, page_count, updated_at FROM pdf_cache_meta"
            ).fetchall()
            for row in meta_rows:
                meta_by_hash[str(row["pdf_hash"])] = {
                    "filename": str(row["filename"] or ""),
                    "title": str(row["title"] or ""),
                    "pageCount": int(row["page_count"] or 0),
                    "updatedAt": str(row["updated_at"] or ""),
                }

            cache_rows = connection.execute(
                """
                SELECT
                    pdf_hash,
                    page_number,
                    provider,
                    provider_version,
                    language_key,
                    render_scale,
                    image_width,
                    image_height,
                    LENGTH(payload_json) AS payload_bytes,
                    payload_json,
                    created_at
                FROM page_ocr_cache
                ORDER BY pdf_hash ASC, page_number ASC, created_at DESC
                """
            ).fetchall()

            usage_rows = connection.execute(
                "SELECT month_key, provider, pages, updated_at FROM page_ocr_usage ORDER BY month_key DESC, provider ASC"
            ).fetchall()

        if session_meta:
            for p_hash, info in session_meta.items():
                existing = meta_by_hash.setdefault(
                    p_hash,
                    {"filename": "", "title": "", "pageCount": 0, "updatedAt": ""},
                )
                if not existing["filename"] and info.get("filename"):
                    existing["filename"] = str(info["filename"])
                if not existing["title"] and info.get("title"):
                    existing["title"] = str(info["title"])
                if not existing["pageCount"] and info.get("pageCount"):
                    existing["pageCount"] = int(info["pageCount"])

        pdfs_map: dict[str, dict[str, Any]] = {}
        total_rows = 0
        total_words = 0
        total_payload_bytes = 0

        for row in cache_rows:
            total_rows += 1
            p_hash = str(row["pdf_hash"])
            p_bytes = int(row["payload_bytes"] or 0)
            total_payload_bytes += p_bytes

            word_count = 0
            text_snippet = ""
            provider_label = str(row["provider"])
            try:
                payload = json.loads(str(row["payload_json"]))
                words_list = payload.get("words") if isinstance(payload, dict) else None
                word_count = int(payload.get("wordCount") or (len(words_list) if isinstance(words_list, list) else 0))
                raw_text = str(payload.get("text") or "").replace("\n", " ").strip()
                text_snippet = " ".join(raw_text.split())[:180]
                provider_label = str(payload.get("providerLabel") or provider_label)
            except Exception:
                pass

            total_words += word_count
            meta = meta_by_hash.get(p_hash, {})
            pdf_entry = pdfs_map.get(p_hash)
            if pdf_entry is None:
                pdf_entry = {
                    "pdfHash": p_hash,
                    "filename": meta.get("filename") or "",
                    "title": meta.get("title") or "",
                    "knownPageCount": int(meta.get("pageCount") or 0),
                    "cachedPagesCount": 0,
                    "cachedRowsCount": 0,
                    "totalWords": 0,
                    "totalBytes": 0,
                    "providers": set(),
                    "versions": set(),
                    "latestAt": "",
                    "pages": [],
                    "_uniquePages": set(),
                }
                pdfs_map[p_hash] = pdf_entry

            page_num = int(row["page_number"])
            created_at = str(row["created_at"] or "")
            pdf_entry["_uniquePages"].add(page_num)
            pdf_entry["cachedRowsCount"] += 1
            pdf_entry["totalWords"] += word_count
            pdf_entry["totalBytes"] += p_bytes
            pdf_entry["providers"].add(str(row["provider"]))
            pdf_entry["versions"].add(str(row["provider_version"]))
            if created_at > pdf_entry["latestAt"]:
                pdf_entry["latestAt"] = created_at

            pdf_entry["pages"].append(
                {
                    "pageNumber": page_num,
                    "provider": str(row["provider"]),
                    "providerLabel": provider_label,
                    "providerVersion": str(row["provider_version"]),
                    "languageKey": str(row["language_key"]),
                    "renderScale": float(row["render_scale"]),
                    "imageWidth": int(row["image_width"]),
                    "imageHeight": int(row["image_height"]),
                    "wordCount": word_count,
                    "payloadBytes": p_bytes,
                    "createdAt": created_at,
                    "textSnippet": text_snippet,
                }
            )

        pdfs_out: list[dict[str, Any]] = []
        for entry in pdfs_map.values():
            entry["cachedPagesCount"] = len(entry.pop("_uniquePages"))
            entry["providers"] = sorted(entry["providers"])
            entry["versions"] = sorted(entry["versions"])
            entry["pages"].sort(key=lambda p: (p["pageNumber"], p["createdAt"]))
            pdfs_out.append(entry)

        pdfs_out.sort(key=lambda item: item["latestAt"], reverse=True)

        db_bytes = 0
        try:
            if self.db_path.exists():
                db_bytes = int(self.db_path.stat().st_size)
        except OSError:
            pass

        return {
            "ok": True,
            "dbPath": str(self.db_path),
            "dbBytes": db_bytes,
            "pdfCount": len(pdfs_out),
            "totalCachedRows": total_rows,
            "totalWords": total_words,
            "totalPayloadBytes": total_payload_bytes,
            "pdfs": pdfs_out,
            "usage": [
                {
                    "month": str(r["month_key"]),
                    "provider": str(r["provider"]),
                    "pages": int(r["pages"]),
                    "updatedAt": str(r["updated_at"]),
                }
                for r in usage_rows
            ],
        }

    def get_cached_page_detail(
        self,
        *,
        pdf_hash: str,
        page_number: int,
        provider: str | None = None,
        provider_version: str | None = None,
        render_scale: float | None = None,
    ) -> dict[str, Any] | None:
        clauses = ["pdf_hash = ?", "page_number = ?"]
        params: list[Any] = [str(pdf_hash).strip(), int(page_number)]
        if provider:
            clauses.append("provider = ?")
            params.append(str(provider).strip())
        if provider_version:
            clauses.append("provider_version = ?")
            params.append(str(provider_version).strip())
        if render_scale is not None:
            clauses.append("render_scale = ?")
            params.append(round(float(render_scale), 3))

        sql = f"""
            SELECT
                pdf_hash, page_number, provider, provider_version, language_key,
                render_scale, image_width, image_height, payload_json, created_at
            FROM page_ocr_cache
            WHERE {' AND '.join(clauses)}
            ORDER BY created_at DESC
            LIMIT 1
        """
        with self._db_lock, self._connect() as connection:
            row = connection.execute(sql, tuple(params)).fetchone()
        if row is None:
            return None
        payload = json.loads(str(row["payload_json"]))
        return {
            "ok": True,
            "pdfHash": str(row["pdf_hash"]),
            "pageNumber": int(row["page_number"]),
            "provider": str(row["provider"]),
            "providerVersion": str(row["provider_version"]),
            "languageKey": str(row["language_key"]),
            "renderScale": float(row["render_scale"]),
            "imageWidth": int(row["image_width"]),
            "imageHeight": int(row["image_height"]),
            "createdAt": str(row["created_at"]),
            "payload": payload,
        }

    def search_cache(self, query: str, limit: int = 80) -> list[dict[str, Any]]:
        q = str(query or "").strip()
        if not q:
            return []
        q_lower = q.lower()
        q_stripped = ARABIC_COMBINING_RE.sub("", q_lower)
        hits: list[dict[str, Any]] = []
        with self._db_lock, self._connect() as connection:
            meta_map = {
                str(r["pdf_hash"]): (str(r["filename"] or ""), str(r["title"] or ""))
                for r in connection.execute("SELECT pdf_hash, filename, title FROM pdf_cache_meta").fetchall()
            }
            rows = connection.execute(
                """
                SELECT pdf_hash, page_number, provider, provider_version, render_scale, payload_json, created_at
                FROM page_ocr_cache
                ORDER BY created_at DESC
                """
            ).fetchall()

        for row in rows:
            p_hash = str(row["pdf_hash"])
            filename, title = meta_map.get(p_hash, ("", ""))
            raw_json = str(row["payload_json"])
            try:
                payload = json.loads(raw_json)
            except Exception:
                continue
            words = payload.get("words") or []
            matched_words: list[str] = []
            for w in words:
                wt = str(w.get("text") or "").strip()
                if not wt:
                    continue
                wt_l = wt.lower()
                if q_lower in wt_l or (q_stripped and q_stripped in ARABIC_COMBINING_RE.sub("", wt_l)):
                    matched_words.append(wt)
                    if len(matched_words) >= 8:
                        break
            page_txt = str(payload.get("text") or "")
            in_meta = q_lower in filename.lower() or q_lower in title.lower() or q_lower in p_hash.lower()
            in_text = bool(matched_words) or (q_lower in page_txt.lower()) or (
                bool(q_stripped) and q_stripped in ARABIC_COMBINING_RE.sub("", page_txt.lower())
            )
            if in_meta or in_text:
                hits.append(
                    {
                        "pdfHash": p_hash,
                        "filename": filename,
                        "title": title,
                        "pageNumber": int(row["page_number"]),
                        "provider": str(row["provider"]),
                        "providerVersion": str(row["provider_version"]),
                        "renderScale": float(row["render_scale"]),
                        "wordCount": len(words),
                        "matchedWords": matched_words,
                        "snippet": " ".join(page_txt.split())[:180],
                        "createdAt": str(row["created_at"]),
                    }
                )
                if len(hits) >= max(1, int(limit)):
                    break
        return hits

    def delete_cached_page(
        self,
        *,
        pdf_hash: str,
        page_number: int,
        provider: str | None = None,
        provider_version: str | None = None,
        render_scale: float | None = None,
    ) -> int:
        clauses = ["pdf_hash = ?", "page_number = ?"]
        params: list[Any] = [str(pdf_hash).strip(), int(page_number)]
        if provider:
            clauses.append("provider = ?")
            params.append(str(provider).strip())
        if provider_version:
            clauses.append("provider_version = ?")
            params.append(str(provider_version).strip())
        if render_scale is not None:
            clauses.append("render_scale = ?")
            params.append(round(float(render_scale), 3))
        with self._db_lock, self._connect() as connection:
            cur = connection.execute(f"DELETE FROM page_ocr_cache WHERE {' AND '.join(clauses)}", tuple(params))
            return int(cur.rowcount or 0)

    def delete_cached_pdf(self, pdf_hash: str) -> int:
        clean_hash = str(pdf_hash or "").strip()
        if not clean_hash:
            return 0
        with self._db_lock, self._connect() as connection:
            cur = connection.execute("DELETE FROM page_ocr_cache WHERE pdf_hash = ?", (clean_hash,))
            connection.execute("DELETE FROM pdf_cache_meta WHERE pdf_hash = ?", (clean_hash,))
            return int(cur.rowcount or 0)

    def get_all_cached_pages_for_pdf(self, pdf_hash: str) -> dict[str, Any]:
        """Return the latest cached OCR word map for every page of a PDF (for offline pack export)."""
        clean_hash = str(pdf_hash or "").strip()
        if not clean_hash:
            return {"pdfHash": "", "filename": "", "title": "", "pageCount": 0, "pages": {}}
        with self._db_lock, self._connect() as connection:
            meta_row = connection.execute(
                "SELECT filename, title, page_count FROM pdf_cache_meta WHERE pdf_hash = ?",
                (clean_hash,),
            ).fetchone()
            rows = connection.execute(
                """
                SELECT page_number, provider, provider_version, render_scale,
                       image_width, image_height, payload_json, created_at
                FROM page_ocr_cache
                WHERE pdf_hash = ?
                ORDER BY page_number ASC, created_at DESC
                """,
                (clean_hash,),
            ).fetchall()

        pages: dict[str, dict[str, Any]] = {}
        for row in rows:
            p_key = str(int(row["page_number"]))
            if p_key in pages:
                continue
            try:
                payload = json.loads(str(row["payload_json"]))
            except Exception:
                continue
            if not isinstance(payload, dict) or not payload.get("words"):
                continue
            compact_words = []
            for w in payload.get("words") or []:
                if not isinstance(w, dict) or not str(w.get("text") or "").strip():
                    continue
                compact_words.append(
                    {
                        "id": str(w.get("id") or ""),
                        "text": str(w.get("text") or "").strip(),
                        "confidence": round(float(w.get("confidence", 0.0) or 0.0), 4),
                        "polygon": w.get("polygon") or [],
                        "bboxRatio": w.get("bboxRatio") or {},
                    }
                )
            if not compact_words:
                continue
            pages[p_key] = {
                "page": int(row["page_number"]),
                "prepared": True,
                "provider": str(row["provider"]),
                "providerLabel": str(payload.get("providerLabel") or row["provider"]),
                "providerVersion": str(row["provider_version"]),
                "imageWidth": int(row["image_width"]),
                "imageHeight": int(row["image_height"]),
                "text": str(payload.get("text") or ""),
                "words": compact_words,
                "wordCount": len(compact_words),
            }

        return {
            "pdfHash": clean_hash,
            "filename": str(meta_row["filename"] or "") if meta_row else "",
            "title": str(meta_row["title"] or "") if meta_row else "",
            "pageCount": int(meta_row["page_count"] or 0) if meta_row else 0,
            "pages": pages,
        }

    def update_cached_page_words(
        self,
        *,
        pdf_hash: str,
        page_number: int,
        words: list[dict[str, Any]],
        provider: str | None = None,
        provider_version: str | None = None,
        render_scale: float | None = None,
        page_text: str | None = None,
    ) -> dict[str, Any] | None:
        """Persist manually edited word polygons & text back into page_ocr_cache."""
        clauses = ["pdf_hash = ?", "page_number = ?"]
        params: list[Any] = [str(pdf_hash).strip(), int(page_number)]
        if provider:
            clauses.append("provider = ?")
            params.append(str(provider).strip())
        if provider_version:
            clauses.append("provider_version = ?")
            params.append(str(provider_version).strip())
        if render_scale is not None:
            clauses.append("render_scale = ?")
            params.append(round(float(render_scale), 3))

        with self._db_lock, self._connect() as connection:
            row = connection.execute(
                f"""
                SELECT pdf_hash, page_number, provider, provider_version, language_key,
                       render_scale, image_width, image_height, payload_json, created_at
                FROM page_ocr_cache
                WHERE {' AND '.join(clauses)}
                ORDER BY created_at DESC
                LIMIT 1
                """,
                tuple(params),
            ).fetchone()
            if row is None:
                return None

            try:
                payload = json.loads(str(row["payload_json"]))
            except Exception:
                payload = {}
            if not isinstance(payload, dict):
                payload = {}

            cleaned_words: list[dict[str, Any]] = []
            for idx, raw_w in enumerate(words or []):
                if not isinstance(raw_w, dict):
                    continue
                text = str(raw_w.get("text") or "").strip()
                if not text:
                    continue
                poly = raw_w.get("polygon")
                bbox = raw_w.get("bboxRatio") if isinstance(raw_w.get("bboxRatio"), dict) else None
                if isinstance(poly, list) and len(poly) >= 3:
                    norm_poly = [
                        {
                            "x": round(max(0.0, min(1.0, float(p.get("x", 0.0)))), 7),
                            "y": round(max(0.0, min(1.0, float(p.get("y", 0.0)))), 7),
                        }
                        for p in poly
                        if isinstance(p, dict)
                    ]
                elif bbox is not None:
                    x0 = round(max(0.0, min(1.0, float(bbox.get("x0", 0.0)))), 7)
                    y0 = round(max(0.0, min(1.0, float(bbox.get("y0", 0.0)))), 7)
                    x1 = round(max(x0, min(1.0, float(bbox.get("x1", x0)))), 7)
                    y1 = round(max(y0, min(1.0, float(bbox.get("y1", y0)))), 7)
                    norm_poly = [
                        {"x": x0, "y": y0},
                        {"x": x1, "y": y0},
                        {"x": x1, "y": y1},
                        {"x": x0, "y": y1},
                    ]
                else:
                    continue
                if len(norm_poly) < 3:
                    continue
                norm_bbox = self._polygon_bbox(norm_poly)
                finalized = self._finalize_word(
                    {
                        "text": text,
                        "confidence": float(raw_w.get("confidence", 1.0) or 1.0),
                        "polygon": norm_poly,
                        "bboxRatio": norm_bbox,
                        "languages": raw_w.get("languages") or payload.get("languageHints") or ["ar"],
                        "breakAfter": raw_w.get("breakAfter") or "SPACE",
                        "fragments": raw_w.get("fragments") or [],
                    },
                    idx,
                )
                if raw_w.get("edited"):
                    finalized["edited"] = True
                cleaned_words.append(finalized)

            rebuilt_text = (
                str(page_text)
                if page_text is not None and str(page_text).strip()
                else " ".join(w["text"] for w in cleaned_words)
            )
            payload["words"] = cleaned_words
            payload["wordCount"] = len(cleaned_words)
            payload["text"] = rebuilt_text
            payload["manuallyCorrected"] = True
            payload["correctedAt"] = self._utc_timestamp()

            connection.execute(
                """
                UPDATE page_ocr_cache
                SET payload_json = ?
                WHERE pdf_hash = ?
                  AND page_number = ?
                  AND provider = ?
                  AND provider_version = ?
                  AND language_key = ?
                  AND render_scale = ?
                """,
                (
                    json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                    str(row["pdf_hash"]),
                    int(row["page_number"]),
                    str(row["provider"]),
                    str(row["provider_version"]),
                    str(row["language_key"]),
                    float(row["render_scale"]),
                ),
            )
            return {
                "ok": True,
                "pdfHash": str(row["pdf_hash"]),
                "pageNumber": int(row["page_number"]),
                "provider": str(row["provider"]),
                "providerVersion": str(row["provider_version"]),
                "renderScale": float(row["render_scale"]),
                "wordCount": len(cleaned_words),
                "payload": payload,
            }

    def bulk_replace_word_in_pdf(
        self,
        *,
        pdf_hash: str,
        find_text: str,
        replace_text: str,
        exact_match: bool = True,
    ) -> dict[str, int]:
        """Replace a recurring OCR typo across every cached page of a PDF in SQLite."""
        clean_hash = str(pdf_hash or "").strip()
        needle = str(find_text or "").strip()
        replacement = str(replace_text or "").strip()
        if not clean_hash or not needle or needle == replacement:
            return {"pagesUpdated": 0, "wordsReplaced": 0}

        pages_updated = 0
        words_replaced = 0
        now_ts = self._utc_timestamp()

        with self._db_lock, self._connect() as connection:
            rows = connection.execute(
                """
                SELECT page_number, provider, provider_version, language_key, render_scale, payload_json
                FROM page_ocr_cache
                WHERE pdf_hash = ?
                """,
                (clean_hash,),
            ).fetchall()

            for row in rows:
                try:
                    payload = json.loads(str(row["payload_json"]))
                except Exception:
                    continue
                words = payload.get("words") if isinstance(payload, dict) else None
                if not isinstance(words, list) or not words:
                    continue
                changed_here = 0
                for w in words:
                    if not isinstance(w, dict):
                        continue
                    wt = str(w.get("text") or "")
                    if exact_match:
                        if wt.strip() == needle:
                            w["text"] = replacement
                            w["confidence"] = 1.0
                            w["edited"] = True
                            changed_here += 1
                    else:
                        if needle in wt:
                            w["text"] = wt.replace(needle, replacement)
                            w["confidence"] = 1.0
                            w["edited"] = True
                            changed_here += 1

                if changed_here > 0:
                    payload["words"] = words
                    payload["wordCount"] = len(words)
                    payload["text"] = " ".join(str(w.get("text") or "") for w in words if str(w.get("text") or "").strip())
                    payload["manuallyCorrected"] = True
                    payload["correctedAt"] = now_ts
                    connection.execute(
                        """
                        UPDATE page_ocr_cache
                        SET payload_json = ?
                        WHERE pdf_hash = ?
                          AND page_number = ?
                          AND provider = ?
                          AND provider_version = ?
                          AND language_key = ?
                          AND render_scale = ?
                        """,
                        (
                            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                            clean_hash,
                            int(row["page_number"]),
                            str(row["provider"]),
                            str(row["provider_version"]),
                            str(row["language_key"]),
                            float(row["render_scale"]),
                        ),
                    )
                    pages_updated += 1
                    words_replaced += changed_here

        return {"pagesUpdated": pages_updated, "wordsReplaced": words_replaced}



    @staticmethod
    def estimate_ai_cost_usd(
        model: str,
        input_tokens: int,
        cached_tokens: int,
        output_tokens: int,
    ) -> float:
        """Compute USD cost from token counts across Gemini, OpenAI, Anthropic, DeepSeek, Groq & local models."""
        m = str(model or "gemini/gemini-2.5-flash").strip().lower()
        # Local models (Ollama / vLLM / LM Studio) & OpenRouter :free endpoints are $0
        if m.startswith(("ollama/", "ollama_chat/", "lm_studio/", "local/")) or m.endswith(":free"):
            return 0.0
        # (uncached_input_per_1m, cached_input_per_1m, output_per_1m)
        if "gemini-3.1-flash-lite" in m:
            in_r, cache_r, out_r = 0.25, 0.025, 1.50
        elif "gemini-3.5-flash-lite" in m:
            in_r, cache_r, out_r = 0.30, 0.03, 2.50
        elif "gemini-3.8-flash" in m or "gemini-3.6-flash" in m or "gemini-3.5-flash" in m:
            in_r, cache_r, out_r = 0.75, 0.075, 3.75
        elif "gemini-4-neon" in m:
            in_r, cache_r, out_r = 0.50, 0.05, 3.00
        elif "gemini-4-carbon" in m or "gemini-4" in m:
            in_r, cache_r, out_r = 2.00, 0.20, 12.00
        elif "gemini-2.5-flash-lite" in m:
            in_r, cache_r, out_r = 0.10, 0.01, 0.40
        elif "gemini-3" in m and "flash-lite" in m:
            in_r, cache_r, out_r = 0.25, 0.025, 1.50
        elif "gemini-3" in m and "flash" in m:
            in_r, cache_r, out_r = 0.75, 0.075, 3.75
        elif "gemini" in m:
            in_r, cache_r, out_r = 0.30, 0.03, 2.50
        elif "qwen3.7-flash" in m:
            in_r, cache_r, out_r = 0.03, 0.003, 0.13
        elif "qwen3.8-flash" in m:
            in_r, cache_r, out_r = 0.15, 0.03, 0.47
        elif "qwen3.7-plus" in m:
            in_r, cache_r, out_r = 0.32, 0.064, 1.28
        elif "qwen3.7-max" in m:
            in_r, cache_r, out_r = 1.475, 0.295, 4.425
        elif "deepseek-v4.1-flash" in m or (m.startswith("openrouter/") and "deepseek" in m and "pro" not in m):
            in_r, cache_r, out_r = 0.05, 0.008, 0.48
        elif "deepseek" in m:
            # DeepSeek V4 peak window: Mon-Fri 01:00-04:00 & 06:00-10:00 UTC (2x off-peak)
            now_utc = datetime.now(timezone.utc)
            is_peak = now_utc.weekday() < 5 and ((1 <= now_utc.hour < 4) or (6 <= now_utc.hour < 10))
            mult = 2.0 if is_peak else 1.0
            if "v4-pro" in m or "pro" in m:
                in_r, cache_r, out_r = 0.66 * mult, 0.022 * mult, 1.98 * mult
            else:
                in_r, cache_r, out_r = 0.15 * mult, 0.003 * mult, 0.60 * mult
        elif "claude-haiku" in m:
            in_r, cache_r, out_r = 0.80, 0.08, 4.00
        elif "claude-sonnet" in m:
            in_r, cache_r, out_r = 3.00, 0.30, 15.00
        elif "claude-opus" in m:
            in_r, cache_r, out_r = 15.00, 1.50, 75.00
        elif "grok-4.3" in m:
            in_r, cache_r, out_r = 1.25, 0.125, 2.50
        elif "grok-4.7" in m or "grok" in m:
            in_r, cache_r, out_r = 2.00, 0.20, 6.00
        elif m.startswith("groq/"):
            in_r, cache_r, out_r = 0.59, 0.59, 0.79
        elif "gpt-6-luna" in m:
            in_r, cache_r, out_r = 0.10, 0.01, 0.50
        elif "gpt-6.1-terra" in m:
            in_r, cache_r, out_r = 1.00, 0.05, 5.00
        elif "4.1-nano" in m:
            in_r, cache_r, out_r = 0.10, 0.025, 0.40
        elif "4.1-mini" in m:
            in_r, cache_r, out_r = 0.40, 0.10, 1.60
        elif "gpt-4.1" in m:
            in_r, cache_r, out_r = 2.00, 0.50, 8.00
        elif "4o-mini" in m:
            in_r, cache_r, out_r = 0.15, 0.075, 0.60
        elif "gpt-4o" in m:
            in_r, cache_r, out_r = 2.50, 1.25, 10.00
        elif "gpt-5-nano" in m:
            in_r, cache_r, out_r = 0.05, 0.005, 0.40
        elif "gpt-5-mini" in m:
            in_r, cache_r, out_r = 0.25, 0.025, 2.00
        elif "gpt-5" in m:
            in_r, cache_r, out_r = 1.25, 0.125, 10.00
        else:
            in_r, cache_r, out_r = 0.30, 0.03, 2.50

        in_t = max(0, int(input_tokens or 0))
        cached_t = min(in_t, max(0, int(cached_tokens or 0)))
        uncached_t = max(0, in_t - cached_t)
        out_t = max(0, int(output_tokens or 0))
        cost = (uncached_t * in_r + cached_t * cache_r + out_t * out_r) / 1_000_000.0
        return round(cost, 8)

    @staticmethod
    def _percentile(sorted_vals: list[float | int], p: float) -> float:
        if not sorted_vals:
            return 0.0
        n = len(sorted_vals)
        if n == 1:
            return float(sorted_vals[0])
        pos = max(0.0, min(float(n - 1), (p / 100.0) * (n - 1)))
        lo = int(math.floor(pos))
        hi = min(n - 1, lo + 1)
        frac = pos - lo
        return float(sorted_vals[lo]) * (1.0 - frac) + float(sorted_vals[hi]) * frac

    def record_telemetry_event(
        self,
        *,
        event_type: str,
        tag: str = "",
        model: str = "",
        book_hash: str = "",
        book_title: str = "",
        page_number: int = 0,
        input_tokens: int = 0,
        cached_tokens: int = 0,
        output_tokens: int = 0,
        cost_usd: float | None = None,
        latency_ms: int = 0,
        cache_hit: bool = False,
        word_count: int = 0,
        avg_confidence: float = 0.0,
        deskew_angle: float = 0.0,
        status: str = "ok",
    ) -> None:
        now = self._utc_timestamp()
        day_key = now[:10]
        if cost_usd is None and event_type == "ai" and not cache_hit:
            cost_usd = self.estimate_ai_cost_usd(model, input_tokens, cached_tokens, output_tokens)
        safe_cost = max(0.0, float(cost_usd or 0.0))
        try:
            with self._db_lock, self._connect() as connection:
                connection.execute(
                    """
                    INSERT INTO telemetry_events (
                        created_at, day_key, event_type, tag, model,
                        book_hash, book_title, page_number,
                        input_tokens, cached_tokens, output_tokens, cost_usd,
                        latency_ms, cache_hit, word_count, avg_confidence, deskew_angle, status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        now,
                        day_key,
                        str(event_type or "ai")[:32],
                        str(tag or "")[:64],
                        str(model or "")[:64],
                        str(book_hash or "")[:128],
                        str(book_title or "")[:200],
                        max(0, int(page_number or 0)),
                        max(0, int(input_tokens or 0)),
                        max(0, int(cached_tokens or 0)),
                        max(0, int(output_tokens or 0)),
                        safe_cost,
                        max(0, int(latency_ms or 0)),
                        1 if cache_hit else 0,
                        max(0, int(word_count or 0)),
                        round(max(0.0, min(1.0, float(avg_confidence or 0.0))), 4),
                        round(float(deskew_angle or 0.0), 2),
                        str(status or "ok")[:32],
                    ),
                )
        except Exception:
            pass

    def record_telemetry_batch(self, events: list[dict[str, Any]]) -> int:
        if not events:
            return 0
        now = self._utc_timestamp()
        day_key = now[:10]
        rows_to_insert: list[tuple[Any, ...]] = []
        for ev in events[:200]:
            if not isinstance(ev, dict):
                continue
            ev_type = str(ev.get("eventType") or ev.get("event_type") or "cache")[:32]
            rows_to_insert.append(
                (
                    now,
                    day_key,
                    ev_type,
                    str(ev.get("tag") or "")[:64],
                    str(ev.get("model") or "")[:64],
                    str(ev.get("bookHash") or ev.get("book_hash") or "")[:128],
                    str(ev.get("bookTitle") or ev.get("book_title") or "")[:200],
                    max(0, int(ev.get("pageNumber") or ev.get("page_number") or 0)),
                    max(0, int(ev.get("inputTokens") or 0)),
                    max(0, int(ev.get("cachedTokens") or 0)),
                    max(0, int(ev.get("outputTokens") or 0)),
                    max(0.0, float(ev.get("costUsd") or 0.0)),
                    max(0, int(ev.get("latencyMs") or ev.get("latency_ms") or 0)),
                    1 if ev.get("cacheHit") or ev.get("cache_hit") else 0,
                    max(0, int(ev.get("wordCount") or 0)),
                    round(max(0.0, min(1.0, float(ev.get("avgConfidence") or 0.0))), 4),
                    round(float(ev.get("deskewAngle") or 0.0), 2),
                    str(ev.get("status") or "ok")[:32],
                )
            )
        if not rows_to_insert:
            return 0
        with self._db_lock, self._connect() as connection:
            connection.executemany(
                """
                INSERT INTO telemetry_events (
                    created_at, day_key, event_type, tag, model,
                    book_hash, book_title, page_number,
                    input_tokens, cached_tokens, output_tokens, cost_usd,
                    latency_ms, cache_hit, word_count, avg_confidence, deskew_angle, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                rows_to_insert,
            )
        return len(rows_to_insert)

    def clear_telemetry(self) -> int:
        with self._db_lock, self._connect() as connection:
            cur = connection.execute("DELETE FROM telemetry_events")
            return int(cur.rowcount or 0)

    def get_analytics_summary(
        self,
        *,
        days: int = 30,
        session_meta: dict[str, dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Aggregate token spend, latency percentiles, cache ROI, and SQLite storage health."""
        from datetime import timedelta

        now_dt = datetime.now(timezone.utc)
        today_key = now_dt.strftime("%Y-%m-%d")
        safe_days = int(days or 0)
        cutoff_day = ""
        if safe_days > 0:
            cutoff_day = (now_dt - timedelta(days=max(0, safe_days - 1))).strftime("%Y-%m-%d")

        with self._db_lock, self._connect() as connection:
            if cutoff_day:
                ev_rows = connection.execute(
                    """
                    SELECT *
                    FROM telemetry_events
                    WHERE day_key >= ?
                    ORDER BY created_at DESC
                    """,
                    (cutoff_day,),
                ).fetchall()
            else:
                ev_rows = connection.execute(
                    "SELECT * FROM telemetry_events ORDER BY created_at DESC"
                ).fetchall()

            meta_rows = connection.execute(
                "SELECT pdf_hash, filename, title, page_count FROM pdf_cache_meta"
            ).fetchall()
            cache_rows = connection.execute(
                """
                SELECT pdf_hash, page_number, provider, LENGTH(payload_json) AS payload_bytes, payload_json, created_at
                FROM page_ocr_cache
                ORDER BY created_at DESC
                """
            ).fetchall()

        meta_map: dict[str, dict[str, Any]] = {}
        for r in meta_rows:
            meta_map[str(r["pdf_hash"])] = {
                "filename": str(r["filename"] or ""),
                "title": str(r["title"] or ""),
                "pageCount": int(r["page_count"] or 0),
            }
        if session_meta:
            for p_hash, info in session_meta.items():
                m = meta_map.setdefault(p_hash, {"filename": "", "title": "", "pageCount": 0})
                if not m["filename"] and info.get("filename"):
                    m["filename"] = str(info["filename"])
                if not m["title"] and info.get("title"):
                    m["title"] = str(info["title"])
                if not m["pageCount"] and info.get("pageCount"):
                    m["pageCount"] = int(info["pageCount"])

        # 1. Aggregate telemetry events
        total_cost_usd = 0.0
        today_cost_usd = 0.0
        total_in = 0
        total_cached_in = 0
        total_out = 0
        ai_live_calls = 0
        ai_ram_hits = 0
        ai_errors = 0
        ocr_live_scans = 0
        ocr_cache_hits = 0
        client_cache_hits = 0
        client_cache_misses = 0

        daily_map: dict[str, dict[str, Any]] = {}
        if safe_days > 0 and safe_days <= 90:
            for d_off in range(safe_days - 1, -1, -1):
                dk = (now_dt - timedelta(days=d_off)).strftime("%Y-%m-%d")
                daily_map[dk] = {
                    "day": dk,
                    "preloadUsd": 0.0,
                    "wordUsd": 0.0,
                    "otherUsd": 0.0,
                    "totalUsd": 0.0,
                    "inputTokens": 0,
                    "cachedTokens": 0,
                    "outputTokens": 0,
                    "aiCalls": 0,
                    "ocrScans": 0,
                    "cacheHits": 0,
                    "cacheMisses": 0,
                }

        def ensure_day(dk: str) -> dict[str, Any]:
            if dk not in daily_map:
                daily_map[dk] = {
                    "day": dk,
                    "preloadUsd": 0.0,
                    "wordUsd": 0.0,
                    "otherUsd": 0.0,
                    "totalUsd": 0.0,
                    "inputTokens": 0,
                    "cachedTokens": 0,
                    "outputTokens": 0,
                    "aiCalls": 0,
                    "ocrScans": 0,
                    "cacheHits": 0,
                    "cacheMisses": 0,
                }
            return daily_map[dk]

        by_feature: dict[str, dict[str, Any]] = {}
        latencies: dict[str, list[int]] = {}
        spend_by_book: dict[str, dict[str, Any]] = {}
        recent_events: list[dict[str, Any]] = []

        for r in ev_rows:
            ev_type = str(r["event_type"])
            tag = str(r["tag"] or "other")
            day_k = str(r["day_key"])
            d_bucket = ensure_day(day_k)
            is_hit = bool(r["cache_hit"])
            lat = int(r["latency_ms"] or 0)
            in_t = int(r["input_tokens"] or 0)
            c_t = int(r["cached_tokens"] or 0)
            out_t = int(r["output_tokens"] or 0)
            cost = float(r["cost_usd"] or 0.0)
            b_hash = str(r["book_hash"] or "")
            b_title = str(r["book_title"] or "")
            st = str(r["status"] or "ok")

            if ev_type == "ai":
                if st != "ok":
                    ai_errors += 1
                elif is_hit:
                    ai_ram_hits += 1
                else:
                    ai_live_calls += 1
                    total_cost_usd += cost
                    if day_k == today_key:
                        today_cost_usd += cost
                    total_in += in_t
                    total_cached_in += c_t
                    total_out += out_t

                    d_bucket["totalUsd"] += cost
                    d_bucket["inputTokens"] += in_t
                    d_bucket["cachedTokens"] += c_t
                    d_bucket["outputTokens"] += out_t
                    d_bucket["aiCalls"] += 1
                    if tag in {"preload", "fill"}:
                        d_bucket["preloadUsd"] += cost
                    elif tag == "word":
                        d_bucket["wordUsd"] += cost
                    else:
                        d_bucket["otherUsd"] += cost

                    feat = by_feature.setdefault(
                        tag,
                        {
                            "tag": tag,
                            "calls": 0,
                            "inputTokens": 0,
                            "cachedTokens": 0,
                            "outputTokens": 0,
                            "costUsd": 0.0,
                            "_lats": [],
                        },
                    )
                    feat["calls"] += 1
                    feat["inputTokens"] += in_t
                    feat["cachedTokens"] += c_t
                    feat["outputTokens"] += out_t
                    feat["costUsd"] += cost
                    if lat > 0:
                        feat["_lats"].append(lat)
                        latencies.setdefault(f"ai:{tag}", []).append(lat)

                    book_k = b_hash or b_title
                    if book_k:
                        sb = spend_by_book.setdefault(book_k, {"costUsd": 0.0, "aiCalls": 0, "tokens": 0})
                        sb["costUsd"] += cost
                        sb["aiCalls"] += 1
                        sb["tokens"] += in_t + out_t

            elif ev_type == "ocr":
                if is_hit:
                    ocr_cache_hits += 1
                else:
                    ocr_live_scans += 1
                    d_bucket["ocrScans"] += 1
                    if lat > 0:
                        latencies.setdefault(f"ocr:{tag}", []).append(lat)

            elif ev_type == "cache":
                if is_hit:
                    client_cache_hits += 1
                    d_bucket["cacheHits"] += 1
                else:
                    client_cache_misses += 1
                    d_bucket["cacheMisses"] += 1

            if ev_type in {"ai", "ocr"} and len(recent_events) < 60:
                recent_events.append(
                    {
                        "id": int(r["id"]),
                        "createdAt": str(r["created_at"]),
                        "eventType": ev_type,
                        "tag": tag,
                        "model": str(r["model"] or ""),
                        "bookTitle": b_title or (meta_map.get(b_hash, {}).get("title") or meta_map.get(b_hash, {}).get("filename") or ""),
                        "pageNumber": int(r["page_number"] or 0),
                        "inputTokens": in_t,
                        "cachedTokens": c_t,
                        "outputTokens": out_t,
                        "costUsd": round(cost, 6),
                        "latencyMs": lat,
                        "cacheHit": is_hit,
                        "wordCount": int(r["word_count"] or 0),
                        "avgConfidence": float(r["avg_confidence"] or 0.0),
                        "deskewAngle": float(r["deskew_angle"] or 0.0),
                        "status": st,
                    }
                )

        # 2. Aggregate SQLite Storage, OCR Confidence & Deskew stats across all cached pages
        books_storage: dict[str, dict[str, Any]] = {}
        total_sqlite_payload_bytes = 0
        all_page_confs: list[float] = []
        deskewed_pages_count = 0
        total_ocr_cached_pages = 0

        for row in cache_rows:
            total_ocr_cached_pages += 1
            p_hash = str(row["pdf_hash"])
            p_bytes = int(row["payload_bytes"] or 0)
            total_sqlite_payload_bytes += p_bytes
            meta = meta_map.get(p_hash, {})
            title = meta.get("title") or (meta.get("filename") or "").removesuffix(".pdf") or f"PDF #{p_hash[:10]}"

            b_stat = books_storage.setdefault(
                p_hash,
                {
                    "pdfHash": p_hash,
                    "title": title,
                    "filename": meta.get("filename") or "",
                    "pagesCached": 0,
                    "totalWords": 0,
                    "sqliteBytes": 0,
                    "deskewedPages": 0,
                    "_confSum": 0.0,
                    "_confCnt": 0,
                    "aiCostUsd": round(spend_by_book.get(p_hash, {}).get("costUsd", 0.0), 6),
                    "aiCalls": int(spend_by_book.get(p_hash, {}).get("aiCalls", 0)),
                },
            )
            b_stat["pagesCached"] += 1
            b_stat["sqliteBytes"] += p_bytes

            try:
                pl = json.loads(str(row["payload_json"]))
                words = pl.get("words") if isinstance(pl, dict) else None
                if isinstance(words, list):
                    b_stat["totalWords"] += len(words)
                    confs = [float(w.get("confidence", 0.0) or 0.0) for w in words if float(w.get("confidence", 0.0) or 0.0) > 0]
                    if confs:
                        avg_c = sum(confs) / len(confs)
                        b_stat["_confSum"] += avg_c
                        b_stat["_confCnt"] += 1
                        all_page_confs.append(avg_c)
                qual = pl.get("quality") if isinstance(pl, dict) else None
                if isinstance(qual, dict) and qual.get("deskewApplied"):
                    deskewed_pages_count += 1
                    b_stat["deskewedPages"] += 1
            except Exception:
                pass

        storage_by_book = []
        for b in books_storage.values():
            cnt = b.pop("_confCnt")
            csum = b.pop("_confSum")
            b["avgConfidence"] = round(csum / cnt, 4) if cnt > 0 else 0.0
            storage_by_book.append(b)
        storage_by_book.sort(key=lambda x: x["sqliteBytes"], reverse=True)

        # 3. Format feature breakdown & latency percentiles
        feature_breakdown = []
        for feat in by_feature.values():
            ls = sorted(feat.pop("_lats"))
            feat["costUsd"] = round(feat["costUsd"], 6)
            feat["p50Ms"] = int(round(self._percentile(ls, 50)))
            feat["p95Ms"] = int(round(self._percentile(ls, 95)))
            feat["avgMs"] = int(round(sum(ls) / len(ls))) if ls else 0
            feature_breakdown.append(feat)
        feature_breakdown.sort(key=lambda x: x["costUsd"], reverse=True)

        latency_benchmarks = []
        label_map = {
            "ai:word": "Single-Word AI Lookup",
            "ai:preload": "Full-Page Preload AI",
            "ai:fill": "Partial-Page Backfill AI",
            "ai:sentence": "Sentence Analysis AI",
            "ai:box": "Box Explanation AI",
            "ai:tashkil": "Page Tashkil AI",
            "ai:reread": "Manual Word Re-read AI",
            "ai:handwriting": "Handwriting Lasso AI",
            "ocr:surya": "Surya Local OCR (Page)",
            "ocr:google_vision": "Google Cloud Vision OCR",
            "ocr:google_document_ai": "Document AI OCR",
        }
        for key, ls_raw in sorted(latencies.items()):
            ls = sorted(ls_raw)
            if not ls:
                continue
            latency_benchmarks.append(
                {
                    "key": key,
                    "label": label_map.get(key, key),
                    "count": len(ls),
                    "p50Ms": int(round(self._percentile(ls, 50))),
                    "p95Ms": int(round(self._percentile(ls, 95))),
                    "maxMs": int(ls[-1]),
                }
            )

        # Daily series sorted chronologically
        daily_series = sorted(daily_map.values(), key=lambda x: x["day"])
        for row_d in daily_series:
            row_d["preloadUsd"] = round(row_d["preloadUsd"], 6)
            row_d["wordUsd"] = round(row_d["wordUsd"], 6)
            row_d["otherUsd"] = round(row_d["otherUsd"], 6)
            row_d["totalUsd"] = round(row_d["totalUsd"], 6)

        # Estimate active days for 30-day burn projection
        active_spend_days = sum(1 for r in daily_series if r["totalUsd"] > 0)
        projected_30d_usd = (total_cost_usd / active_spend_days * 30.0) if active_spend_days > 0 else 0.0

        # Estimate money saved by caching:
        # - Cached input token discount (saved $0.30/1M vs uncached input on gpt-4.1-mini)
        # - Client 0ms word cache hits + server AI RAM hits (each avoiding a ~$0.00088 single-word call)
        avg_word_cost = 0.00088
        word_feat = by_feature.get("word")
        if word_feat and word_feat["calls"] >= 3 and word_feat["costUsd"] > 0:
            avg_word_cost = word_feat["costUsd"] / word_feat["calls"]
        cached_prompt_savings_usd = (total_cached_in * 0.30) / 1_000_000.0
        hit_savings_usd = (client_cache_hits + ai_ram_hits) * avg_word_cost
        total_client_lookups = client_cache_hits + client_cache_misses
        cache_hit_rate = (client_cache_hits / total_client_lookups) if total_client_lookups > 0 else 0.0

        db_bytes = 0
        try:
            if self.db_path.exists():
                db_bytes = int(self.db_path.stat().st_size)
        except OSError:
            pass

        return {
            "ok": True,
            "days": safe_days,
            "todayKey": today_key,
            "kpis": {
                "totalCostUsd": round(total_cost_usd, 6),
                "todayCostUsd": round(today_cost_usd, 6),
                "projected30dUsd": round(projected_30d_usd, 4),
                "totalInputTokens": total_in,
                "totalCachedTokens": total_cached_in,
                "totalOutputTokens": total_out,
                "aiLiveCalls": ai_live_calls,
                "aiRamHits": ai_ram_hits,
                "aiErrors": ai_errors,
                "ocrLiveScans": ocr_live_scans,
                "ocrCacheHits": ocr_cache_hits,
                "clientCacheHits": client_cache_hits,
                "clientCacheMisses": client_cache_misses,
                "cacheHitRate": round(cache_hit_rate, 4),
                "estimatedSavedUsd": round(hit_savings_usd + cached_prompt_savings_usd, 6),
                "avgWordCostUsd": round(avg_word_cost, 6),
                "sqliteDbBytes": db_bytes,
                "sqlitePayloadBytes": total_sqlite_payload_bytes,
                "totalOcrCachedPages": total_ocr_cached_pages,
                "deskewedPagesCount": deskewed_pages_count,
                "overallAvgConfidence": round(sum(all_page_confs) / len(all_page_confs), 4) if all_page_confs else 0.0,
            },
            "dailySeries": daily_series,
            "featureBreakdown": feature_breakdown,
            "latencyBenchmarks": latency_benchmarks,
            "storageByBook": storage_by_book,
            "recentEvents": recent_events,
        }


    def _increment_usage(self, provider: str) -> None:
        month = self._utc_month()
        now = self._utc_timestamp()
        with self._db_lock, self._connect() as connection:
            connection.execute(
                """
                INSERT INTO page_ocr_usage (month_key, provider, pages, updated_at)
                VALUES (?, ?, 1, ?)
                ON CONFLICT(month_key, provider)
                DO UPDATE SET pages = pages + 1, updated_at = excluded.updated_at
                """,
                (month, provider, now),
            )

    def _enforce_monthly_limit(self, provider: str) -> None:
        if provider not in CLOUD_PROVIDERS or self.monthly_page_limit <= 0:
            return
        used = sum(self.usage().get(key, 0) for key in CLOUD_PROVIDERS)
        if used >= self.monthly_page_limit:
            raise PageOcrMonthlyLimitExceeded(
                "The configured monthly cloud OCR page limit has been reached. "
                "Increase CAPTIONREADER_OCR_MONTHLY_PAGE_LIMIT only after checking your Google Cloud billing dashboard."
            )

    def _get_cached(
        self,
        *,
        pdf_hash: str,
        page_number: int,
        descriptor: ProviderDescriptor,
        language_key: str,
        render_scale: float,
    ) -> dict[str, Any] | None:
        with self._db_lock, self._connect() as connection:
            row = connection.execute(
                """
                SELECT payload_json
                FROM page_ocr_cache
                WHERE pdf_hash = ?
                  AND page_number = ?
                  AND provider = ?
                  AND provider_version = ?
                  AND language_key = ?
                  AND render_scale = ?
                """,
                (
                    pdf_hash,
                    page_number,
                    descriptor.key,
                    descriptor.version,
                    language_key,
                    round(render_scale, 3),
                ),
            ).fetchone()
        if row is None:
            return None
        payload = json.loads(str(row["payload_json"]))
        if descriptor.key == "surya" and not payload.get("words"):
            return None
        payload["cached"] = True
        return payload
    def _get_compatible_cached_page(
        self, *, pdf_hash: str, page_number: int, image_width: int,
        image_height: int, descriptor: ProviderDescriptor, language_key: str,
    ) -> dict[str, Any] | None:
        """Reuse a migrated page across provider versions and rendering scales.

        Only an identical PDF fingerprint/page and compatible aspect ratio are safe.
        Explicit rescans bypass this method. The original provider metadata is retained.
        """
        if image_width <= 0 or image_height <= 0:
            return None
        with self._db_lock, self._connect() as conn:
            rows = conn.execute(
                """SELECT provider,provider_version,payload_json,image_width,image_height FROM page_ocr_cache
                WHERE pdf_hash=? AND page_number=?
                ORDER BY (provider=? AND language_key=?) DESC, (language_key=?) DESC,
                         created_at DESC, render_scale DESC""",
                (pdf_hash, page_number, descriptor.key, language_key, language_key),
            ).fetchall()
        for row in rows:
            try:
                if row['provider'] == 'surya' and row['provider_version'] != descriptor.version:
                    continue
                if row['image_width'] <= 0 or row['image_height'] <= 0:
                    continue
                if abs((row['image_width'] / row['image_height']) / (image_width / image_height) - 1) > 0.02:
                    continue
                payload = json.loads(row['payload_json'])
                if (
                    payload.get('ok') is False
                    or payload.get('page') != page_number
                    or not isinstance(payload.get('words'), list)
                    or len(payload['words']) == 0
                ):
                    continue
                if not all(isinstance(w, dict) and isinstance(w.get('text'), str) and w['text'].strip()
                    and isinstance(w.get('polygon'), list) and len(w['polygon']) >= 3
                    and all(isinstance(p, dict) and isinstance(p.get('x'), (int,float)) and isinstance(p.get('y'), (int,float))
                            and 0 <= p['x'] <= 1 and 0 <= p['y'] <= 1 for p in w['polygon'])
                    for w in payload['words']):
                    continue
                payload['cached'] = True
                payload['reusedExistingPage'] = True
                return payload
            except (ValueError, TypeError, AttributeError, KeyError):
                continue
        return None

    def _save_cached(
        self,
        *,
        pdf_hash: str,
        page_number: int,
        descriptor: ProviderDescriptor,
        language_key: str,
        render_scale: float,
        image_width: int,
        image_height: int,
        payload: dict[str, Any],
    ) -> None:
        with self._db_lock, self._connect() as connection:
            connection.execute(
                """
                INSERT OR REPLACE INTO page_ocr_cache (
                    pdf_hash,
                    page_number,
                    provider,
                    provider_version,
                    language_key,
                    render_scale,
                    image_width,
                    image_height,
                    payload_json,
                    created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pdf_hash,
                    page_number,
                    descriptor.key,
                    descriptor.version,
                    language_key,
                    round(render_scale, 3),
                    int(image_width),
                    int(image_height),
                    json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                    self._utc_timestamp(),
                ),
            )

    @classmethod
    def _estimate_deskew_angle(cls, gray_arr: Any, max_angle: float = 6.0) -> tuple[float, float]:
        """Estimate small page skew angle (degrees CCW to straighten) via horizontal projection variance."""
        try:
            import numpy as np
            from PIL import Image
        except Exception:
            return 0.0, 1.0

        h, w = gray_arr.shape[:2]
        if h < 120 or w < 120:
            return 0.0, 1.0

        target_w = min(w, 320)
        scale = target_w / float(w)
        target_h = max(60, int(round(h * scale)))
        pil_small = Image.fromarray(gray_arr).resize((target_w, target_h), Image.BILINEAR)
        small = np.asarray(pil_small, dtype=np.float32)

        # Crop outer 4% border so dark scanner borders do not bias horizontal projections
        mx = max(4, int(target_w * 0.04))
        my = max(4, int(target_h * 0.04))
        inner = small[my:target_h - my, mx:target_w - mx]
        if inner.size == 0:
            return 0.0, 1.0

        bg = float(np.percentile(inner, 90))
        thresh = min(220.0, max(90.0, bg - 35.0))
        ink = (inner < thresh).astype(np.uint8) * 255
        ink_ratio = float(np.count_nonzero(ink)) / float(ink.size)
        if ink_ratio < 0.002 or ink_ratio > 0.60:
            return 0.0, 1.0

        ink_img = Image.fromarray(ink, mode="L")

        def score_angle(deg: float, fine: bool = False) -> float:
            if abs(deg) < 1e-6:
                arr = ink
            else:
                rot = ink_img.rotate(
                    deg,
                    resample=Image.BILINEAR if fine else Image.NEAREST,
                    expand=False,
                    fillcolor=0,
                )
                arr = np.asarray(rot)
            row_sums = arr.sum(axis=1, dtype=np.float32)
            return float(np.var(row_sums))

        zero_score = score_angle(0.0, fine=True)
        if zero_score <= 1e-6:
            return 0.0, 1.0

        best_angle = 0.0
        best_score = zero_score
        steps = int(round(max_angle * 2))
        for k in range(-steps, steps + 1):
            deg = k * 0.5
            sc = score_angle(deg, fine=False)
            if sc > best_score:
                best_score = sc
                best_angle = deg

        coarse_best = best_angle
        best_score = zero_score
        best_angle = 0.0
        for k in range(-5, 6):
            deg = round(coarse_best + k * 0.1, 2)
            if abs(deg) > max_angle:
                continue
            sc = score_angle(deg, fine=True)
            if sc > best_score:
                best_score = sc
                best_angle = deg

        gain = best_score / zero_score
        if abs(best_angle) < 0.4 or gain < 1.03:
            return 0.0, gain
        return best_angle, gain

    @classmethod
    def _prepare_deskewed_image(
        cls,
        image_bytes: bytes,
        image_width: int,
        image_height: int,
    ) -> tuple[bytes, int, int, float, float]:
        """Auto-straighten tilted scanned pages before OCR; leaves straight pages untouched."""
        try:
            import numpy as np
            from PIL import Image
        except Exception:
            return image_bytes, int(image_width), int(image_height), 0.0, 1.0

        try:
            with Image.open(io.BytesIO(image_bytes)) as opened:
                rgb_img = opened.convert("RGB")
                orig_w, orig_h = rgb_img.size
                gray_arr = np.asarray(rgb_img.convert("L"), dtype=np.uint8)
                angle_deg, gain = cls._estimate_deskew_angle(gray_arr)
                if abs(angle_deg) < 0.4:
                    return image_bytes, int(image_width or orig_w), int(image_height or orig_h), 0.0, gain

                bg_lum = int(round(min(255.0, max(210.0, float(np.percentile(gray_arr, 90))))))
                rotated = rgb_img.rotate(
                    angle_deg,
                    resample=Image.BICUBIC,
                    expand=True,
                    fillcolor=(bg_lum, bg_lum, bg_lum),
                )
                rot_w, rot_h = rotated.size
                buf = io.BytesIO()
                rotated.save(buf, format="PNG")
                return buf.getvalue(), int(rot_w), int(rot_h), float(angle_deg), float(gain)
        except Exception:
            return image_bytes, int(image_width), int(image_height), 0.0, 1.0

    @classmethod
    def _find_margin_watermark_strips(cls, gray: Any) -> list[tuple[int, int]]:
        """Detect narrow vertical margin watermark strips (e.g. rotated 'Twitter: @ketab_n',
        vertical URLs, or scanner spine edges) on the outer left/right 14% of the page.
        Returns list of (x0, x1) column ranges to erase."""
        import numpy as np

        h, w = gray.shape[:2]
        if h < 120 or w < 200:
            return []
        thresh = cls._ink_threshold(gray)
        ink = gray < thresh
        col_counts = ink.sum(axis=0)
        # Allow slightly wider outer scan (14%) for pages with generous white borders,
        # while capping any single watermark strip to <= 6.5% of page width.
        max_wm_width = max(18, int(round(w * 0.065)))
        outer_scan = max(32, int(round(w * 0.14)))
        min_gutter = max(14, int(round(w * 0.012)))
        strips: list[tuple[int, int]] = []

        def _scan_edge(counts: Any) -> tuple[int, int] | None:
            n_c = len(counts)
            start = -1
            for idx in range(min(n_c, outer_scan)):
                if int(counts[idx]) > 1:
                    start = idx
                    break
            if start < 0:
                return None
            # Walk across the candidate outer strip until a clean vertical whitespace gutter appears
            end = start + 1
            zero_run = 0
            idx = start + 1
            limit = min(n_c, start + max_wm_width + min_gutter + 4)
            while idx < limit:
                if int(counts[idx]) <= 1:
                    zero_run += 1
                    if zero_run >= min_gutter:
                        strip_w = end - start
                        if 2 <= strip_w <= max_wm_width:
                            return (start, end)
                        return None
                else:
                    zero_run = 0
                    end = idx + 1
                    if end - start > max_wm_width:
                        return None
                idx += 1
            return None

        # LEFT outer edge
        left_s = _scan_edge(col_counts)
        if left_s is not None:
            s0, s1 = left_s
            wm_rows = np.flatnonzero(ink[:, s0:s1].any(axis=1))
            if len(wm_rows):
                v_span = int(wm_rows[-1]) - int(wm_rows[0]) + 1
                strip_w = max(1, s1 - s0)
                # Confirm vertical aspect (tall & narrow strip, not a normal horizontal word)
                if v_span >= max(75, int(h * 0.09)) and v_span >= strip_w * 2.0:
                    strips.append((max(0, s0 - 2), min(w, s1 + 2)))

        # RIGHT outer edge
        right_s = _scan_edge(col_counts[::-1])
        if right_s is not None:
            rs0, rs1 = right_s
            x0_r, x1_r = w - rs1, w - rs0
            wm_rows = np.flatnonzero(ink[:, x0_r:x1_r].any(axis=1))
            if len(wm_rows):
                v_span = int(wm_rows[-1]) - int(wm_rows[0]) + 1
                strip_w = max(1, x1_r - x0_r)
                if v_span >= max(75, int(h * 0.09)) and v_span >= strip_w * 2.0:
                    strips.append((max(0, x0_r - 2), min(w, x1_r + 2)))

        return strips

    @classmethod
    def _clean_image_bytes_for_ocr(cls, image_bytes: bytes) -> tuple[bytes, dict[str, Any]]:
        """Erase outer-margin vertical watermarks and faint translucent background watermarks
        directly on the OCR copy of the page BEFORE any OCR engine (Surya, Vision, Document AI) runs.
        The displayed PDF shown to the user is never modified."""
        try:
            import numpy as np
            from PIL import Image
        except Exception:
            return image_bytes, {}

        try:
            with Image.open(io.BytesIO(image_bytes)) as opened:
                rgb_img = opened.convert("RGB")
                rgb = np.asarray(rgb_img, dtype=np.uint8).copy()
                gray = np.asarray(rgb_img.convert("L"), dtype=np.uint8).copy()
        except Exception:
            return image_bytes, {}

        h, w = gray.shape[:2]
        if h < 120 or w < 200:
            return image_bytes, {}

        modified = False
        meta: dict[str, Any] = {}

        # Estimate clean paper background RGB from brightest 92nd percentile
        bg_r = int(round(min(255.0, max(230.0, float(np.percentile(rgb[:, :, 0], 92))))))
        bg_g = int(round(min(255.0, max(230.0, float(np.percentile(rgb[:, :, 1], 92))))))
        bg_b = int(round(min(255.0, max(230.0, float(np.percentile(rgb[:, :, 2], 92))))))

        # Pass 1: Erase outer-margin vertical watermark strips (e.g. rotated Twitter: @ketab_n)
        strips = cls._find_margin_watermark_strips(gray)
        if strips:
            for s0, s1 in strips:
                rgb[:, s0:s1, 0] = bg_r
                rgb[:, s0:s1, 1] = bg_g
                rgb[:, s0:s1, 2] = bg_b
                gray[:, s0:s1] = int(round(0.299 * bg_r + 0.587 * bg_g + 0.114 * bg_b))
            modified = True
            meta["marginStrips"] = [[int(a), int(b)] for a, b in strips]

        # Pass 2: Gently erase faint translucent diagonal watermarks on clean dark-ink pages
        # (only whitens very light gray/pastel pixels far from real dark text strokes, preserving anti-aliasing)
        bg_lum = float(np.percentile(gray, 92))
        if bg_lum >= 225.0:
            dark_text = gray < 155
            dark_count = int(dark_text.sum())
            faint_mask = (gray >= 198) & (gray < int(bg_lum - 10))
            faint_count = int(faint_mask.sum())
            if dark_count >= 500 and faint_count >= 1500:
                try:
                    import cv2

                    # Protect a 4px halo around all real dark text so letter anti-aliasing is untouched
                    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
                    protected = cv2.dilate(dark_text.astype(np.uint8), kernel) > 0
                    erase_faint = faint_mask & (~protected)
                    erased_px = int(erase_faint.sum())
                    if erased_px >= 1200:
                        rgb[erase_faint, 0] = bg_r
                        rgb[erase_faint, 1] = bg_g
                        rgb[erase_faint, 2] = bg_b
                        modified = True
                        meta["faintWatermarkPixels"] = erased_px
                except Exception:
                    pass

        if not modified:
            return image_bytes, {}

        buf = io.BytesIO()
        Image.fromarray(rgb, mode="RGB").save(buf, format="PNG")
        return buf.getvalue(), meta

    @staticmethod
    def _is_watermark_text(text: str) -> bool:
        s = " ".join(str(text or "").split()).strip()
        if not s:
            return False
        if WATERMARK_PHRASE_RE.search(s):
            # Only classify as watermark block if the whole text is short/watermark-heavy
            if len(s) <= 120:
                return True
        if WATERMARK_URL_OR_HANDLE_RE.search(s):
            remainder = WATERMARK_URL_OR_HANDLE_RE.sub("", s)
            remainder_alnum = "".join(ch for ch in remainder if ch.isalnum())
            if len(remainder_alnum) <= 6:
                return True
        return False

    @staticmethod
    def _strip_inline_watermarks(text: str) -> str:
        s = str(text or "")
        if not s:
            return ""
        # Strip inline social handles / URLs (e.g., Twitter: @ketab_n, t.me/..., https://...)
        cleaned = WATERMARK_URL_OR_HANDLE_RE.sub(" ", s)
        # Strip bare "Twitter:" / "Telegram:" labels if left dangling next to an Arabic paragraph
        cleaned = re.sub(r"\b(?:Twitter|Telegram|Facebook|Instagram)\s*[:：]", " ", cleaned, flags=re.IGNORECASE)
        return " ".join(cleaned.split()).strip()

    @classmethod
    def _filter_watermark_words(cls, words: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Drop any residual watermark word polygons (rotated margin strips, @handles, URLs)
        regardless of which OCR provider produced them."""
        if not words:
            return []
        kept: list[dict[str, Any]] = []
        for w in words:
            txt = str(w.get("text") or "").strip()
            if not txt:
                continue
            box = w.get("bboxRatio") or {}
            x0 = float(box.get("x0", 0.0))
            y0 = float(box.get("y0", 0.0))
            x1 = float(box.get("x1", x0))
            y1 = float(box.get("y1", y0))
            bw = max(0.0, x1 - x0)
            bh = max(0.0, y1 - y0)
            # 1) Drop vertically rotated glyphs/words trapped in outer 9% left/right margins
            in_outer_margin = (x1 <= 0.095) or (x0 >= 0.905)
            if in_outer_margin and bw > 0 and bh >= bw * 2.4 and bh >= 0.035:
                continue
            # 2) Drop explicit URL / @handle / social watermark tokens
            if cls._is_watermark_text(txt):
                continue
            kept.append(w)
        return kept

    @classmethod
    def _unrotate_words_from_deskew(
        cls,
        words: list[dict[str, Any]],
        *,
        orig_width: int,
        orig_height: int,
        rot_width: int,
        rot_height: int,
        angle_deg: float,
    ) -> list[dict[str, Any]]:
        """Map normalized word polygons from deskewed image space back onto the original tilted page."""
        if abs(angle_deg) < 1e-6 or orig_width <= 0 or orig_height <= 0 or rot_width <= 0 or rot_height <= 0:
            return words

        rad = math.radians(angle_deg)
        c, s = math.cos(rad), math.sin(rad)
        half_rw, half_rh = rot_width / 2.0, rot_height / 2.0
        half_ow, half_oh = orig_width / 2.0, orig_height / 2.0

        def map_pt(pt: dict[str, Any]) -> dict[str, float]:
            x2 = float(pt.get("x", 0.0)) * rot_width
            y2 = float(pt.get("y", 0.0)) * rot_height
            dx2 = x2 - half_rw
            dy2 = y2 - half_rh
            dx1 = dx2 * c - dy2 * s
            dy1 = dx2 * s + dy2 * c
            nx = max(0.0, min(1.0, (dx1 + half_ow) / orig_width))
            ny = max(0.0, min(1.0, (dy1 + half_oh) / orig_height))
            return {"x": round(nx, 6), "y": round(ny, 6)}

        mapped_words: list[dict[str, Any]] = []
        for word in words:
            item = dict(word)
            poly = item.get("polygon") or []
            if len(poly) < 3:
                box = item.get("bboxRatio") or {}
                x0 = float(box.get("x0", 0.0))
                y0 = float(box.get("y0", 0.0))
                x1 = float(box.get("x1", x0))
                y1 = float(box.get("y1", y0))
                poly = [
                    {"x": x0, "y": y0},
                    {"x": x1, "y": y0},
                    {"x": x1, "y": y1},
                    {"x": x0, "y": y1},
                ]
            mapped_poly = [map_pt(p) for p in poly]
            item["polygon"] = mapped_poly
            item["bboxRatio"] = cls._polygon_bbox(mapped_poly)
            mapped_words.append(item)
        return mapped_words

    def map_page(
        self,
        *,
        pdf_hash: str,
        page_number: int,
        image_bytes: bytes,
        image_width: int,
        image_height: int,
        provider: str,
        language_hints: Iterable[str],
        render_scale: float,
        force: bool = False,
        merge_arabic_fragments: bool = True,
        reuse_existing: bool = False,
        before_provider: Any | None = None,
    ) -> dict[str, Any]:
        t_start = time.perf_counter()
        descriptor = self.provider_descriptor(provider)
        language_values = [value for value in self._language_key(language_hints).split(",") if value]
        language_key = self._language_key(language_values)
        safe_scale = round(float(render_scale), 3)

        if not force:
            cached = self._get_cached(
                pdf_hash=pdf_hash,
                page_number=page_number,
                descriptor=descriptor,
                language_key=language_key,
                render_scale=safe_scale,
            )
            if cached is not None:
                c_words = cached.get("words") or []
                if c_words:
                    c_w = int(cached.get("imageWidth") or image_width or 1)
                    c_h = int(cached.get("imageHeight") or image_height or 1)
                    if merge_arabic_fragments:
                        c_words = self._merge_arabic_fragments(c_words, image_width=c_w, image_height=c_h)
                    c_words = self._filter_watermark_words(c_words)
                    if len(c_words) != len(cached.get("words") or []):
                        c_words = [
                            self._finalize_word(w, idx)
                            for idx, w in enumerate(c_words)
                            if str(w.get("text") or "").strip()
                        ]
                        cached["words"] = c_words
                        cached["wordCount"] = len(c_words)
                self.record_telemetry_event(
                    event_type="ocr",
                    tag=descriptor.key,
                    book_hash=pdf_hash,
                    page_number=page_number,
                    latency_ms=int((time.perf_counter() - t_start) * 1000),
                    cache_hit=True,
                    word_count=int(cached.get("wordCount") or len(cached.get("words") or [])),
                )
                return cached
            if reuse_existing:
                compatible = self._get_compatible_cached_page(
                    pdf_hash=pdf_hash, page_number=page_number,
                    image_width=image_width, image_height=image_height,
                    descriptor=descriptor, language_key=language_key,
                )
                if compatible is not None:
                    self.record_telemetry_event(
                        event_type="ocr",
                        tag=descriptor.key,
                        book_hash=pdf_hash,
                        page_number=page_number,
                        latency_ms=int((time.perf_counter() - t_start) * 1000),
                        cache_hit=True,
                        word_count=int(compatible.get("wordCount") or len(compatible.get("words") or [])),
                    )
                    return compatible

        self._enforce_monthly_limit(descriptor.key)
        if before_provider is not None:
            before_provider()
        ocr_bytes, ocr_width, ocr_height, deskew_angle, deskew_gain = self._prepare_deskewed_image(
            image_bytes=image_bytes,
            image_width=int(image_width),
            image_height=int(image_height),
        )
        ocr_bytes, wm_meta = self._clean_image_bytes_for_ocr(ocr_bytes)
        provider_result = self._run_provider(
            descriptor=descriptor,
            image_bytes=ocr_bytes,
            image_width=ocr_width,
            image_height=ocr_height,
            language_hints=language_values,
        )
        words = provider_result.get("words") or []
        if merge_arabic_fragments:
            words = self._merge_arabic_fragments(words, image_width=ocr_width, image_height=ocr_height)
        words = self._filter_watermark_words(words)
        if abs(deskew_angle) > 1e-6:
            words = self._unrotate_words_from_deskew(
                words,
                orig_width=int(image_width),
                orig_height=int(image_height),
                rot_width=ocr_width,
                rot_height=ocr_height,
                angle_deg=deskew_angle,
            )
        words = [self._finalize_word(word, index) for index, word in enumerate(words) if str(word.get("text") or "").strip()]

        quality_meta = dict(provider_result.get("quality") or {})
        if wm_meta:
            quality_meta["watermarkCleaned"] = wm_meta
        quality_meta["deskewAngle"] = round(float(deskew_angle), 2)
        quality_meta["deskewApplied"] = bool(abs(deskew_angle) > 1e-6)
        if abs(deskew_angle) > 1e-6:
            quality_meta["deskewGain"] = round(float(deskew_gain), 3)

        payload = {
            "ok": True,
            "cached": False,
            "page": int(page_number),
            "provider": descriptor.key,
            "providerLabel": descriptor.label,
            "providerVersion": descriptor.version,
            "renderScale": safe_scale,
            "imageWidth": int(image_width),
            "imageHeight": int(image_height),
            "languageHints": language_values,
            "text": str(provider_result.get("text") or ""),
            "words": words,
            "wordCount": len(words),
            "createdAt": self._utc_timestamp(),
            "quality": quality_meta,
        }
        if descriptor.key != "surya" or words:
            self._save_cached(
                pdf_hash=pdf_hash,
                page_number=page_number,
                descriptor=descriptor,
                language_key=language_key,
                render_scale=safe_scale,
                image_width=image_width,
                image_height=image_height,
                payload=payload,
            )
        self._increment_usage(descriptor.key)
        word_confs = [float(w.get("confidence", 0.0) or 0.0) for w in words if float(w.get("confidence", 0.0) or 0.0) > 0]
        avg_conf = (sum(word_confs) / len(word_confs)) if word_confs else 0.0
        self.record_telemetry_event(
            event_type="ocr",
            tag=descriptor.key,
            book_hash=pdf_hash,
            page_number=page_number,
            latency_ms=int((time.perf_counter() - t_start) * 1000),
            cache_hit=False,
            word_count=len(words),
            avg_confidence=avg_conf,
            deskew_angle=deskew_angle,
        )
        payload["usage"] = self.usage()
        return payload

    def _run_provider(
        self,
        *,
        descriptor: ProviderDescriptor,
        image_bytes: bytes,
        image_width: int,
        image_height: int,
        language_hints: list[str],
    ) -> dict[str, Any]:
        if descriptor.key == "surya":
            return self._surya_ocr(
                image_bytes=image_bytes,
                image_width=image_width,
                image_height=image_height,
                language_hints=language_hints,
            )
        if descriptor.key == "google_vision":
            return self._google_vision(
                image_bytes=image_bytes,
                image_width=image_width,
                image_height=image_height,
                language_hints=language_hints,
            )
        if descriptor.key == "google_document_ai":
            return self._google_document_ai(
                image_bytes=image_bytes,
                image_width=image_width,
                image_height=image_height,
                language_hints=language_hints,
            )
        raise PageOcrProviderUnavailable(f"Unsupported page OCR provider: {descriptor.key}")

    def _get_surya_predictors(self) -> dict[str, Any]:
        with self._provider_lock:
            if self._surya_bundle is not None:
                return self._surya_bundle

            # 1) Surya 2.x / 2.5 (SuryaInferenceManager + RecognitionPredictor)
            try:
                try:
                    from surya import RecognitionPredictor, SuryaInferenceManager
                except ImportError:
                    from surya.inference import SuryaInferenceManager
                    from surya.recognition import RecognitionPredictor

                manager = SuryaInferenceManager()
                rec = RecognitionPredictor(manager)
                self._surya_bundle = {"api": "v2", "manager": manager, "rec": rec}
                return self._surya_bundle
            except ImportError:
                pass
            except Exception as exc:
                raise PageOcrError(f"Surya OCR (v2) failed to initialize: {exc}") from exc

            # 2) Surya 0.15-0.17 (FoundationPredictor + DetectionPredictor + RecognitionPredictor)
            try:
                from surya.detection import DetectionPredictor
                from surya.foundation import FoundationPredictor
                from surya.recognition import RecognitionPredictor

                foundation = FoundationPredictor()
                det = DetectionPredictor()
                rec = RecognitionPredictor(foundation)
                self._surya_bundle = {"api": "v1_foundation", "det": det, "rec": rec}
                return self._surya_bundle
            except ImportError:
                pass
            except Exception as exc:
                raise PageOcrError(f"Surya OCR (v1 foundation) failed to initialize: {exc}") from exc

            # 3) Surya 0.13-0.14 (DetectionPredictor + RecognitionPredictor)
            try:
                from surya.detection import DetectionPredictor
                from surya.recognition import RecognitionPredictor

                det = DetectionPredictor()
                rec = RecognitionPredictor()
                self._surya_bundle = {"api": "v1_legacy", "det": det, "rec": rec}
                return self._surya_bundle
            except ImportError as exc:
                raise PageOcrProviderUnavailable(
                    "Surya OCR is not installed. Run 'pip install surya-ocr' in your backend environment and restart the server."
                ) from exc
            except Exception as exc:
                raise PageOcrError(f"Surya OCR failed to initialize: {exc}") from exc

    @staticmethod
    def _clean_surya_text(text: str) -> str:
        cleaned = DOT_LEADER_RE.sub(" ", str(text or ""))
        cleaned = " ".join(cleaned.split()).strip()
        if not cleaned:
            return ""
        # 1) ASCII << / >> quote pairs always mark a word boundary
        cleaned = re.sub(r"(?<=\S)(<<)", r" \1", cleaned)
        cleaned = re.sub(r"(>>)(?=\S)", r"\1 ", cleaned)
        # 2) Any opening quote/bracket/symbol starts a NEW word (space before it if glued to previous word/symbol)
        cleaned = re.sub(r"(?<=\S)([«‹(\[{\uFD3F“‘【〔⟨]+)", r" \1", cleaned)
        # 3) Any closing/separating punctuation or special symbol starts a NEW word after it
        cleaned = re.sub(
            r"([»›)\]}\uFD3E”’】〕⟩،؛,:!؟?…—–/\\|•·*=+~@#$%^&§۞۝]+)(?=[^\s»›)\]}\uFD3E”’】〕⟩،؛.,:!؟?…\"'])",
            r"\1 ",
            cleaned,
        )
        # 4) Period followed by a word (preserve decimal numbers like 3.14 and closing quotes like .")
        cleaned = re.sub(r"(?<!\d)\.+(?=[^\s\d،؛.,:!؟?»›)\]}\uFD3E”’…\"'])", lambda m: m.group(0) + " ", cleaned)
        # 5) Straight double quotes ("): pair open/close quotes so they stay attached to their enclosed words
        #    (matching physical word blobs 1:1 instead of becoming standalone phantom `"` tokens)
        if '"' in cleaned:
            q_out: list[str] = []
            in_quote = False
            n_c = len(cleaned)
            for idx, ch in enumerate(cleaned):
                if ch != '"':
                    q_out.append(ch)
                    continue
                prev_ch = cleaned[idx - 1] if idx > 0 else ""
                next_ch = cleaned[idx + 1] if idx + 1 < n_c else ""
                prev_is_space = (idx == 0) or prev_ch.isspace()
                next_is_space = (idx == n_c - 1) or next_ch.isspace()
                next_is_punct = next_ch in "،؛.,:!؟?»›)]}\uFD3E”’…"
                if prev_is_space and not next_is_space:
                    in_quote = True
                    q_out.append('"')
                elif (not prev_is_space) and (next_is_space or next_is_punct):
                    in_quote = False
                    q_out.append('"')
                elif (not prev_is_space) and (not next_is_space):
                    if not in_quote:
                        in_quote = True
                        q_out.append(' "')
                    else:
                        in_quote = False
                        q_out.append('" ')
                else:
                    if not in_quote:
                        in_quote = True
                        q_out.append("«__OPENQ__")
                    else:
                        in_quote = False
                        q_out.append("__CLOSEQ__»")
            cleaned = "".join(q_out)
            cleaned = re.sub(r"«__OPENQ__\s+", '"', cleaned)
            cleaned = re.sub(r"\s+__CLOSEQ__»", '"', cleaned)
            cleaned = cleaned.replace("«__OPENQ__", '"').replace("__CLOSEQ__»", '"')
        cleaned = re.sub(r"(?<=[\u0600-\u06FF])[-–—](?=[\u0600-\u06FF])", " - ", cleaned)
        # 6) Re-attach tightly paired outer punctuation so token count aligns 1:1 with physical word blobs
        cleaned = re.sub(r"\s+([،؛.,:!؟?»›)\]}\uFD3E”’…]+)", r"\1", cleaned)
        cleaned = re.sub(r"([«‹(\[{\uFD3F“‘【〔⟨]+|<<)\s+", r"\1", cleaned)
        return " ".join(cleaned.split()).strip()

    @classmethod
    def _surya_html_to_lines(cls, raw_html: str) -> list[str]:
        text = str(raw_html or "")
        if not text:
            return []
        text = HTML_BLOCK_BREAK_RE.sub("\n", text)
        text = HTML_TAG_RE.sub(" ", text)
        text = html_lib.unescape(text)
        lines: list[str] = []
        for raw_line in text.splitlines():
            cleaned = cls._clean_surya_text(raw_line)
            if cleaned:
                lines.append(cleaned)
        return lines

    @classmethod
    def _surya_html_to_structured_rows(cls, raw_html: str) -> list[dict[str, Any]]:
        """Parse Surya HTML into structured rows preserving <tr>/<td> cells for tables & TOCs."""
        text = str(raw_html or "")
        if not text:
            return []
        if "<td" not in text.lower() and "<th" not in text.lower():
            return [{"kind": "para", "text": ln} for ln in cls._surya_html_to_lines(text)]

        class _TableParser(HTMLParser):
            def __init__(self) -> None:
                super().__init__(convert_charrefs=True)
                self.rows: list[dict[str, Any]] = []
                self.in_tr = False
                self.in_cell = False
                self.cur_cells: list[str] = []
                self.cur_cell_buf: list[str] = []
                self.para_buf: list[str] = []

            def _flush_para(self) -> None:
                joined = "".join(self.para_buf)
                self.para_buf = []
                for ln in joined.splitlines():
                    c = cls._clean_surya_text(ln)
                    if c:
                        self.rows.append({"kind": "para", "text": c})

            def _flush_cell(self) -> None:
                if not self.in_cell:
                    return
                c = cls._clean_surya_text("".join(self.cur_cell_buf))
                self.cur_cell_buf = []
                self.in_cell = False
                if c:
                    self.cur_cells.append(c)

            def _flush_row(self) -> None:
                self._flush_cell()
                if self.cur_cells:
                    self.rows.append({"kind": "table_row", "cells": list(self.cur_cells)})
                self.cur_cells = []
                self.in_tr = False

            def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
                t = tag.lower()
                if t == "tr":
                    self._flush_para()
                    self._flush_row()
                    self.in_tr = True
                elif t in ("td", "th"):
                    self._flush_para()
                    if not self.in_tr:
                        self.in_tr = True
                    self._flush_cell()
                    self.in_cell = True
                elif t == "br":
                    if self.in_cell:
                        self.cur_cell_buf.append(" ")
                    else:
                        self.para_buf.append("\n")
                elif t in ("p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"):
                    if not self.in_cell:
                        self._flush_para()

            def handle_endtag(self, tag: str) -> None:
                t = tag.lower()
                if t in ("td", "th"):
                    self._flush_cell()
                elif t == "tr":
                    self._flush_row()
                elif t == "table":
                    self._flush_row()
                elif t in ("p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"):
                    if not self.in_cell:
                        self._flush_para()

            def handle_data(self, data: str) -> None:
                if self.in_cell:
                    self.cur_cell_buf.append(data)
                else:
                    self.para_buf.append(data)

            def finish(self) -> list[dict[str, Any]]:
                self._flush_row()
                self._flush_para()
                return self.rows

        parser = _TableParser()
        try:
            parser.feed(text)
            parser.close()
            parsed = parser.finish()
            if parsed:
                return parsed
        except Exception:
            pass
        return [{"kind": "para", "text": ln} for ln in cls._surya_html_to_lines(text)]

    def _detect_line_ink_clusters(
        self,
        gray: Any | None,
        line_box: tuple[float, float, float, float],
        max_clusters: int = 4,
    ) -> list[tuple[float, float, float, float]]:
        """Split a visual line into distinct column ink clusters separated by wide column gaps."""
        x0, y0, x1, y1 = line_box
        gaps = self._extract_line_whitespace_gaps(gray, line_box)
        if not gaps:
            return [line_box]
        line_h = max(8.0, y1 - y0)
        line_w = max(1.0, x1 - x0)
        # A column/TOC gap is significantly wider than normal inter-word spaces
        col_gap_thresh = max(line_h * 1.15, line_w * 0.065)
        wide_gaps = sorted([g for g in gaps if g[2] >= col_gap_thresh], key=lambda g: g[0])
        if not wide_gaps:
            return [line_box]
        if len(wide_gaps) > max_clusters - 1:
            wide_gaps = sorted(
                sorted(wide_gaps, key=lambda g: g[2], reverse=True)[: max_clusters - 1],
                key=lambda g: g[0],
            )
        clusters: list[tuple[float, float, float, float]] = []
        cur_x0 = x0
        for g in wide_gaps:
            if g[0] > cur_x0 + 2:
                clusters.append((cur_x0, y0, g[0], y1))
            cur_x0 = g[1]
        if x1 > cur_x0 + 2:
            clusters.append((cur_x0, y0, x1, y1))
        return clusters or [line_box]

    def _map_multicolumn_row_to_line(
        self,
        *,
        cells: list[str],
        line_box_px: tuple[float, float, float, float],
        gray: Any | None,
        sx: float,
        sy: float,
        page_width: float,
        page_height: float,
        confidence: float,
        language_hints: list[str],
        block_index: int,
        line_index: int,
    ) -> tuple[list[dict[str, Any]], str]:
        """Map a multi-column row (HTML <td> cells or TOC title + page number) to its exact visual columns."""
        clean_cells = [c for c in (self._clean_surya_text(x) for x in cells) if c]
        if not clean_cells:
            return [], ""
        if len(clean_cells) == 1:
            w, lines_out = self._map_paragraph_to_visual_lines(
                paragraph_text=clean_cells[0],
                visual_lines_px=[line_box_px],
                gray=gray,
                sx=sx,
                sy=sy,
                page_width=page_width,
                page_height=page_height,
                confidence=confidence,
                language_hints=language_hints,
                block_index=block_index,
                base_line_index=line_index,
            )
            return w, (lines_out[0] if lines_out else clean_cells[0])

        clusters = self._detect_line_ink_clusters(gray, line_box_px, max_clusters=len(clean_cells))
        cell_weights = [
            sum(self._visual_word_weight(t) for t in c.split()) + 0.85 * max(0, len(c.split()) - 1)
            for c in clean_cells
        ]
        total_cw = max(1.0, sum(cell_weights))

        # Determine whether cells are visually LTR (standard HTML <td> order) or RTL by matching
        # cell text widths against the actual ink cluster pixel widths on the image!
        if len(clusters) == len(clean_cells):
            cluster_widths = [max(1.0, c[2] - c[0]) for c in clusters]
            total_px = max(1.0, sum(cluster_widths))
            ltr_err = sum(
                abs((cw / total_cw) - (pw / total_px))
                for cw, pw in zip(cell_weights, cluster_widths)
            )
            rtl_err = sum(
                abs((cw / total_cw) - (pw / total_px))
                for cw, pw in zip(reversed(cell_weights), cluster_widths)
            )
            # If widths clearly distinguish LTR vs RTL, trust the image ink!
            # On ties (similar-width cells), default to LTR since Surya emits HTML <td> left-to-right.
            use_rtl_cells = (rtl_err + 0.08) < ltr_err
            ordered_cells = list(reversed(clean_cells)) if use_rtl_cells else list(clean_cells)
            target_boxes = clusters
        else:
            # Partition the line box proportionally in LTR cell order (or RTL if Arabic-only without wide gaps)
            x0, y0, x1, y1 = line_box_px
            span_x = max(1.0, x1 - x0)
            ordered_cells = list(clean_cells)
            target_boxes = []
            cur = 0.0
            for cw in cell_weights:
                bx0 = x0 + (cur / total_cw) * span_x
                cur += cw
                bx1 = x0 + (cur / total_cw) * span_x
                target_boxes.append((bx0, y0, bx1, y1))

        all_words: list[dict[str, Any]] = []
        # Emit reading-order words (rightmost cell first if page/row has Arabic)
        row_has_arabic = any(self._is_arabic(c) for c in ordered_cells)
        pairs = list(zip(ordered_cells, target_boxes))
        if row_has_arabic:
            pairs = list(reversed(pairs))

        row_texts: list[str] = []
        for cell_txt, cbox in pairs:
            row_texts.append(cell_txt)
            cw_list, _ = self._map_paragraph_to_visual_lines(
                paragraph_text=cell_txt,
                visual_lines_px=[cbox],
                gray=gray,
                sx=sx,
                sy=sy,
                page_width=page_width,
                page_height=page_height,
                confidence=confidence,
                language_hints=language_hints,
                block_index=block_index,
                base_line_index=line_index,
            )
            all_words.extend(cw_list)
        return all_words, " ".join(row_texts)

    @staticmethod
    def _visual_word_weight(word: str) -> float:
        # Strip zero-width Arabic combining harakat and weight narrow/wide Arabic glyphs accurately.
        stripped = ARABIC_COMBINING_RE.sub("", word)
        if not stripped:
            return 1.0
        total = 0.0
        for ch in stripped:
            if ch in NARROW_ARABIC_CHARS:
                total += 0.65
            elif ch in WIDE_ARABIC_CHARS:
                total += 1.35
            elif ch in "،.,؛:!؟\"'«»“”‘’()[]":
                total += 0.45
            else:
                total += 1.0
        return max(0.7, total)

    @staticmethod
    def _ink_threshold(crop: Any) -> float:
        import numpy as np

        bg = float(np.percentile(crop, 90))
        return min(215.0, max(140.0, bg - 40.0))

    @staticmethod
    def _expected_rasm_count(token: str) -> int:
        """Return exact theoretical count of connected Arabic main-body (Rasm) sub-words in a token."""
        letters = [ch for ch in str(token or "") if ch in ARABIC_BASE_LETTERS]
        if not letters:
            cleaned = "".join(ch for ch in str(token or "") if ch.isalnum())
            return max(1, len(cleaned))
        count = 1
        i = 0
        n = len(letters)
        while i < n:
            ch = letters[i]
            # لا / لأ / لإ / لآ ligature is 1 connected body that does not join left
            if ch == "ل" and i + 1 < n and letters[i + 1] in "اأإآٱ":
                if i + 2 < n:
                    count += 1
                i += 2
                continue
            if ch in ARABIC_NON_JOIN_LEFT and i + 1 < n:
                count += 1
            i += 1
        return count

    @classmethod
    def _binarize_page_ink(cls, gray: Any | None) -> Any | None:
        """Illumination-invariant page ink binarization via morphological background normalization + Otsu."""
        if gray is None:
            return None
        try:
            import numpy as np

            g = gray
            if g.ndim == 3:
                g = g[:, :, 0]
            h, w = g.shape[:2]
            if h < 4 or w < 4:
                return None

            try:
                import cv2

                # Estimate smooth local paper background on a downscaled copy (fast + invariant to shadows/gutters)
                scale = min(1.0, 480.0 / max(h, w))
                if scale < 0.99:
                    small = cv2.resize(g, (max(8, int(w * scale)), max(8, int(h * scale))), interpolation=cv2.INTER_AREA)
                else:
                    small = g
                ksize = max(11, int(round(min(small.shape[:2]) * 0.045)) | 1)
                ksize = min(41, ksize)
                kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
                bg_small = cv2.morphologyEx(small, cv2.MORPH_CLOSE, kernel)
                if scale < 0.99:
                    bg = cv2.resize(bg_small, (w, h), interpolation=cv2.INTER_LINEAR)
                else:
                    bg = bg_small

                # Background-subtracted darkness map: paper ~ 0, ink > 0
                diff = cv2.subtract(bg, g)
                if int(diff.max()) < 18:
                    return np.zeros((h, w), dtype=np.uint8)
                otsu_val, _ = cv2.threshold(diff, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
                # Guard against overly aggressive threshold on low-ink pages
                eff_thresh = max(24.0, min(95.0, float(otsu_val) * 0.88))
                return (diff >= eff_thresh).astype(np.uint8)
            except ImportError:
                thresh = cls._ink_threshold(g)
                return (g < thresh).astype(np.uint8)
        except Exception:
            return None

    @staticmethod
    def _log_otsu_gap_threshold(
        gap_widths: list[float],
        line_h: float,
        page_prior: tuple[float, float, float] | None = None,
    ) -> tuple[float, float, float]:
        """Exact 1D Otsu maximum between-class variance in log-gap space: log(w + 1).

        Separates tight intra-word Arabic non-connector gaps from true inter-word spaces.
        Returns (threshold_px, median_intra_px, median_word_px).
        """
        import math

        min_floor = max(3.5, line_h * 0.105)
        max_cap = max(24.0, line_h * 1.40)
        valid = sorted(float(w) for w in gap_widths if 0.5 <= float(w) <= max_cap)

        if not valid:
            if page_prior is not None:
                return page_prior
            return (max(5.0, line_h * 0.20), min_floor * 0.45, max(8.0, line_h * 0.28))

        if valid[-1] < min_floor:
            if page_prior is not None:
                return page_prior
            return (min_floor, valid[len(valid) // 2], min_floor * 1.6)

        vals = [math.log1p(w) for w in valid]
        n = len(vals)
        best_var = -1.0
        best_split = -1
        prefix_sum = [0.0] * (n + 1)
        for i in range(n):
            prefix_sum[i + 1] = prefix_sum[i] + vals[i]
        total_sum = prefix_sum[n]

        for i in range(1, n):
            if valid[i] <= valid[i - 1] + 1e-6:
                continue
            if valid[i] < min_floor:
                continue
            if valid[i] / max(1.0, valid[i - 1]) < 1.45:
                continue
            w0 = i / n
            w1 = (n - i) / n
            m0 = prefix_sum[i] / i
            m1 = (total_sum - prefix_sum[i]) / (n - i)
            var = w0 * w1 * (m1 - m0) ** 2
            if var > best_var:
                best_var = var
                best_split = i

        if best_split > 0:
            thresh = max(min_floor, math.sqrt(max(1.0, valid[best_split - 1]) * valid[best_split]))
            med_intra = valid[(best_split - 1) // 2]
            med_word = valid[best_split + (n - best_split) // 2]
            if page_prior is not None and n < 10:
                # Stabilize sparse lines with the page-wide statistical prior
                p_tau, p_intra, p_word = page_prior
                thresh = max(min_floor, min(p_tau * 1.35, max(p_tau * 0.72, thresh)))
                med_word = 0.5 * med_word + 0.5 * p_word
                med_intra = 0.5 * med_intra + 0.5 * p_intra
            return (thresh, med_intra, med_word)

        if page_prior is not None:
            return page_prior

        if valid[0] >= max(5.0, line_h * 0.21):
            return (min_floor, min_floor * 0.45, valid[n // 2])
        return (max(min_floor, line_h * 0.20), valid[n // 2], max(8.0, line_h * 0.28))

    def _extract_line_cca_units(
        self,
        bin_ink: Any | None,
        line_box: tuple[float, float, float, float],
    ) -> list[tuple[float, float, float, float, int]]:
        """Extract 2D Connected-Component ink units on a visual line.

        Floating diacritics/harakat/dots outside the vertical core x-height band are attached
        to their nearest main Rasm glyph WITHOUT horizontally bridging inter-word spaces.
        Returns units sorted LTR: [(x0, y0, x1, y1, area), ...].
        """
        if bin_ink is None:
            return []
        try:
            import numpy as np

            x0, y0, x1, y1 = line_box
            h_img, w_img = bin_ink.shape[:2]
            ix0 = max(0, min(w_img - 1, int(round(x0))))
            iy0 = max(0, min(h_img - 1, int(round(y0))))
            ix1 = max(ix0 + 1, min(w_img, int(round(x1))))
            iy1 = max(iy0 + 1, min(h_img, int(round(y1))))
            crop = bin_ink[iy0:iy1, ix0:ix1]
            if crop.size == 0:
                return []

            ch, cw = crop.shape
            row_mass = crop.sum(axis=1).astype(np.float64)
            total_mass = float(row_mass.sum())
            if total_mass < 4.0:
                return []
            cdf = np.cumsum(row_mass) / total_mass
            core_y0 = int(np.searchsorted(cdf, 0.20))
            core_y1 = int(np.searchsorted(cdf, 0.85))
            core_h = max(4.0, float(core_y1 - core_y0 + 1))

            raw_boxes: list[tuple[int, int, int, int, int]] = []
            try:
                import cv2

                num_labels, _, stats, _ = cv2.connectedComponentsWithStats(crop, connectivity=8)
                for lbl in range(1, num_labels):
                    raw_boxes.append((
                        int(stats[lbl, cv2.CC_STAT_LEFT]),
                        int(stats[lbl, cv2.CC_STAT_TOP]),
                        int(stats[lbl, cv2.CC_STAT_WIDTH]),
                        int(stats[lbl, cv2.CC_STAT_HEIGHT]),
                        int(stats[lbl, cv2.CC_STAT_AREA]),
                    ))
            except ImportError:
                # Pure-NumPy fallback: project core band horizontally to isolate main Rasm bodies cleanly
                core_crop = crop[core_y0 : min(ch, core_y1 + 1), :]
                col_core = core_crop.sum(axis=0)
                active = np.flatnonzero(col_core > 0)
                if len(active):
                    s = e = int(active[0])
                    runs = []
                    for c in active[1:].tolist():
                        if c == e + 1:
                            e = c
                        else:
                            runs.append((s, e))
                            s = e = c
                    runs.append((s, e))
                    for rx0, rx1 in runs:
                        sub = crop[:, rx0 : rx1 + 1]
                        ys = np.flatnonzero(sub.sum(axis=1) > 0)
                        if len(ys):
                            ry0, ry1 = int(ys[0]), int(ys[-1])
                            raw_boxes.append((rx0, ry0, rx1 - rx0 + 1, ry1 - ry0 + 1, int(sub.sum())))

            main_comps: list[list[int]] = []
            float_comps: list[list[int]] = []

            for cx, cy, c_w, c_h, area in raw_boxes:
                if area <= 2 and max(c_w, c_h) <= 2:
                    continue
                cy1 = cy + c_h
                ov = max(0, min(cy1, core_y1 + 1) - max(cy, core_y0))
                ov_ratio = ov / max(1.0, float(c_h))
                is_small = c_h < max(6.0, core_h * 0.52) and c_w < max(10.0, ch * 0.42)
                if is_small and ov_ratio < 0.25:
                    float_comps.append([cx, cy, cx + c_w, cy1, area])
                else:
                    main_comps.append([cx, cy, cx + c_w, cy1, area])

            if not main_comps:
                main_comps = float_comps
                float_comps = []

            main_comps.sort(key=lambda c: c[0])
            merged_main: list[list[int]] = []
            for comp in main_comps:
                if not merged_main:
                    merged_main.append(list(comp))
                    continue
                prev = merged_main[-1]
                h_ov = min(prev[2], comp[2]) - max(prev[0], comp[0])
                min_w = max(1, min(prev[2] - prev[0], comp[2] - comp[0]))
                if h_ov >= 0.25 * min_w:
                    prev[0] = min(prev[0], comp[0])
                    prev[1] = min(prev[1], comp[1])
                    prev[2] = max(prev[2], comp[2])
                    prev[3] = max(prev[3], comp[3])
                    prev[4] += comp[4]
                else:
                    merged_main.append(list(comp))

            # Attach floating diacritics/dots vertically to closest main glyph without bridging horizontal gaps
            max_attach_dist = max(8.0, ch * 0.35)
            for fc in float_comps:
                fc_cx = 0.5 * (fc[0] + fc[2])
                best_i = -1
                best_dist = 1e18
                for idx, mc in enumerate(merged_main):
                    dist = 0.0 if mc[0] <= fc_cx <= mc[2] else min(abs(fc_cx - mc[0]), abs(fc_cx - mc[2]))
                    if dist < best_dist:
                        best_dist = dist
                        best_i = idx
                if best_i >= 0 and best_dist <= max_attach_dist:
                    mc = merged_main[best_i]
                    mc[1] = min(mc[1], fc[1])
                    mc[3] = max(mc[3], fc[3])
                    mc[4] += fc[4]

            return [
                (float(ix0 + mc[0]), float(iy0 + mc[1]), float(ix0 + mc[2]), float(iy0 + mc[3]), int(mc[4]))
                for mc in merged_main
            ]
        except Exception:
            return []

    @staticmethod
    def _group_cca_units_into_blobs(
        units_ltr: list[tuple[float, float, float, float, int]],
        tau_word: float,
        is_rtl: bool,
    ) -> tuple[list[dict[str, Any]], list[tuple[float, float, float, float]]]:
        """Group 2D CCA units into physical word blobs using threshold tau_word.

        Returns (ordered_blobs, ordered_word_gaps) in reading order (RTL or LTR).
        Each blob dict holds x0, y0, x1, y1, units (in reading order), unit_count.
        """
        if not units_ltr:
            return [], []
        groups: list[list[tuple[float, float, float, float, int]]] = [[units_ltr[0]]]
        word_gaps_ltr: list[tuple[float, float, float, float]] = []
        for u in units_ltr[1:]:
            prev_x1 = groups[-1][-1][2]
            gap = u[0] - prev_x1
            if gap >= tau_word:
                word_gaps_ltr.append((prev_x1, u[0], gap, 0.5 * (prev_x1 + u[0])))
                groups.append([u])
            else:
                groups[-1].append(u)

        blobs: list[dict[str, Any]] = []
        for grp in groups:
            bx0 = min(u[0] for u in grp)
            by0 = min(u[1] for u in grp)
            bx1 = max(u[2] for u in grp)
            by1 = max(u[3] for u in grp)
            ordered_units = list(reversed(grp)) if is_rtl else list(grp)
            blobs.append(
                {
                    "x0": bx0,
                    "y0": by0,
                    "x1": bx1,
                    "y1": by1,
                    "units": ordered_units,
                    "unit_count": len(ordered_units),
                }
            )
        if is_rtl:
            blobs.reverse()
            word_gaps_ltr.reverse()
        return blobs, word_gaps_ltr

    @staticmethod
    def _is_standalone_punct_blob(blob: dict[str, Any], line_h: float) -> bool:
        """Return True if a physical CCA blob is an isolated punctuation mark (، , . ؛ : - — « » ")
        rather than a real word, letter, or digit."""
        bw = float(blob["x1"] - blob["x0"])
        bh = float(blob["y1"] - blob["y0"])
        uc = int(blob.get("unit_count", 1))
        # Compact punctuation (., ،, ,, ؛, :, ', ", «, »): tiny in BOTH width and height.
        # Tall single letters (ا, ل, 1, I, l) have bh >= 0.52 * line_h so they are preserved.
        if uc <= 2 and bw <= line_h * 0.26 and bh <= line_h * 0.44:
            return True
        # Isolated horizontal dash/hyphen (-, –, —): flat horizontal bar
        if uc == 1 and bh <= line_h * 0.18 and bw <= line_h * 0.90:
            return True
        return False

    @classmethod
    def _should_rejoin_split_arabic_pair(
        cls,
        t1: str,
        t2: str,
        blob: dict[str, Any],
        tau_word: float,
        is_rtl: bool,
    ) -> bool:
        """Detect when OCR hallucinated a space inside a single printed Arabic word after a
        non-joining letter (e.g. أوغستا -> أو + غستا) even though the image has ONE physical word blob."""
        s1 = str(t1 or "").strip()
        s2 = str(t2 or "").strip()
        if not s1 or not s2:
            return False
        if not (cls._is_arabic(s1) and cls._is_arabic(s2)):
            return False
        # Never join across punctuation boundaries
        if s1[-1] in ALL_SPECIAL_SYMBOLS or s2[0] in ALL_SPECIAL_SYMBOLS:
            return False
        # Find base Arabic letters of both tokens (ignoring combining harakat)
        s1_base = ARABIC_COMBINING_RE.sub("", s1)
        s2_base = ARABIC_COMBINING_RE.sub("", s2)
        if not s1_base or not s2_base:
            return False
        last_ch = s1_base[-1]
        # Only mid-word non-joining letters trigger false OCR splits; exclude ة (ta marbuta never occurs mid-word)
        if last_ch not in (ARABIC_NON_JOIN_LEFT - {"ة"}):
            return False
        s1_norm = re.sub(r"[أإآٱ]", "ا", s1_base).replace("ى", "ي")
        s2_norm = re.sub(r"[أإآٱ]", "ا", s2_base).replace("ى", "ي")
        # Never merge across a clear new-word starter (initial hamza أ/إ/آ or definite article ال)
        # or known standalone particles/words (e.g. أنا + لقراءة, ما + ذكرناه, تغير + أسماءها)
        if s2_base[0] in {"أ", "إ", "آ"} or s2_base.startswith("ال"):
            return False
        if s1_norm in ARABIC_STANDALONE_NONJOIN_WORDS or s2_norm in ARABIC_STANDALONE_START_WORDS:
            return False
        if min(len(s1_base), len(s2_base)) > 4:
            return False
        # Verify the physical blob has NO wide internal gap approaching a word space
        sub_units = blob.get("units") or []
        max_int_gap = 0.0
        for ui in range(len(sub_units) - 1):
            u_a, u_b = sub_units[ui], sub_units[ui + 1]
            g = (u_a[0] - u_b[2]) if is_rtl else (u_b[0] - u_a[2])
            if g > max_int_gap:
                max_int_gap = g
        return max_int_gap < tau_word * 0.78

    @staticmethod
    def _trim_outer_symbol_units(
        token: str,
        blob_units: list[tuple[float, float, float, float, int]],
        line_box: tuple[float, float, float, float],
    ) -> tuple[float, float, float, float]:
        """Return tight 2D word bounds from blob_units, trimming cleanly detached leading/trailing
        punctuation-sized CCA units (like «, », :, ،) so the highlight wraps ONLY the clean word."""
        lx0, ly0, lx1, ly1 = line_box
        line_h = max(8.0, ly1 - ly0)
        if not blob_units:
            return line_box

        units = list(blob_units)
        tok = str(token or "").strip()

        def _is_punct_unit(u: tuple[float, float, float, float, int]) -> bool:
            uw = u[2] - u[0]
            uh = u[3] - u[1]
            # Punctuation marks («, », :, ،, ., ؛) are compact both vertically and horizontally,
            # unlike tall Arabic letters (ا, ل, ك, ط) which exceed 50% of line height.
            return uh <= line_h * 0.48 and uw <= line_h * 0.42

        # Trim leading symbol unit(s) (e.g., " in "سعيد or « in «إذا) when token starts with a special symbol
        if tok and tok[0] in ALL_SPECIAL_SYMBOLS and len(units) >= 2:
            lead_unit_budget = 0
            for ch in tok:
                if ch in ALL_SPECIAL_SYMBOLS:
                    lead_unit_budget += 2 if ch in '"«»“”' else 1
                else:
                    break
            trimmed = 0
            while len(units) >= 2 and trimmed < max(2, lead_unit_budget) and _is_punct_unit(units[0]):
                units.pop(0)
                trimmed += 1

        # Trim trailing symbol unit(s) (e.g., ." in س." or : in الكابتن:) when token ends with a special symbol
        if tok and tok[-1] in ALL_SPECIAL_SYMBOLS and len(units) >= 2:
            trail_unit_budget = 0
            for ch in reversed(tok):
                if ch in ALL_SPECIAL_SYMBOLS:
                    trail_unit_budget += 2 if ch in '"«»“”' else 1
                else:
                    break
            trimmed = 0
            while len(units) >= 2 and trimmed < max(2, trail_unit_budget) and _is_punct_unit(units[-1]):
                units.pop()
                trimmed += 1

        bx0 = min(u[0] for u in units)
        bx1 = max(u[2] for u in units)
        # Keep consistent vertical framing within the line envelope
        by0 = max(ly0, min(ly0 + line_h * 0.12, min(u[1] for u in units)))
        by1 = min(ly1, max(ly1 - line_h * 0.08, max(u[3] for u in units)))
        return (bx0, by0, bx1, by1)

    @staticmethod
    def _watershed_split_x(
        bin_ink: Any | None,
        bx0: float,
        by0: float,
        bx1: float,
        by1: float,
        est_x: float,
        search_rad: float,
    ) -> float:
        """Find the minimum vertical ink column (watershed valley) near est_x when splitting touching words."""
        if bin_ink is None:
            return est_x
        try:
            h_img, w_img = bin_ink.shape[:2]
            iy0 = max(0, min(h_img - 1, int(round(by0))))
            iy1 = max(iy0 + 1, min(h_img, int(round(by1))))
            sx0 = max(int(round(bx0)) + 2, int(round(est_x - search_rad)))
            sx1 = min(int(round(bx1)) - 2, int(round(est_x + search_rad)))
            sx0 = max(0, min(w_img - 1, sx0))
            sx1 = max(sx0, min(w_img - 1, sx1))
            if sx1 <= sx0:
                return est_x
            sub = bin_ink[iy0:iy1, sx0 : sx1 + 1]
            col_ink = sub.sum(axis=0)
            best_x = est_x
            best_score = 1e18
            for offset, ink_cnt in enumerate(col_ink.tolist()):
                cx = float(sx0 + offset)
                # Strongly prefer zero-ink or minimal-ink valleys, tie-broken by proximity to est_x
                score = float(ink_cnt) * 14.0 + abs(cx - est_x) * 0.35
                if score < best_score:
                    best_score = score
                    best_x = cx
            return best_x
        except Exception:
            return est_x

    def _detect_visual_lines_in_box(
        self,
        gray: Any | None,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
    ) -> list[tuple[float, float, float, float]]:
        """Detect all visual text lines inside a block bbox without punishing short 1-2 word lines."""
        if gray is None:
            return [(x0, y0, x1, y1)]
        try:
            import numpy as np

            h_img, w_img = gray.shape[:2]
            ix0 = max(0, min(w_img - 1, int(round(x0))))
            iy0 = max(0, min(h_img - 1, int(round(y0))))
            ix1 = max(ix0 + 1, min(w_img, int(round(x1))))
            iy1 = max(iy0 + 1, min(h_img, int(round(y1))))
            crop = gray[iy0:iy1, ix0:ix1]
            if crop.size == 0:
                return [(x0, y0, x1, y1)]

            thresh = self._ink_threshold(crop)
            ink = crop < thresh
            row_counts = ink.sum(axis=1)
            if int(row_counts.max()) < 2:
                return [(x0, y0, x1, y1)]

            # Step 1: Collect contiguous ink runs (row_counts >= 1).
            # Unlike a global percentage threshold (e.g. 6% of widest line), row_counts >= 1
            # preserves the full vertical height of short 1-2 word lines (e.g. paragraph endings).
            raw_runs: list[list[int]] = []
            for r in np.flatnonzero(row_counts >= 1).tolist():
                if not raw_runs or r > raw_runs[-1][1] + 1:
                    raw_runs.append([r, r])
                else:
                    raw_runs[-1][1] = r
            if not raw_runs:
                return [(x0, y0, x1, y1)]

            # Step 2: Estimate typical single-line height from non-trivial runs
            run_heights = [b[1] - b[0] + 1 for b in raw_runs]
            substantial_h = [h for h in run_heights if h >= 8]
            est_line_h = float(np.percentile(substantial_h, 40)) if substantial_h else float(np.median(run_heights))
            est_line_h = max(8.0, est_line_h)
            single_run_mode = len(substantial_h) <= 1

            # Step 3: Split touching/speckle-bridged lines at deep local valleys
            # (evaluated relative to min(peak_above, peak_below) so short lines still split cleanly).
            def _split_touching_run(ry0: int, ry1: int) -> list[list[int]]:
                rh = ry1 - ry0 + 1
                if not single_run_mode and rh < est_line_h * 1.55:
                    return [[ry0, ry1]]
                if single_run_mode and rh < 28:
                    return [[ry0, ry1]]

                sub_rc = row_counts[ry0 : ry1 + 1].astype(float)
                if len(sub_rc) >= 5:
                    smooth = np.convolve(sub_rc, np.array([0.25, 0.5, 0.25]), mode="same")
                else:
                    smooth = sub_rc

                win_h = max(14, int(round(est_line_h * 0.85))) if not single_run_mode else max(14, min(60, rh // 2))
                min_band_h = max(10, int(round(est_line_h * 0.45))) if not single_run_mode else max(12, int(round(rh * 0.16)))

                split_pts: list[int] = []
                i = min_band_h
                while i < len(smooth) - min_band_h:
                    lo = max(0, i - 3)
                    hi = min(len(smooth), i + 4)
                    if smooth[i] <= smooth[lo:hi].min() + 1e-9:
                        a0 = max(0, i - win_h)
                        b1 = min(len(smooth), i + 1 + win_h)
                        peak_above = float(smooth[a0:i].max()) if i > a0 else 0.0
                        peak_below = float(smooth[i + 1 : b1].max()) if b1 > i + 1 else 0.0
                        min_peak = min(peak_above, peak_below)
                        if min_peak >= 12.0 and smooth[i] <= min_peak * 0.10:
                            above_thick = int((smooth[a0:i] >= peak_above * 0.25).sum())
                            below_thick = int((smooth[i + 1 : b1] >= peak_below * 0.25).sum())
                            if above_thick >= 5 and below_thick >= 5:
                                split_pts.append(ry0 + i)
                                i += min_band_h
                                continue
                    i += 1

                if not split_pts:
                    return [[ry0, ry1]]

                parts: list[list[int]] = []
                cur = ry0
                for sp in split_pts:
                    if sp > cur:
                        sub_nz = np.flatnonzero(row_counts[cur : sp + 1] >= 1)
                        if len(sub_nz):
                            parts.append([cur + int(sub_nz[0]), cur + int(sub_nz[-1])])
                    cur = sp + 1
                if cur <= ry1:
                    sub_nz = np.flatnonzero(row_counts[cur : ry1 + 1] >= 1)
                    if len(sub_nz):
                        parts.append([cur + int(sub_nz[0]), cur + int(sub_nz[-1])])
                return parts or [[ry0, ry1]]

            split_runs: list[list[int]] = []
            for ry0, ry1 in raw_runs:
                split_runs.extend(_split_touching_run(ry0, ry1))

            # Step 4: Separate true text lines from tiny detached diacritics/dots
            all_h = [b[1] - b[0] + 1 for b in split_runs]
            sig_h = [h for h in all_h if h >= max(8.0, est_line_h * 0.45)]
            median_line_h = float(np.median(sig_h)) if sig_h else est_line_h

            main_bands: list[list[int]] = []
            tiny_bands: list[list[int]] = []
            for b in split_runs:
                bh = b[1] - b[0] + 1
                b_ink = int(row_counts[b[0] : b[1] + 1].sum())
                if bh >= max(6.0, median_line_h * 0.34):
                    main_bands.append(list(b))
                elif b_ink >= 3:
                    tiny_bands.append(list(b))

            if not main_bands:
                main_bands = [list(b) for b in split_runs]

            # Attach detached diacritics/dots ONLY to an immediately adjacent main line
            max_diacritic_gap = max(3.0, median_line_h * 0.32)
            for tb in tiny_bands:
                best_i = -1
                best_gap = max_diacritic_gap + 1.0
                for i, mb in enumerate(main_bands):
                    if tb[1] < mb[0]:
                        gap = mb[0] - tb[1]
                    elif tb[0] > mb[1]:
                        gap = tb[0] - mb[1]
                    else:
                        gap = 0.0
                    if gap <= max_diacritic_gap and gap < best_gap:
                        best_gap = gap
                        best_i = i
                if best_i >= 0:
                    main_bands[best_i][0] = min(main_bands[best_i][0], tb[0])
                    main_bands[best_i][1] = max(main_bands[best_i][1], tb[1])

            # Step 5: Tighten vertical (trim 1px speckle bridges) & horizontal bounds per visual line
            result: list[tuple[float, float, float, float]] = []
            for by0, by1 in sorted(main_bands, key=lambda b: b[0]):
                sub_rc = row_counts[by0 : by1 + 1]
                if len(sub_rc) >= 10 and int(sub_rc.max()) >= 12:
                    nz_rows = np.flatnonzero(sub_rc >= 2)
                    if len(nz_rows):
                        by1 = by0 + int(nz_rows[-1])
                        by0 = by0 + int(nz_rows[0])
                sub = ink[by0 : by1 + 1, :]
                col_sums = sub.sum(axis=0)
                xs = np.flatnonzero(col_sums >= 2) if (sub.shape[0] >= 10 and int(col_sums.max()) >= 3) else np.flatnonzero(col_sums >= 1)
                if not len(xs):
                    xs = np.flatnonzero(col_sums >= 1)
                if not len(xs):
                    continue
                lx0 = float(ix0 + int(xs[0]))
                lx1 = float(ix0 + int(xs[-1]) + 1)
                result.append((lx0, float(iy0 + by0), lx1, float(iy0 + by1 + 1)))
            return result or [(x0, y0, x1, y1)]
        except Exception:
            return [(x0, y0, x1, y1)]

    def _extract_line_whitespace_gaps(
        self,
        gray: Any | None,
        line_box: tuple[float, float, float, float],
    ) -> list[tuple[float, float, float, float]]:
        """Return internal zero-ink horizontal gaps (gap_x0, gap_x1, gap_w, center_x) on a line."""
        if gray is None:
            return []
        try:
            import numpy as np

            x0, y0, x1, y1 = line_box
            h_img, w_img = gray.shape[:2]
            ix0 = max(0, min(w_img - 1, int(round(x0))))
            iy0 = max(0, min(h_img - 1, int(round(y0))))
            ix1 = max(ix0 + 1, min(w_img, int(round(x1))))
            iy1 = max(iy0 + 1, min(h_img, int(round(y1))))
            crop = gray[iy0:iy1, ix0:ix1]
            if crop.size == 0:
                return []

            thresh = self._ink_threshold(crop)
            col_ink = (crop < thresh).sum(axis=0)
            empty = np.flatnonzero(col_ink == 0)
            if not len(empty):
                return []

            gaps: list[tuple[float, float, float, float]] = []
            s = e = int(empty[0])
            for c in empty[1:].tolist():
                if c == e + 1:
                    e = c
                else:
                    if s > 0 and e < crop.shape[1] - 1:
                        gaps.append(
                            (
                                float(ix0 + s),
                                float(ix0 + e + 1),
                                float(e - s + 1),
                                float(ix0 + (s + e + 1) / 2.0),
                            )
                        )
                    s = e = c
            if s > 0 and e < crop.shape[1] - 1:
                gaps.append(
                    (
                        float(ix0 + s),
                        float(ix0 + e + 1),
                        float(e - s + 1),
                        float(ix0 + (s + e + 1) / 2.0),
                    )
                )
            return gaps
        except Exception:
            return []

    @staticmethod
    def _detect_natural_word_gaps(
        gaps: list[tuple[float, float, float, float]],
        line_box: tuple[float, float, float, float],
    ) -> list[tuple[float, float, float, float]]:
        """Separate inter-word spaces from tiny intra-word Arabic non-connector gaps."""
        if not gaps:
            return []
        line_h = max(8.0, line_box[3] - line_box[1])
        min_word_gap = max(3.5, line_h * 0.16)
        widths = sorted([g[2] for g in gaps], reverse=True)
        if widths[0] < min_word_gap:
            return []

        best_thresh = min_word_gap
        best_ratio = 1.0
        for i in range(len(widths) - 1):
            if widths[i] < min_word_gap:
                break
            ratio = widths[i] / max(1.0, widths[i + 1])
            if ratio > best_ratio and ratio >= 1.65:
                best_ratio = ratio
                best_thresh = (widths[i] + widths[i + 1]) / 2.0
        return [g for g in gaps if g[2] >= best_thresh]

    def _assign_tokens_to_lines_dp(
        self,
        tokens: list[str],
        line_boxes: list[tuple[float, float, float, float]],
        vis_counts: list[int] | None = None,
        space_weight: float = 0.85,
    ) -> list[list[str]]:
        n = len(tokens)
        k = len(line_boxes)
        if k <= 1 or n == 0:
            return [tokens] if n else [[] for _ in range(max(1, k))]
        if n <= k:
            return [[tokens[i]] if i < n else [] for i in range(k)]

        weights = [self._visual_word_weight(t) for t in tokens]
        line_widths = [max(1.0, b[2] - b[0]) for b in line_boxes]
        total_line_px = sum(line_widths)
        total_units = sum(weights) + space_weight * max(0, n - k)
        px_per_unit = total_line_px / max(1.0, total_units)

        pref = [0.0] * (n + 1)
        for i in range(n):
            pref[i + 1] = pref[i] + weights[i]

        # When visual counts are close to n (within +-2 words across the paragraph),
        # strongly prefer matching each line's physical word count so a 1-token OCR mismatch
        # on one line does not cascade and shift words on neighboring lines.
        vc_close = bool(vis_counts) and len(vis_counts) == k and abs(sum(vis_counts) - n) <= max(2, k)
        vc_weight = 22.0 if vc_close else 6.0

        INF = 1e18
        dp = [[INF] * (n + 1) for _ in range(k + 1)]
        parent = [[0] * (n + 1) for _ in range(k + 1)]
        dp[0][0] = 0.0

        for l in range(1, k + 1):
            target_units = max(1.0, line_widths[l - 1] / max(1e-6, px_per_unit))
            vc = vis_counts[l - 1] if (vis_counts and l - 1 < len(vis_counts)) else None
            min_j = l
            max_j = n - (k - l)
            for j in range(min_j, max_j + 1):
                for i in range(l - 1, j):
                    if dp[l - 1][i] >= INF:
                        continue
                    cnt = j - i
                    u = (pref[j] - pref[i]) + space_weight * (cnt - 1)
                    # Normalized relative width error prevents long justified lines from overriding exact physical word counts
                    rel_err = ((u - target_units) / max(4.0, target_units)) ** 2 * 45.0
                    err = rel_err
                    if vc is not None and vc >= 1:
                        err += ((cnt - vc) ** 2) * vc_weight
                    cost = dp[l - 1][i] + err
                    if cost < dp[l][j]:
                        dp[l][j] = cost
                        parent[l][j] = i

        groups: list[list[str]] = [[] for _ in range(k)]
        cur = n
        for l in range(k, 0, -1):
            prev = parent[l][cur]
            groups[l - 1] = tokens[prev:cur]
            cur = prev
        return groups

    @staticmethod
    def _blobs_from_ordered_gaps(
        line_box: tuple[float, float, float, float],
        ordered_gaps: list[tuple[float, float, float, float]],
        is_rtl: bool,
    ) -> list[tuple[float, float]]:
        x0, _, x1, _ = line_box
        m = len(ordered_gaps) + 1
        blobs: list[tuple[float, float]] = []
        for idx in range(m):
            if is_rtl:
                bx1 = x1 if idx == 0 else ordered_gaps[idx - 1][0]
                bx0 = x0 if idx == m - 1 else ordered_gaps[idx][1]
            else:
                bx0 = x0 if idx == 0 else ordered_gaps[idx - 1][1]
                bx1 = x1 if idx == m - 1 else ordered_gaps[idx][0]
            if bx1 <= bx0:
                mid = (bx0 + bx1) / 2.0
                bx0, bx1 = mid - 2.0, mid + 2.0
            blobs.append((bx0, bx1))
        return blobs

    def _gotoh_align_tokens_to_paragraph_blobs(
        self,
        *,
        tokens: list[str],
        all_blobs: list[dict[str, Any]],
        med_line_h: float,
    ) -> list[int] | None:
        """Paragraph-level Gotoh Affine-Gap Viterbi alignment for n <= m (when OCR dropped 1+ words).

        Aligns all n OCR tokens directly across all m physical 2D CCA word blobs in the paragraph
        using true physical font scale (never inflated by missing words) + Arabic Rasm count +
        affine gap penalty (G_open + G_ext). Keeps intact lines 100% locked onto their real boxes
        instead of spreading a word deficit across line breaks!
        """
        n = len(tokens)
        m = len(all_blobs)
        if n == 0 or m == 0 or n > m:
            return None
        if n == m:
            return list(range(m))

        weights = [self._visual_word_weight(t) for t in tokens]
        exp_rasms = [float(self._expected_rasm_count(t)) for t in tokens]
        blob_widths = [max(4.0, b["x1"] - b["x0"]) for b in all_blobs]
        blob_rasms = [float(max(1, b["unit_count"])) for b in all_blobs]

        # Calibrate true px_per_unit from median blob width / median token weight,
        # clamped to physically valid Arabic font proportions so missing words never stretch scale
        med_bw = sorted(blob_widths)[m // 2]
        med_tw = sorted(weights)[n // 2]
        px_per_unit = med_bw / max(1.0, med_tw)
        px_per_unit = max(med_line_h * 0.25, min(med_line_h * 0.65, px_per_unit))

        INF = 1e18
        M = [[INF] * (m + 1) for _ in range(n + 1)]
        S = [[INF] * (m + 1) for _ in range(n + 1)]
        parM: list[list[tuple[str, int, int] | None]] = [[None] * (m + 1) for _ in range(n + 1)]
        parS: list[list[tuple[str, int, int] | None]] = [[None] * (m + 1) for _ in range(n + 1)]

        G_OPEN = 0.85
        G_EXT = 0.22
        M[0][0] = 0.0

        for j in range(1, m + 1):
            is_tiny = blob_widths[j - 1] <= med_line_h * 0.45 and blob_rasms[j - 1] <= 1.0
            open_p = 0.35 if is_tiny else G_OPEN
            c_open = M[0][j - 1] + open_p
            c_ext = S[0][j - 1] + G_EXT
            if c_open <= c_ext:
                S[0][j] = c_open
                parS[0][j] = ("M", 0, j - 1)
            else:
                S[0][j] = c_ext
                parS[0][j] = ("S", 0, j - 1)

        for i in range(1, n + 1):
            exp_w = max(8.0, weights[i - 1] * px_per_unit)
            exp_r = exp_rasms[i - 1]
            for j in range(i, m - (n - i) + 1):
                # 1) Match token i-1 to physical blob j-1
                w_err = ((blob_widths[j - 1] - exp_w) / max(14.0, exp_w)) ** 2
                r_err = ((blob_rasms[j - 1] - exp_r) / max(1.8, exp_r)) ** 2
                match_cost = w_err + 0.30 * r_err
                best_prev = M[i - 1][j - 1]
                best_st = "M"
                if S[i - 1][j - 1] < best_prev:
                    best_prev = S[i - 1][j - 1]
                    best_st = "S"
                if best_prev < INF:
                    M[i][j] = best_prev + match_cost
                    parM[i][j] = (best_st, i - 1, j - 1)

                # 2) Skip blob j-1 (affine gap for omitted/truncated words)
                is_tiny = blob_widths[j - 1] <= med_line_h * 0.45 and blob_rasms[j - 1] <= 1.0
                open_p = 0.35 if is_tiny else G_OPEN
                c_open = M[i][j - 1] + open_p
                c_ext = S[i][j - 1] + G_EXT
                if c_open <= c_ext and c_open < INF:
                    S[i][j] = c_open
                    parS[i][j] = ("M", i, j - 1)
                elif c_ext < INF:
                    S[i][j] = c_ext
                    parS[i][j] = ("S", i, j - 1)

        if min(M[n][m], S[n][m]) >= INF:
            return None

        st = "M" if M[n][m] <= S[n][m] else "S"
        ci, cj = n, m
        mapping = [0] * n
        while ci > 0 or cj > 0:
            step = parM[ci][cj] if st == "M" else parS[ci][cj]
            if step is None:
                return None
            pst, pi, pj = step
            if st == "M":
                mapping[ci - 1] = cj - 1
            st, ci, cj = pst, pi, pj
        return mapping

    def _surplus_align_tokens_to_paragraph_blobs(
        self,
        *,
        tokens: list[str],
        all_blobs: list[dict[str, Any]],
        line_taus: list[float],
        med_line_h: float,
        is_rtl: bool,
    ) -> list[tuple[int, int]] | None:
        """Paragraph-level Viterbi alignment for n > m (more OCR tokens than physical 2D CCA blobs).

        Directly matches all n OCR tokens across all m physical blobs across the entire paragraph
        using physical width + Arabic Rasm count. When OCR split 1 Arabic word (e.g. أسماء + ها or
        مند + لبوم) OR 2 tight words merged into 1 wider blob (e.g. تغير أسماءها), this keeps both
        tokens anchored to that EXACT blob on its OWN line instead of cascading words onto the next line!
        Returns per-blob token range [(ti0, ti1), ...] of length m (ti1 - ti0 in {1, 2, 3}), or None.
        """
        n = len(tokens)
        m = len(all_blobs)
        if n <= m or m == 0 or n > m * 2 + 4:
            return None

        weights = [self._visual_word_weight(t) for t in tokens]
        exp_rasms = [float(self._expected_rasm_count(t)) for t in tokens]
        blob_widths = [max(4.0, b["x1"] - b["x0"]) for b in all_blobs]
        blob_rasms = [float(max(1, b["unit_count"])) for b in all_blobs]

        # Calibrate true font scale using median blob / median token (robust to 1-2 merged blobs)
        med_bw = sorted(blob_widths)[m // 2]
        med_tw = sorted(weights)[n // 2]
        px_per_unit = med_bw / max(1.0, med_tw)
        px_per_unit = max(med_line_h * 0.25, min(med_line_h * 0.65, px_per_unit))

        INF = 1e18
        # dp[j][i] = min cost to align first j blobs with first i tokens
        dp = [[INF] * (n + 1) for _ in range(m + 1)]
        par = [[0] * (n + 1) for _ in range(m + 1)]
        dp[0][0] = 0.0

        for j in range(1, m + 1):
            blob = all_blobs[j - 1]
            bw = blob_widths[j - 1]
            br = blob_rasms[j - 1]
            li = int(blob.get("line_idx", 0))
            tau_l = line_taus[li] if li < len(line_taus) else med_line_h * 0.16

            # Feasible token index range so remaining (m - j) blobs can consume at least 1 and at most 3 tokens each
            min_i = max(j, n - 3 * (m - j))
            max_i = min(n, n - (m - j))
            for i in range(min_i, max_i + 1):
                best_c = INF
                best_prev = -1
                for k_cnt in (1, 2, 3):
                    prev_i = i - k_cnt
                    if prev_i < j - 1 or dp[j - 1][prev_i] >= INF:
                        continue
                    if k_cnt == 1:
                        exp_w = max(8.0, weights[prev_i] * px_per_unit)
                        exp_r = exp_rasms[prev_i]
                        w_err = ((bw - exp_w) / max(14.0, exp_w)) ** 2
                        r_err = ((br - exp_r) / max(1.8, exp_r)) ** 2
                        step_cost = w_err + 0.30 * r_err
                    elif k_cnt == 2:
                        t1, t2 = tokens[prev_i], tokens[prev_i + 1]
                        is_split_pair = self._should_rejoin_split_arabic_pair(t1, t2, blob, tau_l, is_rtl)
                        if is_split_pair:
                            comb_tok = f"{t1}{t2}"
                            exp_w = max(8.0, self._visual_word_weight(comb_tok) * px_per_unit)
                            exp_r = float(self._expected_rasm_count(comb_tok))
                            pen = 0.18
                        else:
                            # Two real words touching/merged into one wider physical blob (include ~0.45 space unit)
                            exp_w = max(12.0, (weights[prev_i] + weights[prev_i + 1] + 0.45) * px_per_unit)
                            exp_r = exp_rasms[prev_i] + exp_rasms[prev_i + 1]
                            pen = 0.45
                        w_err = ((bw - exp_w) / max(16.0, exp_w)) ** 2
                        r_err = ((br - exp_r) / max(2.2, exp_r)) ** 2
                        step_cost = w_err + 0.25 * r_err + pen
                    else:
                        # 3 tokens onto 1 blob (rare: e.g. 3-part OCR split or 3 very tight short words)
                        exp_w = max(14.0, (weights[prev_i] + weights[prev_i + 1] + weights[prev_i + 2] + 0.6) * px_per_unit)
                        exp_r = exp_rasms[prev_i] + exp_rasms[prev_i + 1] + exp_rasms[prev_i + 2]
                        w_err = ((bw - exp_w) / max(18.0, exp_w)) ** 2
                        r_err = ((br - exp_r) / max(2.5, exp_r)) ** 2
                        step_cost = w_err + 0.25 * r_err + 1.10

                    total_c = dp[j - 1][prev_i] + step_cost
                    if total_c < best_c:
                        best_c = total_c
                        best_prev = prev_i

                if best_prev >= 0:
                    dp[j][i] = best_c
                    par[j][i] = best_prev

        if dp[m][n] >= INF:
            return None

        ranges: list[tuple[int, int]] = [(0, 0)] * m
        cur_i = n
        for j in range(m, 0, -1):
            prev_i = par[j][cur_i]
            ranges[j - 1] = (prev_i, cur_i)
            cur_i = prev_i
        return ranges

    def _align_tokens_to_cca_blobs(
        self,
        *,
        tokens: list[str],
        line_box: tuple[float, float, float, float],
        blobs: list[dict[str, Any]],
        word_gaps: list[tuple[float, float, float, float]],
        tau_word: float,
        bin_ink: Any | None,
        is_rtl: bool,
        space_weight: float = 0.85,
    ) -> list[tuple[str, tuple[float, float, float, float]]]:
        """Multi-feature monotonic Viterbi/DP alignment between OCR tokens and 2D CCA physical word blobs.

        Combines normalized pixel width AND exact Arabic Rasm connected-component count.
        Hard physical invariant: never merges two physical word blobs separated by a clear inter-word space.
        """
        x0, y0, x1, y1 = line_box
        n = len(tokens)
        m = len(blobs)
        if n == 0:
            return []
        if m == 0:
            return [(tok, (x0, y0, x1, y1)) for tok in tokens]
        if n == 1 and m == 1:
            return [(tokens[0], self._trim_outer_symbol_units(tokens[0], blobs[0]["units"], line_box))]

        # Case 0: Exact 1-to-1 physical match (vast majority of lines!)
        if m == n:
            return [
                (tok, self._trim_outer_symbol_units(tok, blob["units"], line_box))
                for tok, blob in zip(tokens, blobs)
            ]

        weights = [self._visual_word_weight(t) for t in tokens]
        exp_rasms = [float(self._expected_rasm_count(t)) for t in tokens]
        blob_widths = [max(4.0, b["x1"] - b["x0"]) for b in blobs]
        blob_rasms = [float(max(1, b["unit_count"])) for b in blobs]
        line_h = max(8.0, y1 - y0)

        # Case A: Fewer OCR tokens than physical blobs (e.g., OCR dropped a word or standalone punctuation blob).
        # Multi-feature Viterbi DP (width + Rasm component count). NEVER merges across a clear word space!
        if m > n:
            avg_px_per_unit = sum(blob_widths) / max(1.0, sum(weights))
            INF = 1e18
            dp = [[INF] * (m + 1) for _ in range(n + 1)]
            par: list[list[tuple[int, int, str] | None]] = [[None] * (m + 1) for _ in range(n + 1)]
            dp[0][0] = 0.0
            for j in range(1, m + 1):
                # Skipping a tiny leading punctuation blob (like `–` or `•`) costs very little
                is_tiny_punct = blob_widths[j - 1] <= line_h * 0.45 and blob_rasms[j - 1] <= 1.0
                dp[0][j] = dp[0][j - 1] + (0.35 if is_tiny_punct else 1.15)
                par[0][j] = (0, j - 1, "skip")

            for i in range(1, n + 1):
                exp_w = max(8.0, weights[i - 1] * avg_px_per_unit)
                exp_r = exp_rasms[i - 1]
                for j in range(1, m + 1):
                    # 1) Skip physical blob j-1 (standalone symbol or word omitted by OCR)
                    if dp[i][j - 1] < INF:
                        is_tiny_punct = blob_widths[j - 1] <= line_h * 0.45 and blob_rasms[j - 1] <= 1.0
                        skip_pen = 0.35 if is_tiny_punct else (0.68 + 0.28 * (blob_widths[j - 1] / max(12.0, line_h * 1.4)))
                        skip_cost = dp[i][j - 1] + skip_pen
                        if skip_cost < dp[i][j]:
                            dp[i][j] = skip_cost
                            par[i][j] = (i, j - 1, "skip")
                    # 2) 1-to-1 match: joint width + Arabic Rasm component-count energy
                    if dp[i - 1][j - 1] < INF:
                        w_err = ((blob_widths[j - 1] - exp_w) / max(14.0, exp_w)) ** 2
                        r_err = ((blob_rasms[j - 1] - exp_r) / max(1.8, exp_r)) ** 2
                        cost = dp[i - 1][j - 1] + w_err + 0.32 * r_err
                        if cost < dp[i][j]:
                            dp[i][j] = cost
                            par[i][j] = (i - 1, j - 1, "one")
                    # 3) Hard No-Merge Invariant: ONLY allow merging 2 adjacent blobs if their
                    #    intervening gap is strictly narrower than a true word space (< 0.65 * tau_word)
                    if j >= 2 and dp[i - 1][j - 2] < INF and j - 2 < len(word_gaps):
                        gap_between = word_gaps[j - 2][2]
                        if gap_between < tau_word * 0.65:
                            comb_w = abs(blobs[j - 2]["x1"] - blobs[j - 1]["x0"]) if is_rtl else abs(blobs[j - 1]["x1"] - blobs[j - 2]["x0"])
                            comb_r = blob_rasms[j - 2] + blob_rasms[j - 1]
                            w_err = ((comb_w - exp_w) / max(16.0, exp_w)) ** 2
                            r_err = ((comb_r - exp_r) / max(1.8, exp_r)) ** 2
                            over_penalty = 0.85 if comb_w > exp_w * 1.35 else 0.0
                            merge_cost = dp[i - 1][j - 2] + w_err + 0.32 * r_err + 0.90 + over_penalty
                            if merge_cost < dp[i][j]:
                                dp[i][j] = merge_cost
                                par[i][j] = (i - 1, j - 2, "two")

            if dp[n][m] < INF:
                assigned: list[tuple[float, float, float, float]] = [(x0, y0, x1, y1)] * n
                ci, cj = n, m
                while ci > 0 and cj > 0:
                    step = par[ci][cj]
                    if step is None:
                        break
                    pi, pj, kind = step
                    if kind == "one":
                        assigned[ci - 1] = self._trim_outer_symbol_units(tokens[ci - 1], blobs[cj - 1]["units"], line_box)
                    elif kind == "two":
                        comb_units = blobs[cj - 2]["units"] + blobs[cj - 1]["units"]
                        assigned[ci - 1] = self._trim_outer_symbol_units(tokens[ci - 1], comb_units, line_box)
                    ci, cj = pi, pj
                return list(zip(tokens, assigned))

        # Case B: More OCR tokens than physical blobs (e.g., two words physically touched or OCR split 1 word).
        # Lock every clear inter-word gap, assign extra tokens to the widest/highest-Rasm blobs via DP,
        # and split inside those blobs strictly along 2D CCA sub-unit boundaries (or watershed valleys)!
        total_bw = max(1.0, sum(blob_widths))
        total_tw = max(1.0, sum(weights))
        pref_tw = [0.0] * (n + 1)
        pref_r = [0.0] * (n + 1)
        for i in range(n):
            pref_tw[i + 1] = pref_tw[i] + weights[i]
            pref_r[i + 1] = pref_r[i] + exp_rasms[i]

        INF = 1e18
        dp_b = [[INF] * (n + 1) for _ in range(m + 1)]
        par_b = [[0] * (n + 1) for _ in range(m + 1)]
        dp_b[0][0] = 0.0
        for b_idx in range(1, m + 1):
            target_tw = (blob_widths[b_idx - 1] / total_bw) * total_tw
            actual_r = blob_rasms[b_idx - 1]
            for j in range(b_idx, n - (m - b_idx) + 1):
                for i in range(b_idx - 1, j):
                    if dp_b[b_idx - 1][i] >= INF:
                        continue
                    seg_tw = pref_tw[j] - pref_tw[i] + space_weight * (j - i - 1) * 0.45
                    seg_r = pref_r[j] - pref_r[i]
                    err = ((seg_tw - target_tw) / max(1.5, target_tw)) ** 2
                    err += 0.22 * ((seg_r - actual_r) / max(2.0, actual_r)) ** 2
                    if j - i > 1:
                        err += 0.22 * (j - i - 1)
                    cost = dp_b[b_idx - 1][i] + err
                    if cost < dp_b[b_idx][j]:
                        dp_b[b_idx][j] = cost
                        par_b[b_idx][j] = i

        if dp_b[m][n] < INF:
            blob_token_ranges: list[tuple[int, int]] = [(0, 0)] * m
            cur = n
            for b_idx in range(m, 0, -1):
                prev = par_b[b_idx][cur]
                blob_token_ranges[b_idx - 1] = (prev, cur)
                cur = prev

            aligned_pairs: list[tuple[str, tuple[float, float, float, float]]] = []
            for blob, (ti0, ti1) in zip(blobs, blob_token_ranges):
                sub_n = ti1 - ti0
                if sub_n == 1:
                    aligned_pairs.append((tokens[ti0], self._trim_outer_symbol_units(tokens[ti0], blob["units"], line_box)))
                    continue

                # If OCR hallucinated space(s) inside one printed Arabic word (e.g. أوغستا -> أو + غستا
                # or مندلبوم -> مند + لبوم), re-join adjacent split fragments on this single physical blob!
                sub_toks = list(tokens[ti0:ti1])
                if len(sub_toks) >= 2:
                    merged_sub = [sub_toks[0]]
                    for nxt_t in sub_toks[1:]:
                        if self._should_rejoin_split_arabic_pair(
                            merged_sub[-1], nxt_t, blob, tau_word, is_rtl
                        ):
                            merged_sub[-1] = f"{merged_sub[-1]}{nxt_t}"
                        else:
                            merged_sub.append(nxt_t)
                    sub_toks = merged_sub
                sub_n = len(sub_toks)
                if sub_n == 1:
                    aligned_pairs.append((sub_toks[0], self._trim_outer_symbol_units(sub_toks[0], blob["units"], line_box)))
                    continue

                # Split this single blob into sub_n tokens along internal 2D CCA sub-unit gaps first,
                # falling back to minimum-ink vertical watershed valley if two glyphs literally touch!
                bx0, by0, bx1, by1 = blob["x0"], blob["y0"], blob["x1"], blob["y1"]
                sub_units = blob["units"]
                sub_gaps: list[tuple[float, float, float, float]] = []
                for ui in range(len(sub_units) - 1):
                    u_a, u_b = sub_units[ui], sub_units[ui + 1]
                    if is_rtl:
                        gx0, gx1 = u_b[2], u_a[0]
                    else:
                        gx0, gx1 = u_a[2], u_b[0]
                    if gx1 > gx0:
                        sub_gaps.append((gx0, gx1, gx1 - gx0, 0.5 * (gx0 + gx1)))

                sub_w = [self._visual_word_weight(t) for t in sub_toks]
                sub_tot = max(1e-6, sum(sub_w))
                sub_span = max(1.0, bx1 - bx0)
                split_edges: list[tuple[float, float]] = []
                used_g: set[int] = set()
                acc = 0.0
                for k_idx in range(sub_n - 1):
                    acc += sub_w[k_idx]
                    frac = acc / sub_tot
                    est_x = (bx1 - frac * sub_span) if is_rtl else (bx0 + frac * sub_span)
                    best_g = None
                    best_score = 1e18
                    snap_rad = max(line_h * 0.75, sub_span * 0.38)
                    for gi, g in enumerate(sub_gaps):
                        if gi in used_g:
                            continue
                        dist = abs(g[3] - est_x)
                        if dist <= snap_rad:
                            score = dist - g[2] * 2.5
                            if score < best_score:
                                best_score = score
                                best_g = (gi, g)
                    if best_g is not None:
                        used_g.add(best_g[0])
                        split_edges.append((best_g[1][0], best_g[1][1]))
                    else:
                        wx = self._watershed_split_x(bin_ink, bx0, by0, bx1, by1, est_x, max(6.0, sub_span * 0.16))
                        split_edges.append((wx, wx))
                split_edges.sort(key=lambda e: 0.5 * (e[0] + e[1]), reverse=is_rtl)
                for k_idx in range(sub_n):
                    if is_rtl:
                        wx1 = bx1 if k_idx == 0 else split_edges[k_idx - 1][0]
                        wx0 = bx0 if k_idx == sub_n - 1 else split_edges[k_idx][1]
                    else:
                        wx0 = bx0 if k_idx == 0 else split_edges[k_idx - 1][1]
                        wx1 = bx1 if k_idx == sub_n - 1 else split_edges[k_idx][0]
                    if wx1 <= wx0:
                        mid = 0.5 * (wx0 + wx1)
                        wx0, wx1 = mid - 2.0, mid + 2.0
                    aligned_pairs.append((sub_toks[k_idx], (wx0, y0, wx1, y1)))
            if aligned_pairs:
                return aligned_pairs

        return [(tok, (x0, y0, x1, y1)) for tok in tokens]

    def _word_boxes_from_gaps(
        self,
        *,
        tokens: list[str],
        line_box: tuple[float, float, float, float],
        gaps: list[tuple[float, float, float, float]],
        is_rtl: bool,
        space_weight: float = 0.85,
    ) -> list[tuple[float, float, float, float]]:
        x0, y0, x1, y1 = line_box
        n = len(tokens)
        if n == 0:
            return []
        if n == 1:
            return [(x0, y0, x1, y1)]

        ordered_all = sorted(gaps, key=lambda g: g[3], reverse=is_rtl)
        if len(ordered_all) == n - 1:
            blobs = self._blobs_from_ordered_gaps(line_box, ordered_all, is_rtl)
            return [(bx0, y0, bx1, y1) for bx0, bx1 in blobs]

        # Separate real inter-word spaces from tiny intra-word Arabic non-connector gaps
        nat_gaps = sorted(self._detect_natural_word_gaps(gaps, line_box), key=lambda g: g[3], reverse=is_rtl)
        if len(nat_gaps) == n - 1:
            blobs = self._blobs_from_ordered_gaps(line_box, nat_gaps, is_rtl)
            return [(bx0, y0, bx1, y1) for bx0, bx1 in blobs]

        weights = [self._visual_word_weight(t) for t in tokens]
        line_h = max(8.0, y1 - y0)
        span_x = max(1.0, x1 - x0)

        # Case A: Fewer tokens than physical word blobs (e.g., OCR merged two words or dropped a short word).
        # Use width-matched DP over the real physical blobs so only the affected token merges or skips,
        # instead of blindly shifting or merging arbitrary neighbors.
        if nat_gaps and len(nat_gaps) > n - 1:
            blobs = self._blobs_from_ordered_gaps(line_box, nat_gaps, is_rtl)
            m = len(blobs)
            blob_widths = [max(4.0, b[1] - b[0]) for b in blobs]
            avg_px_per_unit = sum(blob_widths) / max(1.0, sum(weights))
            INF = 1e18
            # dp[i][j] = min cost to align first i tokens to first j blobs.
            # Transitions: 1-to-1 (1 token -> 1 blob), 1-to-2 (merged token -> 2 adjacent blobs),
            # or skip 1 blob (when OCR dropped a word on this line).
            dp = [[INF] * (m + 1) for _ in range(n + 1)]
            par: list[list[tuple[int, int, str] | None]] = [[None] * (m + 1) for _ in range(n + 1)]
            dp[0][0] = 0.0
            for j in range(1, m + 1):
                # Allowing leading skipped blob at moderate cost
                dp[0][j] = dp[0][j - 1] + 1.15
                par[0][j] = (0, j - 1, "skip")

            for i in range(1, n + 1):
                exp_w = max(8.0, weights[i - 1] * avg_px_per_unit)
                for j in range(1, m + 1):
                    # 1) Skip blob j-1 (OCR omitted a printed word)
                    if dp[i][j - 1] < INF:
                        # Skipping a short word blob costs less than skipping a very wide word
                        skip_cost = dp[i][j - 1] + 0.68 + 0.28 * (blob_widths[j - 1] / max(12.0, line_h * 1.4))
                        if skip_cost < dp[i][j]:
                            dp[i][j] = skip_cost
                            par[i][j] = (i, j - 1, "skip")
                    # 2) Match token i-1 to single blob j-1
                    if dp[i - 1][j - 1] < INF:
                        w_err = ((blob_widths[j - 1] - exp_w) / max(14.0, exp_w)) ** 2
                        cost = dp[i - 1][j - 1] + w_err
                        if cost < dp[i][j]:
                            dp[i][j] = cost
                            par[i][j] = (i - 1, j - 1, "one")
                    # 3) Never merge two physical blobs separated by a clear inter-word space.
                    # Only allow merging when the intervening gap is narrow (e.g. a wide intra-word split),
                    # not a full printed word space.
                    if j >= 2 and dp[i - 1][j - 2] < INF:
                        gap_between = nat_gaps[j - 2][2]
                        median_nat_gap = sorted(g[2] for g in nat_gaps)[len(nat_gaps) // 2]
                        if gap_between < median_nat_gap * 0.62:
                            comb_w = abs(blobs[j - 2][1] - blobs[j - 1][0]) if is_rtl else abs(blobs[j - 1][1] - blobs[j - 2][0])
                            w_err = ((comb_w - exp_w) / max(16.0, exp_w)) ** 2
                            over_penalty = 0.85 if comb_w > exp_w * 1.35 else 0.0
                            merge_cost = dp[i - 1][j - 2] + w_err + 0.85 + over_penalty
                            if merge_cost < dp[i][j]:
                                dp[i][j] = merge_cost
                                par[i][j] = (i - 1, j - 2, "two")

            if dp[n][m] < INF:
                assigned: list[tuple[float, float, float, float]] = [(x0, y0, x1, y1)] * n
                ci, cj = n, m
                while ci > 0 and cj > 0:
                    step = par[ci][cj]
                    if step is None:
                        break
                    pi, pj, kind = step
                    if kind == "one":
                        bx0, bx1 = blobs[cj - 1]
                        assigned[ci - 1] = (bx0, y0, bx1, y1)
                    elif kind == "two":
                        bx0 = min(blobs[cj - 2][0], blobs[cj - 1][0])
                        bx1 = max(blobs[cj - 2][1], blobs[cj - 1][1])
                        assigned[ci - 1] = (bx0, y0, bx1, y1)
                    ci, cj = pi, pj
                return assigned

        # Case B: More tokens than natural word blobs (e.g., two words barely touched or OCR split 1 word).
        # Lock EVERY clear natural word gap first, and place only the remaining extra splits inside
        # the blobs whose tokens exceed their width—always snapped to internal zero-ink gaps!
        if nat_gaps and len(nat_gaps) < n - 1:
            blobs = self._blobs_from_ordered_gaps(line_box, nat_gaps, is_rtl)
            m = len(blobs)
            blob_widths = [max(4.0, b[1] - b[0]) for b in blobs]
            total_bw = max(1.0, sum(blob_widths))
            total_tw = max(1.0, sum(weights))
            pref_tw = [0.0] * (n + 1)
            for i in range(n):
                pref_tw[i + 1] = pref_tw[i] + weights[i]

            # DP partition n tokens across m physical blobs (each blob gets >= 1 token)
            INF = 1e18
            dp = [[INF] * (n + 1) for _ in range(m + 1)]
            par_b = [[0] * (n + 1) for _ in range(m + 1)]
            dp[0][0] = 0.0
            for b_idx in range(1, m + 1):
                target_tw = (blob_widths[b_idx - 1] / total_bw) * total_tw
                for j in range(b_idx, n - (m - b_idx) + 1):
                    for i in range(b_idx - 1, j):
                        if dp[b_idx - 1][i] >= INF:
                            continue
                        seg_tw = pref_tw[j] - pref_tw[i] + space_weight * (j - i - 1) * 0.45
                        err = ((seg_tw - target_tw) / max(1.5, target_tw)) ** 2
                        if j - i > 1:
                            err += 0.25 * (j - i - 1)
                        cost = dp[b_idx - 1][i] + err
                        if cost < dp[b_idx][j]:
                            dp[b_idx][j] = cost
                            par_b[b_idx][j] = i

            if dp[m][n] < INF:
                blob_token_ranges: list[tuple[int, int]] = [(0, 0)] * m
                cur = n
                for b_idx in range(m, 0, -1):
                    prev = par_b[b_idx][cur]
                    blob_token_ranges[b_idx - 1] = (prev, cur)
                    cur = prev

                boxes: list[tuple[float, float, float, float]] = []
                for (bx0, bx1), (ti0, ti1) in zip(blobs, blob_token_ranges):
                    sub_n = ti1 - ti0
                    if sub_n == 1:
                        boxes.append((bx0, y0, bx1, y1))
                        continue
                    # Split this single blob into sub_n pieces, snapping strictly to internal zero-ink gaps
                    sub_w = weights[ti0:ti1]
                    sub_tot = max(1e-6, sum(sub_w))
                    sub_span = max(1.0, bx1 - bx0)
                    internal_gaps = [g for g in ordered_all if bx0 + 2.0 < g[3] < bx1 - 2.0]
                    split_edges: list[tuple[float, float]] = []
                    acc = 0.0
                    used_ids: set[int] = set()
                    for k_idx in range(sub_n - 1):
                        acc += sub_w[k_idx]
                        frac = acc / sub_tot
                        est_x = (bx1 - frac * sub_span) if is_rtl else (bx0 + frac * sub_span)
                        best_g = None
                        best_score = 1e18
                        for gi, g in enumerate(internal_gaps):
                            if gi in used_ids:
                                continue
                            dist = abs(g[3] - est_x)
                            if dist <= max(line_h * 0.85, sub_span * 0.42):
                                score = dist - g[2] * 2.2
                                if score < best_score:
                                    best_score = score
                                    best_g = (gi, g)
                        if best_g is not None:
                            used_ids.add(best_g[0])
                            split_edges.append((best_g[1][0], best_g[1][1]))
                        else:
                            split_edges.append((est_x, est_x))
                    split_edges.sort(key=lambda e: (e[0] + e[1]) * 0.5, reverse=is_rtl)
                    for k_idx in range(sub_n):
                        if is_rtl:
                            wx1 = bx1 if k_idx == 0 else split_edges[k_idx - 1][0]
                            wx0 = bx0 if k_idx == sub_n - 1 else split_edges[k_idx][1]
                        else:
                            wx0 = bx0 if k_idx == 0 else split_edges[k_idx - 1][1]
                            wx1 = bx1 if k_idx == sub_n - 1 else split_edges[k_idx][0]
                        boxes.append((min(wx0, wx1), y0, max(wx0, wx1), y1))
                if len(boxes) == n:
                    return boxes

        # Fallback (e.g., line with no clearly separated natural gaps): snap every proportional estimate
        # to the nearest zero-ink column so boxes never bisect connected Arabic letters.
        total_w = sum(weights) + space_weight * (n - 1)
        est_splits: list[float] = []
        cursor = 0.0
        for idx in range(n - 1):
            cursor += weights[idx]
            mid_frac = (cursor + space_weight * 0.5) / total_w
            cursor += space_weight
            est_splits.append((x1 - mid_frac * span_x) if is_rtl else (x0 + mid_frac * span_x))

        snapped_edges: list[tuple[float, float]] = []
        used_g: set[int] = set()
        snap_rad = max(line_h * 0.9, (span_x / n) * 0.48)
        for est_x in est_splits:
            best_idx = -1
            best_score = 1e18
            for gi, g in enumerate(ordered_all):
                if gi in used_g:
                    continue
                dist = abs(g[3] - est_x)
                if dist <= snap_rad:
                    score = dist - g[2] * 1.8
                    if score < best_score:
                        best_score = score
                        best_idx = gi
            if best_idx >= 0:
                used_g.add(best_idx)
                snapped_edges.append((ordered_all[best_idx][0], ordered_all[best_idx][1]))
            else:
                snapped_edges.append((est_x, est_x))
        snapped_edges.sort(key=lambda e: (e[0] + e[1]) * 0.5, reverse=is_rtl)

        boxes = []
        for idx in range(n):
            if is_rtl:
                wx1 = x1 if idx == 0 else snapped_edges[idx - 1][0]
                wx0 = x0 if idx == n - 1 else snapped_edges[idx][1]
            else:
                wx0 = x0 if idx == 0 else snapped_edges[idx - 1][1]
                wx1 = x1 if idx == n - 1 else snapped_edges[idx][0]
            if wx1 <= wx0:
                mid = (wx0 + wx1) / 2.0
                wx0, wx1 = mid - 2.0, mid + 2.0
            boxes.append((wx0, y0, wx1, y1))
        return boxes

    def _map_paragraph_to_visual_lines(
        self,
        *,
        paragraph_text: str,
        visual_lines_px: list[tuple[float, float, float, float]],
        gray: Any | None,
        sx: float,
        sy: float,
        page_width: float,
        page_height: float,
        confidence: float,
        language_hints: list[str],
        block_index: int,
        base_line_index: int,
    ) -> tuple[list[dict[str, Any]], list[str]]:
        """Map a Surya paragraph (1+ wrapped lines) onto its actual OpenCV-detected visual lines & word blobs."""
        tokens = [
            tok.strip()
            for tok in self._clean_surya_text(paragraph_text).split()
            if tok.strip() and any(ch.isalnum() for ch in tok)
        ]
        if not tokens or not visual_lines_px:
            return [], []

        # Detect single-line 2-column TOC / index lines (e.g. "9 البحار العجوز..." or "البحار العجوز... 9")
        # where a wide column gap separates the page number on one side from the Arabic topic on the other!
        if len(visual_lines_px) == 1 and len(tokens) >= 2 and gray is not None:
            clusters = self._detect_line_ink_clusters(gray, visual_lines_px[0], max_clusters=2)
            if len(clusters) == 2:
                if STANDALONE_NUM_RE.match(tokens[0]) and not STANDALONE_NUM_RE.match(tokens[-1]):
                    toc_words, toc_line = self._map_multicolumn_row_to_line(
                        cells=[tokens[0], " ".join(tokens[1:])],
                        line_box_px=visual_lines_px[0],
                        gray=gray,
                        sx=sx,
                        sy=sy,
                        page_width=page_width,
                        page_height=page_height,
                        confidence=confidence,
                        language_hints=language_hints,
                        block_index=block_index,
                        line_index=base_line_index,
                    )
                    return toc_words, ([toc_line] if toc_line else [])
                if STANDALONE_NUM_RE.match(tokens[-1]) and not STANDALONE_NUM_RE.match(tokens[0]):
                    toc_words, toc_line = self._map_multicolumn_row_to_line(
                        cells=[" ".join(tokens[:-1]), tokens[-1]],
                        line_box_px=visual_lines_px[0],
                        gray=gray,
                        sx=sx,
                        sy=sy,
                        page_width=page_width,
                        page_height=page_height,
                        confidence=confidence,
                        language_hints=language_hints,
                        block_index=block_index,
                        line_index=base_line_index,
                    )
                    return toc_words, ([toc_line] if toc_line else [])

        is_rtl = self._is_arabic(paragraph_text)
        n = len(tokens)
        k = len(visual_lines_px)

        # Stage 1-3: 2D Connected-Component Analysis + Log-Space Otsu Bimodal Gap Clustering
        bin_ink = self._binarize_page_ink(gray) if gray is not None else None
        line_cca_units = [self._extract_line_cca_units(bin_ink, lb) for lb in visual_lines_px]
        use_cca = bin_ink is not None and any(len(u) > 0 for u in line_cca_units)

        line_blobs: list[list[dict[str, Any]]] = []
        line_word_gaps: list[list[tuple[float, float, float, float]]] = []
        line_taus: list[float] = []
        all_line_gaps: list[list[tuple[float, float, float, float]]] = []

        if use_cca:
            med_lh = sorted(max(8.0, lb[3] - lb[1]) for lb in visual_lines_px)[k // 2]
            para_all_gaps: list[float] = []
            per_line_raw_gaps: list[list[float]] = []
            for units in line_cca_units:
                glist = [units[i + 1][0] - units[i][2] for i in range(len(units) - 1) if units[i + 1][0] > units[i][2]]
                per_line_raw_gaps.append(glist)
                para_all_gaps.extend(glist)
            page_prior = self._log_otsu_gap_threshold(para_all_gaps, med_lh)
            has_tiny_digit_tok = any(
                len(t.strip(".,،؛:()[]\"'«»")) == 1 and any(c in "٠0" for c in t)
                for t in tokens
            )
            for li, (lb, units, glist) in enumerate(zip(visual_lines_px, line_cca_units, per_line_raw_gaps)):
                lh = max(8.0, lb[3] - lb[1])
                tau_line, _, _ = self._log_otsu_gap_threshold(glist, lh, page_prior=page_prior)
                blobs, wgaps = self._group_cca_units_into_blobs(units, tau_line, is_rtl=is_rtl)
                clean_units = units
                if not has_tiny_digit_tok:
                    word_blobs = [b for b in blobs if not self._is_standalone_punct_blob(b, lh)]
                    if word_blobs and len(word_blobs) < len(blobs):
                        blobs = word_blobs
                        wgaps = []
                        for bi in range(len(blobs) - 1):
                            b_a, b_b = blobs[bi], blobs[bi + 1]
                            gx0, gx1 = (b_b["x1"], b_a["x0"]) if is_rtl else (b_a["x1"], b_b["x0"])
                            wgaps.append((gx0, gx1, max(0.0, gx1 - gx0), 0.5 * (gx0 + gx1)))
                        clean_units = sorted(
                            (u for b in blobs for u in b["units"]),
                            key=lambda u: u[0],
                        )
                        line_cca_units[li] = clean_units
                line_blobs.append(blobs)
                line_word_gaps.append(wgaps)
                line_taus.append(tau_line)
                # Keep positive inter-unit gaps ONLY from kept word units so Tier 2 never resurrects stripped commas
                all_g = [
                    (clean_units[i][2], clean_units[i + 1][0], clean_units[i + 1][0] - clean_units[i][2], 0.5 * (clean_units[i][2] + clean_units[i + 1][0]))
                    for i in range(len(clean_units) - 1)
                    if clean_units[i + 1][0] > clean_units[i][2]
                ]
                all_line_gaps.append(all_g)
            vis_counts = [max(1, len(b)) for b in line_blobs]
            natural_word_gaps = line_word_gaps
        else:
            all_line_gaps = [self._extract_line_whitespace_gaps(gray, lb) for lb in visual_lines_px]
            natural_word_gaps = [
                self._detect_natural_word_gaps(gaps, lb)
                for gaps, lb in zip(all_line_gaps, visual_lines_px)
            ]
            vis_counts = [len(wg) + 1 for wg in natural_word_gaps]

        # Stage 4 (Deficit Fast-Path): When OCR returned FEWER tokens than physical 2D CCA blobs
        # across a multi-line paragraph (e.g., Surya dropped/truncated words), run Gotoh Affine-Gap
        # Viterbi directly across ALL paragraph blobs so intact lines never lose tokens across line breaks!
        if use_cca:
            flat_blobs: list[dict[str, Any]] = []
            for li, (lb_px, blist) in enumerate(zip(visual_lines_px, line_blobs)):
                for b in blist:
                    flat_blobs.append({**b, "line_idx": li, "line_box": lb_px})
            if 0 < n < len(flat_blobs):
                med_lh_g = sorted(max(8.0, lb[3] - lb[1]) for lb in visual_lines_px)[k // 2]
                gotoh_map = self._gotoh_align_tokens_to_paragraph_blobs(
                    tokens=tokens,
                    all_blobs=flat_blobs,
                    med_line_h=med_lh_g,
                )
                if gotoh_map is not None and len(gotoh_map) == n:
                    safe_w = max(1.0, float(page_width))
                    safe_h = max(1.0, float(page_height))
                    per_line_toks: list[list[tuple[str, dict[str, Any]]]] = [[] for _ in range(k)]
                    for tok, b_idx in zip(tokens, gotoh_map):
                        b_obj = flat_blobs[b_idx]
                        per_line_toks[b_obj["line_idx"]].append((tok, b_obj))
                    words_g: list[dict[str, Any]] = []
                    out_lines_g: list[str] = []
                    for l_offset, items in enumerate(per_line_toks):
                        if not items:
                            continue
                        out_lines_g.append(" ".join(t for t, _ in items))
                        for idx, (tok, b_obj) in enumerate(items):
                            wb_px = self._trim_outer_symbol_units(tok, b_obj["units"], b_obj["line_box"])
                            wx0, wy0, wx1, wy1 = wb_px[0] / sx, wb_px[1] / sy, wb_px[2] / sx, wb_px[3] / sy
                            nx0 = round(max(0.0, min(1.0, wx0 / safe_w)), 7)
                            ny0 = round(max(0.0, min(1.0, wy0 / safe_h)), 7)
                            nx1 = round(max(nx0, min(1.0, wx1 / safe_w)), 7)
                            ny1 = round(max(ny0, min(1.0, wy1 / safe_h)), 7)
                            polygon = [
                                {"x": nx0, "y": ny0},
                                {"x": nx1, "y": ny0},
                                {"x": nx1, "y": ny1},
                                {"x": nx0, "y": ny1},
                            ]
                            words_g.append(
                                {
                                    "text": tok,
                                    "confidence": round(max(0.0, min(1.0, float(confidence or 0.9))), 6),
                                    "polygon": polygon,
                                    "bboxRatio": {"x0": nx0, "y0": ny0, "x1": nx1, "y1": ny1},
                                    "languages": list(language_hints),
                                    "breakAfter": "LINE_BREAK" if idx == len(items) - 1 else "SPACE",
                                    "block": block_index,
                                    "paragraph": base_line_index + l_offset,
                                    "providerIndex": idx,
                                }
                            )
                    return words_g, out_lines_g
            elif k >= 2 and len(flat_blobs) < n <= len(flat_blobs) * 2 + 4:
                med_lh_s = sorted(max(8.0, lb[3] - lb[1]) for lb in visual_lines_px)[k // 2]
                surplus_ranges = self._surplus_align_tokens_to_paragraph_blobs(
                    tokens=tokens,
                    all_blobs=flat_blobs,
                    line_taus=line_taus,
                    med_line_h=med_lh_s,
                    is_rtl=is_rtl,
                )
                if surplus_ranges is not None and len(surplus_ranges) == len(flat_blobs):
                    # Convert per-blob token ranges into per-line token lists and emit via _align_tokens_to_cca_blobs
                    # so each line keeps its exact physical blobs, rejoins split Arabic pairs, or splits touching words locally!
                    per_line_ranges: list[list[tuple[int, int]]] = [[] for _ in range(k)]
                    for b_obj, tr in zip(flat_blobs, surplus_ranges):
                        per_line_ranges[b_obj["line_idx"]].append(tr)
                    safe_w = max(1.0, float(page_width))
                    safe_h = max(1.0, float(page_height))
                    words_s: list[dict[str, Any]] = []
                    out_lines_s: list[str] = []
                    for l_offset in range(k):
                        lr = per_line_ranges[l_offset]
                        if not lr:
                            continue
                        l_ti0 = lr[0][0]
                        l_ti1 = lr[-1][1]
                        l_toks = tokens[l_ti0:l_ti1]
                        if not l_toks:
                            continue
                        lb_px = visual_lines_px[l_offset]
                        tok_box_pairs = self._align_tokens_to_cca_blobs(
                            tokens=l_toks,
                            line_box=lb_px,
                            blobs=line_blobs[l_offset],
                            word_gaps=line_word_gaps[l_offset],
                            tau_word=line_taus[l_offset],
                            bin_ink=bin_ink,
                            is_rtl=is_rtl,
                        )
                        out_lines_s.append(" ".join(tok for tok, _ in tok_box_pairs))
                        for idx, (tok, wb_px) in enumerate(tok_box_pairs):
                            wx0, wy0, wx1, wy1 = wb_px[0] / sx, wb_px[1] / sy, wb_px[2] / sx, wb_px[3] / sy
                            nx0 = round(max(0.0, min(1.0, wx0 / safe_w)), 7)
                            ny0 = round(max(0.0, min(1.0, wy0 / safe_h)), 7)
                            nx1 = round(max(nx0, min(1.0, wx1 / safe_w)), 7)
                            ny1 = round(max(ny0, min(1.0, wy1 / safe_h)), 7)
                            polygon = [
                                {"x": nx0, "y": ny0},
                                {"x": nx1, "y": ny0},
                                {"x": nx1, "y": ny1},
                                {"x": nx0, "y": ny1},
                            ]
                            words_s.append(
                                {
                                    "text": tok,
                                    "confidence": round(max(0.0, min(1.0, float(confidence or 0.9))), 6),
                                    "polygon": polygon,
                                    "bboxRatio": {"x0": nx0, "y0": ny0, "x1": nx1, "y1": ny1},
                                    "languages": list(language_hints),
                                    "breakAfter": "LINE_BREAK" if idx == len(tok_box_pairs) - 1 else "SPACE",
                                    "block": block_index,
                                    "paragraph": base_line_index + l_offset,
                                    "providerIndex": idx,
                                }
                            )
                    return words_s, out_lines_s

        chosen_line_tokens: list[list[str]] = []
        chosen_line_gaps: list[list[tuple[float, float, float, float]]] = []
        tier2_blobs: list[list[dict[str, Any]]] | None = None

        # Tier 1: Exact visual word-count match across the paragraph's lines
        if sum(vis_counts) == n:
            pos = 0
            for cnt, wg in zip(vis_counts, natural_word_gaps):
                chosen_line_tokens.append(tokens[pos : pos + cnt])
                chosen_line_gaps.append(wg)
                pos += cnt
        else:
            # Tier 2: Global top (N - K) widest gaps across the paragraph's lines
            target_gaps = n - k
            used_tier2 = False
            if target_gaps >= 0 and gray is not None:
                tagged = [
                    (g[2], li, g)
                    for li, gaps in enumerate(all_line_gaps)
                    for g in gaps
                ]
                tagged.sort(key=lambda item: item[0], reverse=True)
                if len(tagged) >= target_gaps:
                    median_lh = sorted(lb[3] - lb[1] for lb in visual_lines_px)[k // 2]
                    min_chosen = tagged[target_gaps - 1][0] if target_gaps > 0 else median_lh
                    next_gap = tagged[target_gaps][0] if len(tagged) > target_gaps else 0.0
                    min_tier2_floor = max(4.0, median_lh * 0.14)
                    if use_cca and line_taus:
                        min_tier2_floor = max(min_tier2_floor, min(line_taus) * 0.85)
                    if min_chosen >= min_tier2_floor and (next_gap == 0.0 or min_chosen >= next_gap * 1.45):
                        per_line_sel: list[list[tuple[float, float, float, float]]] = [[] for _ in range(k)]
                        for _, li, g in tagged[:target_gaps]:
                            per_line_sel[li].append(g)
                        pos = 0
                        for li in range(k):
                            cnt = len(per_line_sel[li]) + 1
                            chosen_line_tokens.append(tokens[pos : pos + cnt])
                            chosen_line_gaps.append(per_line_sel[li])
                            pos += cnt
                        if use_cca:
                            tier2_blobs = []
                            for li in range(k):
                                sel_centers = {round(g[3], 2) for g in per_line_sel[li]}
                                units = line_cca_units[li]
                                if units:
                                    grps: list[list[tuple[float, float, float, float, int]]] = [[units[0]]]
                                    for ui in range(len(units) - 1):
                                        mid_c = round(0.5 * (units[ui][2] + units[ui + 1][0]), 2)
                                        if mid_c in sel_centers:
                                            grps.append([units[ui + 1]])
                                        else:
                                            grps[-1].append(units[ui + 1])
                                    b_list = []
                                    for grp in grps:
                                        ou = list(reversed(grp)) if is_rtl else list(grp)
                                        b_list.append({
                                            "x0": min(u[0] for u in grp),
                                            "y0": min(u[1] for u in grp),
                                            "x1": max(u[2] for u in grp),
                                            "y1": max(u[3] for u in grp),
                                            "units": ou,
                                            "unit_count": len(ou),
                                        })
                                    if is_rtl:
                                        b_list.reverse()
                                    tier2_blobs.append(b_list)
                                else:
                                    tier2_blobs.append([])
                        used_tier2 = True

            # Tier 3: Hybrid DP line wrapping guided by line pixel widths + visual counts, then 2D CCA Viterbi alignment
            if not used_tier2:
                chosen_line_tokens = self._assign_tokens_to_lines_dp(
                    tokens,
                    visual_lines_px,
                    vis_counts=vis_counts if sum(vis_counts) >= k else None,
                )
                chosen_line_gaps = all_line_gaps

        safe_w = max(1.0, float(page_width))
        safe_h = max(1.0, float(page_height))
        words: list[dict[str, Any]] = []
        out_lines: list[str] = []

        for l_offset, (line_toks, lb_px, lgaps) in enumerate(
            zip(chosen_line_tokens, visual_lines_px, chosen_line_gaps)
        ):
            if not line_toks:
                continue
            if use_cca and l_offset < len(line_blobs) and line_blobs[l_offset]:
                active_blobs = tier2_blobs[l_offset] if (tier2_blobs is not None and l_offset < len(tier2_blobs) and tier2_blobs[l_offset]) else line_blobs[l_offset]
                tok_box_pairs = self._align_tokens_to_cca_blobs(
                    tokens=line_toks,
                    line_box=lb_px,
                    blobs=active_blobs,
                    word_gaps=line_word_gaps[l_offset],
                    tau_word=line_taus[l_offset],
                    bin_ink=bin_ink,
                    is_rtl=is_rtl,
                )
            else:
                wboxes_px = self._word_boxes_from_gaps(
                    tokens=line_toks,
                    line_box=lb_px,
                    gaps=lgaps,
                    is_rtl=is_rtl,
                )
                tok_box_pairs = list(zip(line_toks, wboxes_px))
            out_lines.append(" ".join(tok for tok, _ in tok_box_pairs))
            for idx, (tok, wb_px) in enumerate(tok_box_pairs):
                wx0, wy0, wx1, wy1 = wb_px[0] / sx, wb_px[1] / sy, wb_px[2] / sx, wb_px[3] / sy
                nx0 = round(max(0.0, min(1.0, wx0 / safe_w)), 7)
                ny0 = round(max(0.0, min(1.0, wy0 / safe_h)), 7)
                nx1 = round(max(nx0, min(1.0, wx1 / safe_w)), 7)
                ny1 = round(max(ny0, min(1.0, wy1 / safe_h)), 7)
                polygon = [
                    {"x": nx0, "y": ny0},
                    {"x": nx1, "y": ny0},
                    {"x": nx1, "y": ny1},
                    {"x": nx0, "y": ny1},
                ]
                words.append(
                    {
                        "text": tok,
                        "confidence": round(max(0.0, min(1.0, float(confidence or 0.9))), 6),
                        "polygon": polygon,
                        "bboxRatio": {"x0": nx0, "y0": ny0, "x1": nx1, "y1": ny1},
                        "languages": list(language_hints),
                        "breakAfter": "LINE_BREAK" if idx == len(tok_box_pairs) - 1 else "SPACE",
                        "block": block_index,
                        "paragraph": base_line_index + l_offset,
                        "providerIndex": idx,
                    }
                )
        return words, out_lines

    def _partition_visual_lines_for_paragraphs(
        self,
        paragraphs: list[str],
        visual_lines_px: list[tuple[float, float, float, float]],
    ) -> list[tuple[str, list[tuple[float, float, float, float]]]]:
        """Assign detected visual lines inside a block to each HTML paragraph inside that block."""
        p_count = len(paragraphs)
        k_count = len(visual_lines_px)
        if p_count == 0 or k_count == 0:
            return []
        if p_count == 1:
            return [(paragraphs[0], visual_lines_px)]
        if p_count == k_count:
            return [(p, [lb]) for p, lb in zip(paragraphs, visual_lines_px)]
        if p_count > k_count:
            return [(" ".join(paragraphs), visual_lines_px)]

        para_weights = [
            sum(self._visual_word_weight(tok) for tok in p.split()) + 0.85 * max(0, len(p.split()) - 1)
            for p in paragraphs
        ]
        line_widths = [max(1.0, lb[2] - lb[0]) for lb in visual_lines_px]
        total_pw = max(1.0, sum(para_weights))
        total_lw = max(1.0, sum(line_widths))

        INF = 1e18
        dp = [[INF] * (k_count + 1) for _ in range(p_count + 1)]
        par = [[0] * (k_count + 1) for _ in range(p_count + 1)]
        dp[0][0] = 0.0
        for p in range(1, p_count + 1):
            target_lw = (para_weights[p - 1] / total_pw) * total_lw
            for j in range(p, k_count - (p_count - p) + 1):
                for i in range(p - 1, j):
                    if dp[p - 1][i] >= INF:
                        continue
                    got_lw = sum(line_widths[i:j])
                    cost = dp[p - 1][i] + ((got_lw - target_lw) / total_lw) ** 2
                    if cost < dp[p][j]:
                        dp[p][j] = cost
                        par[p][j] = i

        result: list[tuple[str, list[tuple[float, float, float, float]]]] = [("", [])] * p_count
        cur = k_count
        for p in range(p_count, 0, -1):
            prev = par[p][cur]
            result[p - 1] = (paragraphs[p - 1], visual_lines_px[prev:cur])
            cur = prev
        return result

    @staticmethod
    def _decode_gray_image(image_bytes: bytes) -> Any | None:
        try:
            import cv2
            import numpy as np

            arr = np.frombuffer(image_bytes, dtype=np.uint8)
            gray = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
            if gray is not None:
                return gray
        except Exception:
            pass
        try:
            import numpy as np
            from PIL import Image

            with Image.open(io.BytesIO(image_bytes)) as im:
                return np.array(im.convert("L"))
        except Exception:
            return None

    @staticmethod
    def _detect_ink_bands(
        gray: Any | None,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        expected_lines: int,
    ) -> list[tuple[float, float, float, float]]:
        if expected_lines <= 0:
            return []
        fallback_h = max(1.0, (y1 - y0) / expected_lines)
        fallback = [
            (x0, y0 + i * fallback_h, x1, y0 + (i + 1) * fallback_h)
            for i in range(expected_lines)
        ]
        if gray is None:
            return fallback

        try:
            import numpy as np

            h_img, w_img = gray.shape[:2]
            ix0 = max(0, min(w_img - 1, int(round(x0))))
            iy0 = max(0, min(h_img - 1, int(round(y0))))
            ix1 = max(ix0 + 1, min(w_img, int(round(x1))))
            iy1 = max(iy0 + 1, min(h_img, int(round(y1))))
            crop = gray[iy0:iy1, ix0:ix1]
            if crop.size == 0:
                return fallback

            ink = crop < 205
            row_counts = ink.sum(axis=1)
            min_row_ink = max(2, int(crop.shape[1] * 0.008))

            if expected_lines == 1:
                ys = np.flatnonzero(row_counts >= min_row_ink)
                col_counts = ink.sum(axis=0)
                xs = np.flatnonzero(col_counts >= 1)
                if len(ys) and len(xs):
                    return [
                        (
                            float(ix0 + int(xs[0])),
                            float(iy0 + int(ys[0])),
                            float(ix0 + int(xs[-1]) + 1),
                            float(iy0 + int(ys[-1]) + 1),
                        )
                    ]
                return fallback

            active_rows = np.flatnonzero(row_counts >= min_row_ink)
            if not len(active_rows):
                return fallback

            bands: list[list[int]] = []
            max_gap = max(2, int(crop.shape[0] / (expected_lines * 5.5)))
            for r in active_rows.tolist():
                if not bands or r > bands[-1][1] + max_gap:
                    bands.append([r, r])
                else:
                    bands[-1][1] = r

            if len(bands) > expected_lines:
                scored = sorted(
                    bands,
                    key=lambda b: int(row_counts[b[0] : b[1] + 1].sum()),
                    reverse=True,
                )[:expected_lines]
                bands = sorted(scored, key=lambda b: b[0])

            if len(bands) == expected_lines:
                refined: list[tuple[float, float, float, float]] = []
                for by0, by1 in bands:
                    sub = ink[by0 : by1 + 1, :]
                    xs = np.flatnonzero(sub.sum(axis=0) >= 1)
                    lx0 = float(ix0 + int(xs[0])) if len(xs) else x0
                    lx1 = float(ix0 + int(xs[-1]) + 1) if len(xs) else x1
                    refined.append((lx0, float(iy0 + by0), lx1, float(iy0 + by1 + 1)))
                return refined

            top_y = float(iy0 + int(active_rows[0]))
            bot_y = float(iy0 + int(active_rows[-1]) + 1)
            step = max(1.0, (bot_y - top_y) / expected_lines)
            refined = []
            for i in range(expected_lines):
                sy0 = int(max(0, round(top_y + i * step) - iy0))
                sy1 = int(min(crop.shape[0], round(top_y + (i + 1) * step) - iy0))
                sub = ink[sy0:max(sy0 + 1, sy1), :]
                xs = np.flatnonzero(sub.sum(axis=0) >= 1)
                lx0 = float(ix0 + int(xs[0])) if len(xs) else x0
                lx1 = float(ix0 + int(xs[-1]) + 1) if len(xs) else x1
                refined.append((lx0, top_y + i * step, lx1, top_y + (i + 1) * step))
            return refined
        except Exception:
            return fallback

    def _split_line_into_word_entries(
        self,
        *,
        line_text: str,
        bbox: tuple[float, float, float, float],
        page_width: float,
        page_height: float,
        confidence: float,
        language_hints: list[str],
        block_index: int,
        line_index: int,
    ) -> list[dict[str, Any]]:
        tokens = [
            tok.strip()
            for tok in str(line_text or "").split()
            if tok.strip() and any(ch.isalnum() for ch in tok)
        ]
        if not tokens:
            return []

        x0, y0, x1, y1 = bbox
        safe_w = max(1.0, float(page_width))
        safe_h = max(1.0, float(page_height))
        ny0 = round(max(0.0, min(1.0, y0 / safe_h)), 7)
        ny1 = round(max(ny0, min(1.0, y1 / safe_h)), 7)

        is_rtl = self._is_arabic(line_text)
        weights = [self._visual_word_weight(tok) for tok in tokens]
        space_weight = 0.75
        total_weight = sum(weights) + space_weight * max(0, len(tokens) - 1)
        span_x = max(1.0, x1 - x0)

        entries: list[dict[str, Any]] = []
        cursor = 0.0
        for idx, (tok, weight) in enumerate(zip(tokens, weights)):
            start_frac = cursor / total_weight
            end_frac = (cursor + weight) / total_weight
            cursor += weight + space_weight

            if is_rtl:
                wx1 = x1 - start_frac * span_x
                wx0 = x1 - end_frac * span_x
            else:
                wx0 = x0 + start_frac * span_x
                wx1 = x0 + end_frac * span_x

            nx0 = round(max(0.0, min(1.0, min(wx0, wx1) / safe_w)), 7)
            nx1 = round(max(nx0, min(1.0, max(wx0, wx1) / safe_w)), 7)
            polygon = [
                {"x": nx0, "y": ny0},
                {"x": nx1, "y": ny0},
                {"x": nx1, "y": ny1},
                {"x": nx0, "y": ny1},
            ]
            entries.append(
                {
                    "text": tok,
                    "confidence": round(max(0.0, min(1.0, float(confidence or 0.9))), 6),
                    "polygon": polygon,
                    "bboxRatio": {"x0": nx0, "y0": ny0, "x1": nx1, "y1": ny1},
                    "languages": list(language_hints),
                    "breakAfter": "LINE_BREAK" if idx == len(tokens) - 1 else "SPACE",
                    "block": block_index,
                    "paragraph": line_index,
                    "providerIndex": idx,
                }
            )
        return entries

    def _surya_line_chars_to_words(
        self,
        *,
        line_obj: Any,
        line_bbox: tuple[float, float, float, float],
        page_width: float,
        page_height: float,
        confidence: float,
        language_hints: list[str],
        line_index: int,
    ) -> list[dict[str, Any]] | None:
        chars = getattr(line_obj, "chars", None) or []
        if not chars:
            return None
        lx0, ly0, lx1, ly1 = line_bbox
        line_w = max(1.0, lx1 - lx0)
        line_h = max(1.0, ly1 - ly0)

        grouped: list[tuple[str, list[tuple[float, float, float, float]]]] = []
        cur_chars: list[str] = []
        cur_boxes: list[tuple[float, float, float, float]] = []
        all_cx0: list[float] = []
        all_cx1: list[float] = []

        word_gap_thresh = max(4.0, line_h * 0.18)
        for ch in chars:
            ch_text = str(getattr(ch, "text", "") or "")
            cb = getattr(ch, "bbox", None)
            if not ch_text.strip():
                if cur_chars:
                    grouped.append(("".join(cur_chars), cur_boxes))
                    cur_chars, cur_boxes = [], []
                continue
            if not cb or len(cb) < 4:
                return None
            bx0, by0, bx1, by1 = map(float, cb[:4])
            if bx1 < lx0 - line_w * 0.15 or bx0 > lx1 + line_w * 0.15 or by1 < ly0 - line_h * 0.6 or by0 > ly1 + line_h * 0.6:
                return None
            if cur_boxes:
                prev_box = cur_boxes[-1]
                prev_ch = cur_chars[-1][-1] if cur_chars[-1] else ""
                char_gap = max(bx0 - prev_box[2], prev_box[0] - bx1)
                prev_is_letter = any(c.isalnum() for c in "".join(cur_chars))
                prev_is_sep = (
                    prev_ch in CLOSING_SEP_SYMBOLS
                    or prev_ch == "."
                    or (prev_ch in '"\'' and prev_is_letter)
                )
                cur_is_open = ch_text[0] in OPENING_SYMBOLS or ch_text[0] in '<"'
                cur_is_letter = any(c.isalnum() for c in ch_text)
                symbol_split = (
                    (prev_is_letter and cur_is_open)
                    or (prev_is_sep and cur_is_letter)
                )
                if char_gap >= word_gap_thresh or symbol_split:
                    grouped.append(("".join(cur_chars), cur_boxes))
                    cur_chars, cur_boxes = [], []
            all_cx0.append(bx0)
            all_cx1.append(bx1)
            cur_chars.append(ch_text)
            cur_boxes.append((bx0, by0, bx1, by1))
        if cur_chars:
            grouped.append(("".join(cur_chars), cur_boxes))

        grouped = [(tok, boxes) for tok, boxes in grouped if any(ch.isalnum() for ch in tok)]
        if not grouped or not all_cx0:
            return None
        char_span = max(all_cx1) - min(all_cx0)
        if char_span < line_w * 0.35:
            return None

        safe_w = max(1.0, float(page_width))
        safe_h = max(1.0, float(page_height))
        entries: list[dict[str, Any]] = []
        for idx, (tok, boxes) in enumerate(grouped):
            nx0 = round(max(0.0, min(1.0, min(b[0] for b in boxes) / safe_w)), 7)
            ny0 = round(max(0.0, min(1.0, min(b[1] for b in boxes) / safe_h)), 7)
            nx1 = round(max(nx0, min(1.0, max(b[2] for b in boxes) / safe_w)), 7)
            ny1 = round(max(ny0, min(1.0, max(b[3] for b in boxes) / safe_h)), 7)
            polygon = [
                {"x": nx0, "y": ny0},
                {"x": nx1, "y": ny0},
                {"x": nx1, "y": ny1},
                {"x": nx0, "y": ny1},
            ]
            entries.append(
                {
                    "text": tok,
                    "confidence": round(max(0.0, min(1.0, float(confidence or 0.9))), 6),
                    "polygon": polygon,
                    "bboxRatio": {"x0": nx0, "y0": ny0, "x1": nx1, "y1": ny1},
                    "languages": list(language_hints),
                    "breakAfter": "LINE_BREAK" if idx == len(grouped) - 1 else "SPACE",
                    "block": 0,
                    "paragraph": line_index,
                    "providerIndex": idx,
                }
            )
        return entries

    @staticmethod
    def _surya_field(obj: Any, name: str, default: Any = None) -> Any:
        if isinstance(obj, dict):
            return obj.get(name, default)
        return getattr(obj, name, default)

    @staticmethod
    def _surya_bbox_from_block(block: Any) -> tuple[float, float, float, float] | None:
        bbox = block.get("bbox") if isinstance(block, dict) else getattr(block, "bbox", None)
        if bbox and len(bbox) >= 4:
            bx0, by0, bx1, by1 = map(float, bbox[:4])
            if bx1 > bx0 and by1 > by0:
                return (bx0, by0, bx1, by1)
        poly = block.get("polygon") if isinstance(block, dict) else getattr(block, "polygon", None)
        if poly and len(poly) >= 3:
            try:
                xs = [float(pt[0]) for pt in poly]
                ys = [float(pt[1]) for pt in poly]
                bx0, by0, bx1, by1 = min(xs), min(ys), max(xs), max(ys)
                if bx1 > bx0 and by1 > by0:
                    return (bx0, by0, bx1, by1)
            except Exception:
                return None
        return None

    def _call_surya_v2(self, rec: Any, pil_image: Any, *, full_page: bool) -> Any:
        # Surya 0.24+ supports skip_labels=[] (prevents skipping scanned Arabic pages
        # misclassified as Picture/Figure) and full_page=False (two-stage layout + block OCR).
        call_variants = [
            {"full_page": full_page, "skip_labels": []},
            {"full_page": full_page},
            {"skip_labels": []} if full_page else {"full_page": False},
            {},
        ]
        last_type_error: Exception | None = None
        for kwargs in call_variants:
            try:
                return rec([pil_image], **kwargs)
            except TypeError as exc:
                last_type_error = exc
                continue
        if last_type_error is not None:
            raise last_type_error
        return rec([pil_image])

    @classmethod
    def _strip_margin_watermarks(cls, gray: Any | None) -> Any | None:
        """Mask out narrow vertical margin watermarks (e.g. rotated @handle text or scanner spine lines)."""
        if gray is None:
            return None
        try:
            import numpy as np

            strips = cls._find_margin_watermark_strips(gray)
            if not strips:
                return gray
            bg_val = int(round(min(255.0, max(235.0, float(np.percentile(gray, 92))))))
            cleaned = gray.copy()
            for s0, s1 in strips:
                cleaned[:, s0:s1] = bg_val
            return cleaned
        except Exception:
            return gray

    def _estimate_page_line_blob_counts(
        self,
        clean_gray: Any,
        page_vlines: list[tuple[float, float, float, float]],
    ) -> list[int]:
        """Fast 2D CCA physical word count per detected visual line across the whole page."""
        if not page_vlines:
            return []
        bin_ink = self._binarize_page_ink(clean_gray)
        if bin_ink is None:
            return [max(1, len(self._detect_natural_word_gaps(self._extract_line_whitespace_gaps(clean_gray, lb), lb)) + 1) for lb in page_vlines]
        units_per_line = [self._extract_line_cca_units(bin_ink, lb) for lb in page_vlines]
        med_lh = sorted(max(8.0, lb[3] - lb[1]) for lb in page_vlines)[len(page_vlines) // 2]
        all_gaps: list[float] = []
        per_line_gaps: list[list[float]] = []
        for units in units_per_line:
            gl = [units[i + 1][0] - units[i][2] for i in range(len(units) - 1) if units[i + 1][0] > units[i][2]]
            per_line_gaps.append(gl)
            all_gaps.extend(gl)
        page_prior = self._log_otsu_gap_threshold(all_gaps, med_lh)
        counts: list[int] = []
        for lb, units, gl in zip(page_vlines, units_per_line, per_line_gaps):
            lh = max(8.0, lb[3] - lb[1])
            tau, _, _ = self._log_otsu_gap_threshold(gl, lh, page_prior=page_prior)
            blobs, _ = self._group_cca_units_into_blobs(units, tau, is_rtl=True)
            kept = [b for b in blobs if not self._is_standalone_punct_blob(b, lh)]
            counts.append(max(1, len(kept)) if blobs else 0)
        return counts

    def _extract_surya_v2_words(
        self,
        *,
        page_pred: Any,
        gray: Any | None,
        pil_w: int,
        pil_h: int,
        image_width: int,
        image_height: int,
        language_hints: list[str],
    ) -> tuple[list[dict[str, Any]], list[str], float, float, dict[str, Any]]:
        img_bbox = self._surya_field(page_pred, "image_bbox", None)
        if img_bbox and len(img_bbox) >= 4 and float(img_bbox[2]) > 0 and float(img_bbox[3]) > 0:
            coord_w = float(img_bbox[2])
            coord_h = float(img_bbox[3])
        else:
            coord_w = float(pil_w or image_width or 1)
            coord_h = float(pil_h or image_height or 1)

        blocks = self._surya_field(page_pred, "blocks", None) or []
        sorted_blocks = sorted(
            blocks,
            key=lambda b: (
                self._surya_field(b, "reading_order", 0)
                if self._surya_field(b, "reading_order", None) is not None
                else 0
            ),
        )

        clean_gray = self._strip_margin_watermarks(gray) if gray is not None else None
        sx = (clean_gray.shape[1] / coord_w) if clean_gray is not None else 1.0
        sy = (clean_gray.shape[0] / coord_h) if clean_gray is not None else 1.0

        words: list[dict[str, Any]] = []
        full_lines: list[str] = []
        skipped_count = 0
        error_count = 0
        labels: list[str] = []

        # Pre-parse all valid blocks so we can perform global unclaimed-line & boundary self-healing
        parsed_blocks: list[dict[str, Any]] = []
        for block_idx, block in enumerate(sorted_blocks):
            label = str(self._surya_field(block, "label", "") or self._surya_field(block, "raw_label", "") or "")
            if label:
                labels.append(label)
            if self._surya_field(block, "error", False):
                error_count += 1
            if self._surya_field(block, "skipped", False):
                skipped_count += 1
                continue
            raw_html = (
                self._surya_field(block, "html", None)
                or self._surya_field(block, "text", None)
                or self._surya_field(block, "raw", "")
                or ""
            )
            structured_rows = self._surya_html_to_structured_rows(raw_html)
            if not structured_rows:
                continue
            parsed_bbox = self._surya_bbox_from_block(block)
            if parsed_bbox is None:
                parsed_bbox = (0.0, 0.0, coord_w, coord_h)
            bx0, by0, bx1, by1 = parsed_bbox
            conf = float(self._surya_field(block, "confidence", None) or 0.92)
            # Skip vertical rotated margin watermark blocks (e.g. rotated Twitter: @ketab_n on left/right edge)
            bw_blk = max(1.0, bx1 - bx0)
            bh_blk = max(1.0, by1 - by0)
            in_outer_side = (bx1 <= coord_w * 0.12) or (bx0 >= coord_w * 0.88)
            if in_outer_side and bh_blk >= bw_blk * 2.4 and bw_blk <= coord_w * 0.09:
                skipped_count += 1
                continue

            row_texts = []
            cleaned_rows = []
            for r in structured_rows:
                raw_rt = " ".join(r["cells"]) if r["kind"] == "table_row" else r["text"]
                if self._is_watermark_text(raw_rt):
                    continue
                if r["kind"] == "table_row":
                    c_cells = [self._strip_inline_watermarks(c) for c in r["cells"]]
                    c_cells = [c for c in c_cells if c and not self._is_watermark_text(c)]
                    if not c_cells:
                        continue
                    cleaned_rows.append({"kind": "table_row", "cells": c_cells})
                    row_texts.append(" ".join(c_cells))
                else:
                    c_txt = self._strip_inline_watermarks(r["text"])
                    if not c_txt or self._is_watermark_text(c_txt):
                        continue
                    cleaned_rows.append({"kind": "para", "text": c_txt})
                    row_texts.append(c_txt)
            if not row_texts:
                skipped_count += 1
                continue
            structured_rows = cleaned_rows
            has_table = any(r["kind"] == "table_row" for r in structured_rows)
            tok_count = sum(
                len([t for t in self._clean_surya_text(rt).split() if t.strip() and any(ch.isalnum() for ch in t)])
                for rt in row_texts
            )
            parsed_blocks.append(
                {
                    "block_idx": block_idx,
                    "structured_rows": structured_rows,
                    "row_texts": row_texts,
                    "has_table": has_table,
                    "tok_count": tok_count,
                    "bbox": (bx0, by0, bx1, by1),
                    "conf": conf,
                    "page_line_ids": [],
                }
            )

        # Global Single-Column Page Visual-Line Assignment + Self-Healing:
        # Protects against Surya VLM bbox vertical drift (e.g. by0 starting 1 line too low and clipping
        # an indented Arabic paragraph's opening line, shifting all words down by 1 line!).
        page_vlines: list[tuple[float, float, float, float]] = []
        page_blob_counts: list[int] = []
        is_single_col_page = False
        if clean_gray is not None and parsed_blocks:
            # Verify blocks do not sit side-by-side in 2 columns (if two blocks overlap >50% vertically
            # without overlapping horizontally, treat as multi-column and use per-block crops).
            has_side_by_side = False
            for i in range(len(parsed_blocks)):
                ax0, ay0, ax1, ay1 = parsed_blocks[i]["bbox"]
                for j in range(i + 1, len(parsed_blocks)):
                    bx0, by0, bx1, by1 = parsed_blocks[j]["bbox"]
                    v_ov = min(ay1, by1) - max(ay0, by0)
                    min_h = max(1.0, min(ay1 - ay0, by1 - by0))
                    h_ov = min(ax1, bx1) - max(ax0, bx0)
                    if v_ov >= 0.45 * min_h and h_ov <= 0.0:
                        has_side_by_side = True
                        break
                if has_side_by_side:
                    break

            if not has_side_by_side and not any(pb["has_table"] for pb in parsed_blocks):
                raw_page_vlines = self._detect_visual_lines_in_box(
                    clean_gray, 0.0, 0.0, float(clean_gray.shape[1]), float(clean_gray.shape[0])
                )
                if raw_page_vlines:
                    is_single_col_page = True
                    page_vlines = raw_page_vlines
                    page_blob_counts = self._estimate_page_line_blob_counts(clean_gray, page_vlines)
                    med_lh_px = sorted(max(8.0, lb[3] - lb[1]) for lb in page_vlines)[len(page_vlines) // 2]

                    # Pass 1: Assign each page visual line to the single best vertically enclosing Surya block
                    y_ordered_idx = sorted(range(len(parsed_blocks)), key=lambda idx: parsed_blocks[idx]["bbox"][1])
                    line_owner: list[int | None] = [None] * len(page_vlines)
                    for li, lb in enumerate(page_vlines):
                        ly0, ly1 = lb[1], lb[3]
                        lcy = 0.5 * (ly0 + ly1)
                        lh = max(1.0, ly1 - ly0)
                        best_bi = None
                        best_score = -1.0
                        for bi in y_ordered_idx:
                            _, by0, _, by1 = parsed_blocks[bi]["bbox"]
                            by0_px, by1_px = by0 * sy, by1 * sy
                            ov = max(0.0, min(ly1, by1_px) - max(ly0, by0_px))
                            if ov >= 0.30 * lh or (by0_px - 0.15 * med_lh_px <= lcy <= by1_px + 0.15 * med_lh_px):
                                score = ov / lh
                                if score > best_score:
                                    best_score = score
                                    best_bi = bi
                        if best_bi is not None:
                            line_owner[li] = best_bi
                            parsed_blocks[best_bi]["page_line_ids"].append(li)

                    # Pass 2: Snap UNCLAIMED printed lines in gaps between blocks to the adjacent block
                    # whose |physical_blobs - ocr_tokens| error drops! (Fixes missing indented first lines!)
                    def _blk_blobs(bi: int) -> int:
                        return sum(page_blob_counts[li] for li in parsed_blocks[bi]["page_line_ids"])

                    for li in range(len(page_vlines)):
                        if line_owner[li] is not None or page_blob_counts[li] <= 0:
                            continue
                        lcy = 0.5 * (page_vlines[li][1] + page_vlines[li][3])
                        # Find nearest block immediately above and immediately below this unclaimed line
                        above_bi = None
                        above_dist = 1e18
                        below_bi = None
                        below_dist = 1e18
                        for bi in y_ordered_idx:
                            lids = parsed_blocks[bi]["page_line_ids"]
                            if lids:
                                top_y = page_vlines[lids[0]][1]
                                bot_y = page_vlines[lids[-1]][3]
                            else:
                                top_y = parsed_blocks[bi]["bbox"][1] * sy
                                bot_y = parsed_blocks[bi]["bbox"][3] * sy
                            if bot_y <= lcy and (lcy - bot_y) < above_dist:
                                above_dist = lcy - bot_y
                                above_bi = bi
                            if top_y >= lcy and (top_y - lcy) < below_dist:
                                below_dist = top_y - lcy
                                below_bi = bi

                        max_snap_dist = max(45.0, med_lh_px * 3.0)
                        cands: list[tuple[int, float, int]] = []
                        b_cnt = page_blob_counts[li]
                        for cand_bi, dist in ((above_bi, above_dist), (below_bi, below_dist)):
                            if cand_bi is None or dist > max_snap_dist:
                                continue
                            cur_blobs = _blk_blobs(cand_bi)
                            toks = parsed_blocks[cand_bi]["tok_count"]
                            cur_err = abs(cur_blobs - toks)
                            new_err = abs((cur_blobs + b_cnt) - toks)
                            gain = cur_err - new_err
                            if gain >= 2 or (cur_blobs == 0 and toks > 0):
                                cands.append((gain, -dist, cand_bi))
                        if cands:
                            cands.sort(reverse=True)
                            winner = cands[0][2]
                            line_owner[li] = winner
                            parsed_blocks[winner]["page_line_ids"].append(li)
                            parsed_blocks[winner]["page_line_ids"].sort()

                    # Pass 3: Heal 1-line boundary misassignment between vertically adjacent blocks
                    for pos in range(len(y_ordered_idx) - 1):
                        bi_a = y_ordered_idx[pos]
                        bi_b = y_ordered_idx[pos + 1]
                        lids_a = parsed_blocks[bi_a]["page_line_ids"]
                        lids_b = parsed_blocks[bi_b]["page_line_ids"]
                        if not lids_a or not lids_b:
                            continue
                        ta, tb = parsed_blocks[bi_a]["tok_count"], parsed_blocks[bi_b]["tok_count"]
                        ba, bb = _blk_blobs(bi_a), _blk_blobs(bi_b)
                        cur_total_err = abs(ba - ta) + abs(bb - tb)
                        # Option 1: move last line of A down to B
                        if len(lids_a) >= 2 and lids_a[-1] + 1 == lids_b[0]:
                            mv = page_blob_counts[lids_a[-1]]
                            err_1 = abs((ba - mv) - ta) + abs((bb + mv) - tb)
                            if err_1 + 3 <= cur_total_err:
                                moved = lids_a.pop()
                                lids_b.insert(0, moved)
                                line_owner[moved] = bi_b
                                continue
                        # Option 2: move first line of B up to A
                        if len(lids_b) >= 2 and lids_a[-1] + 1 == lids_b[0]:
                            mv = page_blob_counts[lids_b[0]]
                            err_2 = abs((ba + mv) - ta) + abs((bb - mv) - tb)
                            if err_2 + 3 <= cur_total_err:
                                moved = lids_b.pop(0)
                                lids_a.append(moved)
                                line_owner[moved] = bi_a

        for pb in parsed_blocks:
            block_idx = pb["block_idx"]
            structured_rows = pb["structured_rows"]
            row_texts = pb["row_texts"]
            bx0, by0, bx1, by1 = pb["bbox"]
            conf = pb["conf"]

            if is_single_col_page and pb["page_line_ids"]:
                visual_lines_px = [page_vlines[li] for li in sorted(pb["page_line_ids"])]
            else:
                # Subtle horizontal padding only (2.5%) so indented first lines aren't clipped
                # without ever reaching into outer-margin watermarks
                eff_bx0, eff_bx1 = bx0, bx1
                if (bx1 - bx0) >= coord_w * 0.48:
                    pad_x = coord_w * 0.025
                    eff_bx0 = max(0.0, bx0 - pad_x)
                    eff_bx1 = min(coord_w, bx1 + pad_x)
                visual_lines_px = self._detect_visual_lines_in_box(
                    clean_gray,
                    eff_bx0 * sx,
                    by0 * sy,
                    eff_bx1 * sx,
                    by1 * sy,
                )
            if clean_gray is None and len(row_texts) > 1:
                visual_lines_px = self._detect_ink_bands(
                    None,
                    bx0 * sx,
                    by0 * sy,
                    bx1 * sx,
                    by1 * sy,
                    len(row_texts),
                )
            paired = self._partition_visual_lines_for_paragraphs(row_texts, visual_lines_px)
            running_line_idx = 0
            for row_idx, (para_txt, para_vlines) in enumerate(paired):
                row_meta = structured_rows[row_idx] if row_idx < len(structured_rows) else None
                if (
                    row_meta
                    and row_meta["kind"] == "table_row"
                    and len(row_meta.get("cells") or []) >= 2
                    and len(para_vlines) == 1
                ):
                    row_words, row_line = self._map_multicolumn_row_to_line(
                        cells=row_meta["cells"],
                        line_box_px=para_vlines[0],
                        gray=clean_gray,
                        sx=sx,
                        sy=sy,
                        page_width=coord_w,
                        page_height=coord_h,
                        confidence=conf,
                        language_hints=language_hints,
                        block_index=block_idx,
                        line_index=running_line_idx,
                    )
                    words.extend(row_words)
                    if row_line:
                        full_lines.append(row_line)
                    running_line_idx += 1
                    continue

                para_words, para_out_lines = self._map_paragraph_to_visual_lines(
                    paragraph_text=para_txt,
                    visual_lines_px=para_vlines,
                    gray=clean_gray,
                    sx=sx,
                    sy=sy,
                    page_width=coord_w,
                    page_height=coord_h,
                    confidence=conf,
                    language_hints=language_hints,
                    block_index=block_idx,
                    base_line_index=running_line_idx,
                )
                words.extend(para_words)
                full_lines.extend(para_out_lines)
                running_line_idx += max(1, len(para_vlines))

        # Fallback: if Surya emitted raw page HTML/text without structured blocks, segment across page ink bands
        if not words:
            page_raw = (
                self._surya_field(page_pred, "html", None)
                or self._surya_field(page_pred, "text", None)
                or self._surya_field(page_pred, "raw", "")
                or ""
            )
            fallback_lines = self._surya_html_to_lines(page_raw)
            if fallback_lines:
                visual_lines_px = self._detect_visual_lines_in_box(
                    clean_gray,
                    0.0,
                    0.0,
                    coord_w * sx,
                    coord_h * sy,
                )
                paired = self._partition_visual_lines_for_paragraphs(fallback_lines, visual_lines_px)
                running_line_idx = 0
                for para_txt, para_vlines in paired:
                    para_words, para_out_lines = self._map_paragraph_to_visual_lines(
                        paragraph_text=para_txt,
                        visual_lines_px=para_vlines,
                        gray=clean_gray,
                        sx=sx,
                        sy=sy,
                        page_width=coord_w,
                        page_height=coord_h,
                        confidence=0.85,
                        language_hints=language_hints,
                        block_index=0,
                        base_line_index=running_line_idx,
                    )
                    words.extend(para_words)
                    full_lines.extend(para_out_lines)
                    running_line_idx += max(1, len(para_vlines))

        diag = {
            "blockCount": len(sorted_blocks),
            "skippedCount": skipped_count,
            "errorCount": error_count,
            "labels": labels[:12],
        }
        return words, full_lines, coord_w, coord_h, diag

    def _surya_ocr(
        self,
        *,
        image_bytes: bytes,
        image_width: int,
        image_height: int,
        language_hints: list[str],
    ) -> dict[str, Any]:
        try:
            from PIL import Image
        except ImportError as exc:
            raise PageOcrProviderUnavailable("Pillow is required for Surya OCR. Install Pillow and restart.") from exc

        bundle = self._get_surya_predictors()
        pil_image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        pil_w, pil_h = pil_image.size
        gray = self._decode_gray_image(image_bytes)

        api = bundle["api"]
        rec = bundle["rec"]

        # Path A: Surya 2.x / 2.5 (VLM full-page + automatic two-stage block-mode fallback)
        if api == "v2":
            # Downscale the image sent to Surya's VLM (fewer vision tokens = much faster prefill),
            # while keeping `gray` at full 3.0x resolution for pixel-accurate OpenCV word boxes!
            max_dim_raw = str(os.environ.get("CAPTIONREADER_SURYA_MAX_DIM") or "1280").strip()
            try:
                max_dim = int(max_dim_raw)
            except ValueError:
                max_dim = 1280
            vlm_image = pil_image
            if max_dim > 0 and max(pil_w, pil_h) > max_dim:
                ratio = max_dim / float(max(pil_w, pil_h))
                new_w = max(64, int(round(pil_w * ratio)))
                new_h = max(64, int(round(pil_h * ratio)))
                resample = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
                vlm_image = pil_image.resize((new_w, new_h), resample)
            vlm_w, vlm_h = vlm_image.size

            surya_mode = str(os.environ.get("CAPTIONREADER_SURYA_MODE") or "auto").strip().lower()
            if surya_mode == "full_page":
                modes_to_try = [True]
            elif surya_mode == "block":
                modes_to_try = [False, True]
            else:
                modes_to_try = [True, False]

            # Quick blank-page check so empty pages never trigger a wasted 2nd VLM pass
            has_visible_ink = True
            if gray is not None:
                try:
                    import numpy as np

                    thresh = self._ink_threshold(gray)
                    has_visible_ink = int((gray < thresh).sum()) >= 120
                except Exception:
                    has_visible_ink = True

            last_diag: dict[str, Any] = {}
            coord_w = float(vlm_w or image_width or 1)
            coord_h = float(vlm_h or image_height or 1)
            used_mode = "full_page"

            with self._surya_infer_lock:
                for idx, use_full_page in enumerate(modes_to_try):
                    used_mode = "full_page" if use_full_page else "block"
                    try:
                        predictions = self._call_surya_v2(rec, vlm_image, full_page=use_full_page)
                    except Exception as exc:
                        if idx == 0 and len(modes_to_try) > 1 and has_visible_ink:
                            continue
                        raise PageOcrError(f"Surya OCR inference failed: {exc}") from exc

                    if not predictions:
                        if not has_visible_ink:
                            break
                        continue

                    words, full_lines, coord_w, coord_h, diag = self._extract_surya_v2_words(
                        page_pred=predictions[0],
                        gray=gray,
                        pil_w=vlm_w,
                        pil_h=vlm_h,
                        image_width=vlm_w,
                        image_height=vlm_h,
                        language_hints=language_hints,
                    )
                    last_diag = diag
                    if words:
                        return {
                            "text": "\n".join(full_lines),
                            "words": words,
                            "quality": {
                                "api": api,
                                "mode": used_mode,
                                "responseWidth": int(round(coord_w)),
                                "responseHeight": int(round(coord_h)),
                                "suryaInputWidth": int(vlm_w),
                                "suryaInputHeight": int(vlm_h),
                                **diag,
                            },
                        }
                    # Avoid wasting a second 15-30s VLM pass on truly blank pages
                    if not has_visible_ink:
                        break

            if last_diag.get("errorCount", 0) > 0:
                raise PageOcrError(
                    "Surya OCR inference server returned block errors (0 words). "
                    "Check your Surya backend logs (mlx_vlm.server or llama-server) — "
                    "if using MLX, ensure mlx_vlm.server is serving a Surya 2.5 model and not another cached HuggingFace model."
                )

            return {
                "text": "",
                "words": [],
                "quality": {
                    "api": api,
                    "mode": used_mode,
                    "responseWidth": int(round(coord_w)),
                    "responseHeight": int(round(coord_h)),
                    **last_diag,
                },
            }

        # Path B: Surya 1.x text_lines output
        with self._surya_infer_lock:
            try:
                if api == "v1_foundation":
                    predictions = rec([pil_image], det_predictor=bundle["det"])
                else:
                    try:
                        predictions = rec([pil_image], det_predictor=bundle["det"])
                    except TypeError:
                        surya_langs = [lang for lang in language_hints if lang] or ["ar", "en"]
                        predictions = rec([pil_image], [surya_langs], bundle["det"])
            except Exception as exc:
                raise PageOcrError(f"Surya OCR inference failed: {exc}") from exc

        if not predictions:
            return {"text": "", "words": [], "quality": {"api": api}}

        page_pred = predictions[0]
        img_bbox = self._surya_field(page_pred, "image_bbox", None)
        if img_bbox and len(img_bbox) >= 4 and float(img_bbox[2]) > 0 and float(img_bbox[3]) > 0:
            coord_w = float(img_bbox[2])
            coord_h = float(img_bbox[3])
        else:
            coord_w = float(pil_w or image_width or 1)
            coord_h = float(pil_h or image_height or 1)

        words = []
        full_lines = []
        text_lines_objs = self._surya_field(page_pred, "text_lines", None) or []
        sx = (gray.shape[1] / coord_w) if gray is not None else 1.0
        sy = (gray.shape[0] / coord_h) if gray is not None else 1.0
        for line_idx, line_obj in enumerate(text_lines_objs):
            raw_txt = str(self._surya_field(line_obj, "text", "") or "")
            cleaned_lines = self._surya_html_to_lines(raw_txt)
            line_txt = " ".join(cleaned_lines).strip()
            if not line_txt:
                continue
            bbox = self._surya_bbox_from_block(line_obj)
            if bbox is None:
                continue
            lx0, ly0, lx1, ly1 = bbox
            conf = float(self._surya_field(line_obj, "confidence", None) or 0.9)
            full_lines.append(line_txt)

            char_words = self._surya_line_chars_to_words(
                line_obj=line_obj,
                line_bbox=(lx0, ly0, lx1, ly1),
                page_width=coord_w,
                page_height=coord_h,
                confidence=conf,
                language_hints=language_hints,
                line_index=line_idx,
            )
            if char_words:
                words.extend(char_words)
            else:
                tight_lines = self._detect_visual_lines_in_box(
                    gray,
                    lx0 * sx,
                    ly0 * sy,
                    lx1 * sx,
                    ly1 * sy,
                )
                line_words, _ = self._map_paragraph_to_visual_lines(
                    paragraph_text=line_txt,
                    visual_lines_px=tight_lines,
                    gray=gray,
                    sx=sx,
                    sy=sy,
                    page_width=coord_w,
                    page_height=coord_h,
                    confidence=conf,
                    language_hints=language_hints,
                    block_index=0,
                    base_line_index=line_idx,
                )
                words.extend(line_words)

        return {
            "text": "\n".join(full_lines),
            "words": words,
            "quality": {
                "api": api,
                "responseWidth": int(round(coord_w)),
                "responseHeight": int(round(coord_h)),
            },
        }

    def _get_vision_client(self) -> Any:
        with self._provider_lock:
            if self._vision_client is not None:
                return self._vision_client
            try:
                from google.api_core.client_options import ClientOptions
                from google.cloud import vision
            except ImportError as exc:
                raise PageOcrProviderUnavailable(
                    "Google Cloud Vision support is not installed. Re-run the CaptionReader launcher after updating requirements.txt."
                ) from exc

            api_key = str(os.environ.get("CAPTIONREADER_GOOGLE_VISION_API_KEY") or "").strip()
            client_options = ClientOptions(api_key=api_key) if api_key else None
            try:
                self._vision_client = vision.ImageAnnotatorClient(client_options=client_options)
            except Exception as exc:
                raise PageOcrProviderUnavailable(
                    "Google Cloud Vision authentication is not configured. Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON file, "
                    "or set CAPTIONREADER_GOOGLE_VISION_API_KEY in captionreader.env."
                ) from exc
            return self._vision_client

    @staticmethod
    def _break_name(value: Any, enum_type: Any | None = None) -> str:
        try:
            if enum_type is not None:
                return str(enum_type(int(value)).name)
        except Exception:
            pass
        text = str(value or "").upper()
        if "." in text:
            text = text.rsplit(".", 1)[-1]
        if text.isdigit():
            mapping = {
                "0": "TYPE_UNSPECIFIED",
                "1": "SPACE",
                "2": "SURE_SPACE",
                "3": "EOL_SURE_SPACE",
                "4": "HYPHEN",
                "5": "LINE_BREAK",
            }
            return mapping.get(text, text)
        return text or "TYPE_UNSPECIFIED"

    @staticmethod
    def _normalize_polygon(
        vertices: Iterable[Any],
        width: int,
        height: int,
        *,
        normalized: bool = False,
    ) -> list[dict[str, float]]:
        result: list[dict[str, float]] = []
        safe_width = max(1, int(width))
        safe_height = max(1, int(height))
        for vertex in list(vertices)[:4]:
            x = float(getattr(vertex, "x", 0) or 0)
            y = float(getattr(vertex, "y", 0) or 0)
            if not normalized:
                x /= safe_width
                y /= safe_height
            result.append({"x": round(max(0.0, min(1.0, x)), 7), "y": round(max(0.0, min(1.0, y)), 7)})
        if len(result) < 4:
            result.extend({"x": 0.0, "y": 0.0} for _ in range(4 - len(result)))
        return result

    @staticmethod
    def _polygon_bbox(polygon: list[dict[str, float]]) -> dict[str, float]:
        xs = [float(point.get("x", 0.0)) for point in polygon]
        ys = [float(point.get("y", 0.0)) for point in polygon]
        return {
            "x0": round(min(xs), 7),
            "y0": round(min(ys), 7),
            "x1": round(max(xs), 7),
            "y1": round(max(ys), 7),
        }

    def _google_vision(
        self,
        *,
        image_bytes: bytes,
        image_width: int,
        image_height: int,
        language_hints: list[str],
    ) -> dict[str, Any]:
        try:
            from google.cloud import vision
        except ImportError as exc:
            raise PageOcrProviderUnavailable("google-cloud-vision is not installed.") from exc

        client = self._get_vision_client()
        image = vision.Image(content=image_bytes)
        image_context = vision.ImageContext(language_hints=language_hints)
        try:
            response = client.document_text_detection(image=image, image_context=image_context, retry=None, timeout=35)
        except Exception as exc:
            raise PageOcrError(f"Google Cloud Vision request failed: {exc}") from exc
        if response.error.message:
            raise PageOcrError(f"Google Cloud Vision returned an error: {response.error.message}")

        document = response.full_text_annotation
        words: list[dict[str, Any]] = []
        response_width = image_width
        response_height = image_height
        break_enum = getattr(getattr(vision, "TextAnnotation", None), "DetectedBreak", None)
        break_enum = getattr(break_enum, "BreakType", None)

        for page in document.pages:
            response_width = int(page.width or image_width)
            response_height = int(page.height or image_height)
            for block_index, block in enumerate(page.blocks):
                for paragraph_index, paragraph in enumerate(block.paragraphs):
                    for word_index, word in enumerate(paragraph.words):
                        text = "".join(str(symbol.text or "") for symbol in word.symbols).strip()
                        if not text:
                            continue
                        last_symbol = word.symbols[-1] if word.symbols else None
                        detected_break = getattr(getattr(last_symbol, "property", None), "detected_break", None)
                        break_after = self._break_name(getattr(detected_break, "type_", 0), break_enum)
                        polygon = self._normalize_polygon(
                            word.bounding_box.vertices,
                            response_width,
                            response_height,
                        )
                        languages = [
                            str(item.language_code or "")
                            for item in getattr(word.property, "detected_languages", [])
                            if str(item.language_code or "")
                        ]
                        confidence = float(getattr(word, "confidence", 0.0) or 0.0)
                        if confidence <= 0 and word.symbols:
                            symbol_confidences = [float(getattr(symbol, "confidence", 0.0) or 0.0) for symbol in word.symbols]
                            symbol_confidences = [value for value in symbol_confidences if value > 0]
                            confidence = sum(symbol_confidences) / len(symbol_confidences) if symbol_confidences else 0.0
                        words.append(
                            {
                                "text": text,
                                "confidence": round(max(0.0, min(1.0, confidence)), 6),
                                "polygon": polygon,
                                "bboxRatio": self._polygon_bbox(polygon),
                                "languages": languages,
                                "breakAfter": break_after,
                                "block": block_index,
                                "paragraph": paragraph_index,
                                "providerIndex": word_index,
                            }
                        )

        return {
            "text": str(document.text or ""),
            "words": words,
            "quality": {"responseWidth": response_width, "responseHeight": response_height},
        }

    def _get_document_ai_client(self, location: str) -> Any:
        with self._provider_lock:
            if self._document_ai_client is not None:
                return self._document_ai_client
            try:
                from google.api_core.client_options import ClientOptions
                from google.cloud import documentai_v1 as documentai
            except ImportError as exc:
                raise PageOcrProviderUnavailable(
                    "Google Document AI support is not installed. Re-run the CaptionReader launcher after updating requirements.txt."
                ) from exc
            try:
                self._document_ai_client = documentai.DocumentProcessorServiceClient(
                    client_options=ClientOptions(api_endpoint=f"{location}-documentai.googleapis.com")
                )
            except Exception as exc:
                raise PageOcrProviderUnavailable(
                    "Google Document AI authentication is not configured. Set GOOGLE_APPLICATION_CREDENTIALS to a service-account JSON file."
                ) from exc
            return self._document_ai_client

    @staticmethod
    def _document_ai_text(document_text: str, text_anchor: Any) -> str:
        parts: list[str] = []
        for segment in getattr(text_anchor, "text_segments", []) or []:
            start = int(getattr(segment, "start_index", 0) or 0)
            end = int(getattr(segment, "end_index", 0) or 0)
            if end > start:
                parts.append(document_text[start:end])
        return "".join(parts).strip()

    def _google_document_ai(
        self,
        *,
        image_bytes: bytes,
        image_width: int,
        image_height: int,
        language_hints: list[str],
    ) -> dict[str, Any]:
        try:
            from google.cloud import documentai_v1 as documentai
        except ImportError as exc:
            raise PageOcrProviderUnavailable("google-cloud-documentai is not installed.") from exc

        project_id = str(os.environ.get("CAPTIONREADER_GOOGLE_CLOUD_PROJECT") or "").strip()
        location = str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_LOCATION") or "us").strip()
        processor_id = str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_PROCESSOR_ID") or "").strip()
        processor_version = str(os.environ.get("CAPTIONREADER_DOCUMENT_AI_PROCESSOR_VERSION") or "").strip()
        if not project_id or not processor_id:
            raise PageOcrProviderUnavailable(
                "Document AI needs CAPTIONREADER_GOOGLE_CLOUD_PROJECT, CAPTIONREADER_DOCUMENT_AI_LOCATION, "
                "and CAPTIONREADER_DOCUMENT_AI_PROCESSOR_ID in captionreader.env."
            )

        client = self._get_document_ai_client(location)
        if processor_version:
            name = client.processor_version_path(project_id, location, processor_id, processor_version)
        else:
            name = client.processor_path(project_id, location, processor_id)

        raw_document = documentai.RawDocument(content=image_bytes, mime_type="image/png")
        try:
            hints = documentai.OcrConfig.Hints(language_hints=language_hints)
            ocr_config = documentai.OcrConfig(
                hints=hints,
                enable_symbol=True,
                enable_image_quality_scores=True,
            )
            process_options = documentai.ProcessOptions(ocr_config=ocr_config)
            request = documentai.ProcessRequest(
                name=name,
                raw_document=raw_document,
                process_options=process_options,
            )
            result = client.process_document(request=request, retry=None, timeout=35)
        except Exception as exc:
            raise PageOcrError(f"Google Document AI request failed: {exc}") from exc

        document = result.document
        words: list[dict[str, Any]] = []
        quality: dict[str, Any] = {}
        for page in document.pages:
            page_width = int(getattr(getattr(page, "image", None), "width", 0) or image_width)
            page_height = int(getattr(getattr(page, "image", None), "height", 0) or image_height)
            quality_scores = getattr(page, "image_quality_scores", None)
            if quality_scores:
                quality = {
                    "qualityScore": float(getattr(quality_scores, "quality_score", 0.0) or 0.0),
                    "defects": [
                        {
                            "type": str(getattr(defect, "type_", "")),
                            "confidence": float(getattr(defect, "confidence", 0.0) or 0.0),
                        }
                        for defect in getattr(quality_scores, "detected_defects", []) or []
                    ],
                }
            for token_index, token in enumerate(page.tokens):
                text = self._document_ai_text(document.text, token.layout.text_anchor)
                if not text:
                    continue
                bounding_poly = token.layout.bounding_poly
                normalized_vertices = list(getattr(bounding_poly, "normalized_vertices", []) or [])
                if normalized_vertices:
                    polygon = self._normalize_polygon(
                        normalized_vertices,
                        page_width,
                        page_height,
                        normalized=True,
                    )
                else:
                    polygon = self._normalize_polygon(
                        bounding_poly.vertices,
                        page_width,
                        page_height,
                    )
                break_after = self._break_name(getattr(getattr(token, "detected_break", None), "type_", 0))
                languages = [
                    str(item.language_code or "")
                    for item in getattr(token, "detected_languages", []) or []
                    if str(item.language_code or "")
                ]
                words.append(
                    {
                        "text": text,
                        "confidence": round(max(0.0, min(1.0, float(token.layout.confidence or 0.0))), 6),
                        "polygon": polygon,
                        "bboxRatio": self._polygon_bbox(polygon),
                        "languages": languages,
                        "breakAfter": break_after,
                        "providerIndex": token_index,
                    }
                )

        return {"text": str(document.text or ""), "words": words, "quality": quality}

    @staticmethod
    def _is_arabic(value: str) -> bool:
        return bool(ARABIC_PATTERN.search(str(value or "")))

    @staticmethod
    def _bbox_gap(first: dict[str, float], second: dict[str, float]) -> float:
        first_x0, first_x1 = float(first["x0"]), float(first["x1"])
        second_x0, second_x1 = float(second["x0"]), float(second["x1"])
        if first_x1 < second_x0:
            return second_x0 - first_x1
        if second_x1 < first_x0:
            return first_x0 - second_x1
        return 0.0

    @staticmethod
    def _vertical_overlap(first: dict[str, float], second: dict[str, float]) -> float:
        overlap = max(0.0, min(first["y1"], second["y1"]) - max(first["y0"], second["y0"]))
        height = max(1e-6, min(first["y1"] - first["y0"], second["y1"] - second["y0"]))
        return overlap / height

    @staticmethod
    def _union_polygon(first: dict[str, Any], second: dict[str, Any]) -> list[dict[str, float]]:
        boxes = [first["bboxRatio"], second["bboxRatio"]]
        x0 = min(float(box["x0"]) for box in boxes)
        y0 = min(float(box["y0"]) for box in boxes)
        x1 = max(float(box["x1"]) for box in boxes)
        y1 = max(float(box["y1"]) for box in boxes)
        return [
            {"x": x0, "y": y0},
            {"x": x1, "y": y0},
            {"x": x1, "y": y1},
            {"x": x0, "y": y1},
        ]

    def _merge_arabic_fragments(
        self,
        words: list[dict[str, Any]],
        *,
        image_width: int = 1000,
        image_height: int = 1414,
    ) -> list[dict[str, Any]]:
        """Merge split Arabic word fragments across any OCR provider (Google Vision, Document AI,
        Surya 1.x/2.x) using true pixel-isotropic geometry and per-line inter-word gap calibration.

        Fixes the classic Arabic OCR bug where non-joining letters (ا د ذ ر ز و ؤ ء) cause a single
        word (e.g. زوجته -> زو + جته, مندلبوم -> مند + لبوم, أوغستا -> أو + غستا) to be emitted as
        two separate highlight polygons — even when emitted out of RTL order or with a false LINE_BREAK."""
        if not words:
            return []

        safe_w = max(1.0, float(image_width or 1000))
        safe_h = max(1.0, float(image_height or 1414))

        # Build lightweight geometry records while keeping original index for non-Arabic order stability
        items: list[dict[str, Any]] = []
        for idx, source in enumerate(words):
            w = dict(source)
            box = w.get("bboxRatio") or self._polygon_bbox(w.get("polygon") or [])
            x0, y0, x1, y1 = float(box["x0"]), float(box["y0"]), float(box["x1"]), float(box["y1"])
            w["bboxRatio"] = {"x0": x0, "y0": y0, "x1": x1, "y1": y1}
            items.append(
                {
                    "word": w,
                    "orig_idx": idx,
                    "x0_px": x0 * safe_w,
                    "y0_px": y0 * safe_h,
                    "x1_px": x1 * safe_w,
                    "y1_px": y1 * safe_h,
                    "cy_px": 0.5 * (y0 + y1) * safe_h,
                    "h_px": max(1.0, (y1 - y0) * safe_h),
                }
            )

        # Group words into visual horizontal lines by vertical overlap so LTR-ordered or edge-split
        # fragments on the SAME line are always evaluated right-to-left as true physical neighbors.
        lines: list[dict[str, Any]] = []
        for it in sorted(items, key=lambda d: d["cy_px"]):
            best_ln = None
            best_dist = 1e18
            for ln in lines:
                ov = min(it["y1_px"], ln["y1"]) - max(it["y0_px"], ln["y0"])
                min_h = max(1.0, min(it["h_px"], ln["med_h"]))
                dist = abs(it["cy_px"] - ln["cy"])
                if ov >= 0.45 * min_h or dist <= 0.42 * max(it["h_px"], ln["med_h"]):
                    if dist < best_dist:
                        best_dist = dist
                        best_ln = ln
            if best_ln is not None:
                best_ln["items"].append(it)
                ys0 = [x["y0_px"] for x in best_ln["items"]]
                ys1 = [x["y1_px"] for x in best_ln["items"]]
                hs = sorted(x["h_px"] for x in best_ln["items"])
                best_ln["y0"] = sorted(ys0)[len(ys0) // 2]
                best_ln["y1"] = sorted(ys1)[len(ys1) // 2]
                best_ln["med_h"] = hs[len(hs) // 2]
                best_ln["cy"] = 0.5 * (best_ln["y0"] + best_ln["y1"])
            else:
                lines.append(
                    {
                        "items": [it],
                        "y0": it["y0_px"],
                        "y1": it["y1_px"],
                        "med_h": it["h_px"],
                        "cy": it["cy_px"],
                    }
                )

        # Compute page-wide median positive gap as a fallback prior for short 2-word lines
        all_pos_gaps: list[float] = []
        for ln in lines:
            ltr = sorted(ln["items"], key=lambda d: d["x0_px"])
            for i in range(len(ltr) - 1):
                g = ltr[i + 1]["x0_px"] - ltr[i]["x1_px"]
                if g > 2.0:
                    all_pos_gaps.append(g)
        all_pos_gaps.sort()
        page_med_gap = all_pos_gaps[len(all_pos_gaps) // 2] if all_pos_gaps else 0.0

        lines.sort(key=lambda ln: ln["cy"])
        merged_all: list[dict[str, Any]] = []

        for ln in lines:
            ln_items = ln["items"]
            ar_count = sum(1 for x in ln_items if self._is_arabic(str(x["word"].get("text") or "")))
            is_rtl_line = ar_count >= max(1, len(ln_items) // 2)
            # Sort Arabic lines strictly RTL (rightmost x1 first); LTR lines left-to-right
            if is_rtl_line:
                ln_items.sort(key=lambda d: -d["x1_px"])
            else:
                ln_items.sort(key=lambda d: d["x0_px"])

            # Estimate this line's true inter-word space from substantial gaps (>= 18% of line height)
            # using the 60th percentile so 1-2 mid-word splits (like فند + بتُ) never pull the estimate down.
            line_med_h = float(ln["med_h"])
            line_word_gaps = []
            for i in range(len(ln_items) - 1):
                a, b = ln_items[i], ln_items[i + 1]
                g = (a["x0_px"] - b["x1_px"]) if is_rtl_line else (b["x0_px"] - a["x1_px"])
                if g >= max(4.0, line_med_h * 0.18):
                    line_word_gaps.append(g)
            line_word_gaps.sort()
            if len(line_word_gaps) >= 3:
                est_word_space = line_word_gaps[int(len(line_word_gaps) * 0.60)]
            elif page_med_gap > 0.0:
                est_word_space = page_med_gap
            else:
                est_word_space = line_med_h * 0.32

            line_merged: list[dict[str, Any]] = []
            for cur_it in ln_items:
                current = cur_it["word"]
                if not line_merged:
                    line_merged.append(cur_it)
                    continue

                prev_it = line_merged[-1]
                previous = prev_it["word"]
                prev_txt = str(previous.get("text") or "").strip()
                curr_txt = str(current.get("text") or "").strip()

                # Signed horizontal gap in pixels (negative/zero = touching or overlapping!)
                signed_gap_px = (
                    (prev_it["x0_px"] - cur_it["x1_px"])
                    if is_rtl_line
                    else (cur_it["x0_px"] - prev_it["x1_px"])
                )
                gap_px = max(0.0, signed_gap_px)
                max_h_px = max(prev_it["h_px"], cur_it["h_px"], line_med_h * 0.75)

                same_line = (
                    min(prev_it["y1_px"], cur_it["y1_px"]) - max(prev_it["y0_px"], cur_it["y0_px"])
                ) / max(1.0, min(prev_it["h_px"], cur_it["h_px"])) >= 0.45

                has_symbol_boundary = bool(
                    (prev_txt and prev_txt[-1] in ALL_SPECIAL_SYMBOLS)
                    or (curr_txt and curr_txt[0] in ALL_SPECIAL_SYMBOLS)
                )
                break_after = str(previous.get("breakAfter") or "TYPE_UNSPECIFIED").upper()
                no_explicit_space = break_after not in SPACE_BREAKS

                prev_base = ARABIC_COMBINING_RE.sub("", prev_txt)
                curr_base = ARABIC_COMBINING_RE.sub("", curr_txt)
                prev_norm = re.sub(r"[أإآٱ]", "ا", prev_base).replace("ى", "ي")
                curr_norm = re.sub(r"[أإآٱ]", "ا", curr_base).replace("ى", "ي")
                starts_new_word = bool(
                    curr_base and (curr_base[0] in {"أ", "إ", "آ"} or curr_base.startswith("ال"))
                )
                ends_nonjoin = bool(prev_base and prev_base[-1] in (ARABIC_NON_JOIN_LEFT - {"ة"}))
                is_standalone_boundary = bool(
                    prev_norm in ARABIC_STANDALONE_NONJOIN_WORDS
                    or curr_norm in ARABIC_STANDALONE_START_WORDS
                )

                # In classical metal-type Arabic books (e.g. فند + بتُ or ذكر + ناه), non-joining letters
                # (ا د ذ ر ز و ؤ ء) often have an intra-word gap of 40-54% of the line's word space.
                # Allow merging up to 0.56 * est_word_space ONLY when neither half is a standalone word/particle.
                if is_standalone_boundary:
                    tight_px_limit = min(max_h_px * 0.08, max(2.5, est_word_space * 0.22))
                else:
                    tight_px_limit = min(max_h_px * 0.24, max(5.0, est_word_space * 0.56))

                # 1) Arabic fragment split after a non-joining letter (e.g. فند + بتُ, ذكر + ناه, زو + جته)
                touching_nonjoin_split = bool(
                    ends_nonjoin
                    and not starts_new_word
                    and gap_px <= max(2.5, tight_px_limit)
                    and min(len(prev_base), len(curr_base)) <= 4
                    and (not is_standalone_boundary or no_explicit_space)
                )
                # 2) Explicit no-space fragment continuation from provider (e.g. Vision SPACE_BREAKS absent)
                no_space_limit = (
                    min(max_h_px * 0.14, max(3.5, est_word_space * 0.34))
                    if is_standalone_boundary
                    else min(max_h_px * 0.24, max(5.0, est_word_space * 0.58))
                )
                no_space_merge = bool(
                    no_explicit_space
                    and gap_px <= no_space_limit
                )

                can_merge = (
                    not has_symbol_boundary
                    and self._is_arabic(prev_txt)
                    and self._is_arabic(curr_txt)
                    and same_line
                    and (no_space_merge or touching_nonjoin_split)
                )
                if not can_merge:
                    line_merged.append(cur_it)
                    continue

                combined_polygon = self._union_polygon(previous, current)
                combined_bbox = self._polygon_bbox(combined_polygon)
                previous["text"] = f"{prev_txt}{curr_txt}"
                previous["polygon"] = combined_polygon
                previous["bboxRatio"] = combined_bbox
                previous["confidence"] = round(
                    min(float(previous.get("confidence", 0.0)), float(current.get("confidence", 0.0))),
                    6,
                )
                previous["breakAfter"] = current.get("breakAfter") or previous.get("breakAfter")
                previous.setdefault("fragments", []).append(curr_txt)

                # Update prev_it pixel geometry in case a 3rd fragment also belongs to this same word
                prev_it["x0_px"] = float(combined_bbox["x0"]) * safe_w
                prev_it["y0_px"] = float(combined_bbox["y0"]) * safe_h
                prev_it["x1_px"] = float(combined_bbox["x1"]) * safe_w
                prev_it["y1_px"] = float(combined_bbox["y1"]) * safe_h
                prev_it["h_px"] = max(1.0, prev_it["y1_px"] - prev_it["y0_px"])

            merged_all.extend(it["word"] for it in line_merged)

        return merged_all

    def _finalize_word(self, word: dict[str, Any], index: int) -> dict[str, Any]:
        text = str(word.get("text") or "").strip()
        polygon = word.get("polygon") or []
        bbox = word.get("bboxRatio") or self._polygon_bbox(polygon)
        stable_payload = f"{index}:{text}:{bbox.get('x0')}:{bbox.get('y0')}:{bbox.get('x1')}:{bbox.get('y1')}"
        import hashlib

        word_id = hashlib.sha1(stable_payload.encode("utf-8")).hexdigest()[:16]
        return {
            "id": word_id,
            "text": text,
            "confidence": round(max(0.0, min(1.0, float(word.get("confidence", 0.0) or 0.0))), 6),
            "polygon": polygon,
            "bboxRatio": bbox,
            "languages": list(word.get("languages") or []),
            "breakAfter": str(word.get("breakAfter") or "TYPE_UNSPECIFIED"),
            "fragments": list(word.get("fragments") or []),
        }
