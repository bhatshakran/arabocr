from __future__ import annotations

import html as html_lib
from html.parser import HTMLParser
import importlib.util
import io
import json
import os
import re
import sqlite3
import threading
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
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
HTML_BLOCK_BREAK_RE = re.compile(
    r"<\s*(?:br\s*/?|/\s*(?:p|div|li|tr|h[1-6]|blockquote|pre))\s*>",
    re.IGNORECASE,
)
HTML_TAG_RE = re.compile(r"<[^>]+>")
DOT_LEADER_RE = re.compile(r"[.·•…_\-–—]{3,}")
STANDALONE_NUM_RE = re.compile(r"^[\(\[\s]*[0-9\u0660-\u0669\u06F0-\u06F9]{1,5}[\)\]\s.:،-]*$")
SPACE_BREAKS = {"SPACE", "SURE_SPACE", "EOL_SURE_SPACE", "LINE_BREAK", "WIDE_SPACE"}
CLOUD_PROVIDERS = {"google_vision", "google_document_ai"}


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
                return cached
            if reuse_existing:
                compatible = self._get_compatible_cached_page(
                    pdf_hash=pdf_hash, page_number=page_number,
                    image_width=image_width, image_height=image_height,
                    descriptor=descriptor, language_key=language_key,
                )
                if compatible is not None:
                    return compatible

        self._enforce_monthly_limit(descriptor.key)
        if before_provider is not None:
            before_provider()
        provider_result = self._run_provider(
            descriptor=descriptor,
            image_bytes=image_bytes,
            image_width=image_width,
            image_height=image_height,
            language_hints=language_values,
        )
        words = provider_result.get("words") or []
        if merge_arabic_fragments:
            words = self._merge_arabic_fragments(words)
        words = [self._finalize_word(word, index) for index, word in enumerate(words) if str(word.get("text") or "").strip()]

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
            "quality": provider_result.get("quality") or {},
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
        # Re-attach detached punctuation so Surya spacing around quotes/commas never shifts word boxes
        cleaned = re.sub(r"\s+([،؛.,:!؟»)\]}…]+)", r"\1", cleaned)
        cleaned = re.sub(r"([«(\[{]+)\s+", r"\1", cleaned)
        return cleaned.strip()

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
            elif ch in "،.,؛:!؟":
                total += 0.45
            else:
                total += 1.0
        return max(0.7, total)

    @staticmethod
    def _ink_threshold(crop: Any) -> float:
        import numpy as np

        bg = float(np.percentile(crop, 90))
        return min(215.0, max(140.0, bg - 40.0))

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
                    # 3) Match token i-1 to 2 adjacent blobs j-2..j-1 (only when OCR merged 2 words into 1 token)
                    if j >= 2 and dp[i - 1][j - 2] < INF:
                        comb_w = abs(blobs[j - 2][1] - blobs[j - 1][0]) if is_rtl else abs(blobs[j - 1][1] - blobs[j - 2][0])
                        w_err = ((comb_w - exp_w) / max(16.0, exp_w)) ** 2
                        # Only merge 2 physical blobs if the token is actually wide enough to span both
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
        tokens = [tok.strip() for tok in self._clean_surya_text(paragraph_text).split() if tok.strip()]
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
        all_line_gaps = [self._extract_line_whitespace_gaps(gray, lb) for lb in visual_lines_px]
        natural_word_gaps = [
            self._detect_natural_word_gaps(gaps, lb)
            for gaps, lb in zip(all_line_gaps, visual_lines_px)
        ]
        vis_counts = [len(wg) + 1 for wg in natural_word_gaps]

        chosen_line_tokens: list[list[str]] = []
        chosen_line_gaps: list[list[tuple[float, float, float, float]]] = []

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
                    if min_chosen >= max(4.0, median_lh * 0.14) and (next_gap == 0.0 or min_chosen >= next_gap * 1.45):
                        per_line_sel: list[list[tuple[float, float, float, float]]] = [[] for _ in range(k)]
                        for _, li, g in tagged[:target_gaps]:
                            per_line_sel[li].append(g)
                        pos = 0
                        for li in range(k):
                            cnt = len(per_line_sel[li]) + 1
                            chosen_line_tokens.append(tokens[pos : pos + cnt])
                            chosen_line_gaps.append(per_line_sel[li])
                            pos += cnt
                        used_tier2 = True

            # Tier 3: Hybrid DP line wrapping guided by line pixel widths + visual counts, then per-line gap snapping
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
            out_lines.append(" ".join(line_toks))
            wboxes_px = self._word_boxes_from_gaps(
                tokens=line_toks,
                line_box=lb_px,
                gaps=lgaps,
                is_rtl=is_rtl,
            )
            for idx, (tok, wb_px) in enumerate(zip(line_toks, wboxes_px)):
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
                        "breakAfter": "LINE_BREAK" if idx == len(line_toks) - 1 else "SPACE",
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
        tokens = [tok.strip() for tok in str(line_text or "").split() if tok.strip()]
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
            all_cx0.append(bx0)
            all_cx1.append(bx1)
            cur_chars.append(ch_text)
            cur_boxes.append((bx0, by0, bx1, by1))
        if cur_chars:
            grouped.append(("".join(cur_chars), cur_boxes))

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

        words: list[dict[str, Any]] = []
        full_lines: list[str] = []
        skipped_count = 0
        error_count = 0
        labels: list[str] = []

        sx = (gray.shape[1] / coord_w) if gray is not None else 1.0
        sy = (gray.shape[0] / coord_h) if gray is not None else 1.0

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

            row_texts = [
                " ".join(r["cells"]) if r["kind"] == "table_row" else r["text"]
                for r in structured_rows
            ]
            visual_lines_px = self._detect_visual_lines_in_box(
                gray,
                bx0 * sx,
                by0 * sy,
                bx1 * sx,
                by1 * sy,
            )
            if gray is None and len(row_texts) > 1:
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
                        gray=gray,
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
                    gray=gray,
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
                    gray,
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
                        gray=gray,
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

    def _merge_arabic_fragments(self, words: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not words:
            return []
        merged: list[dict[str, Any]] = []
        for source in words:
            current = dict(source)
            if not merged:
                merged.append(current)
                continue
            previous = merged[-1]
            previous_box = previous.get("bboxRatio") or self._polygon_bbox(previous.get("polygon") or [])
            current_box = current.get("bboxRatio") or self._polygon_bbox(current.get("polygon") or [])
            previous_height = max(1e-6, float(previous_box["y1"]) - float(previous_box["y0"]))
            current_height = max(1e-6, float(current_box["y1"]) - float(current_box["y0"]))
            gap = self._bbox_gap(previous_box, current_box)
            same_line = self._vertical_overlap(previous_box, current_box) >= 0.58
            no_explicit_space = str(previous.get("breakAfter") or "TYPE_UNSPECIFIED").upper() not in SPACE_BREAKS
            merge_gap = max(previous_height, current_height) * 0.20
            can_merge = (
                self._is_arabic(previous.get("text", ""))
                and self._is_arabic(current.get("text", ""))
                and same_line
                and no_explicit_space
                and gap <= merge_gap
            )
            if not can_merge:
                merged.append(current)
                continue

            combined_polygon = self._union_polygon(previous, current)
            previous["text"] = f"{previous.get('text', '')}{current.get('text', '')}"
            previous["polygon"] = combined_polygon
            previous["bboxRatio"] = self._polygon_bbox(combined_polygon)
            previous["confidence"] = round(
                min(float(previous.get("confidence", 0.0)), float(current.get("confidence", 0.0))),
                6,
            )
            previous["breakAfter"] = current.get("breakAfter") or previous.get("breakAfter")
            previous.setdefault("fragments", []).append(current.get("text", ""))
        return merged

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
