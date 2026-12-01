from __future__ import annotations

import importlib.util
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

    def provider_descriptor(self, provider: str) -> ProviderDescriptor:
        normalized = str(provider or "auto").strip().lower()
        if normalized == "auto":
            if self._document_ai_configured():
                normalized = "google_document_ai"
            else:
                normalized = "google_vision"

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

        return {
            "ok": True,
            "defaultProvider": "google_document_ai" if self._document_ai_configured() else "google_vision",
            "defaultRenderScale": self.default_render_scale,
            "monthlyPageLimit": self.monthly_page_limit,
            "month": month,
            "usage": usage,
            "cachedPages": cache_count,
            "credentials": credentials,
            "providers": {
                "google_vision": {
                    "label": "Google Cloud Vision",
                    "packageInstalled": self._has_package("google.cloud.vision"),
                    "configured": bool(
                        credentials["credentialsFileExists"]
                        or credentials["apiKeyConfigured"]
                        or str(os.environ.get("GOOGLE_CLOUD_PROJECT") or "").strip()
                        or str(os.environ.get("CAPTIONREADER_GOOGLE_CLOUD_PROJECT") or "").strip()
                    ),
                },
                "google_document_ai": {
                    "label": "Google Document AI Enterprise OCR",
                    "packageInstalled": self._has_package("google.cloud.documentai_v1"),
                    "configured": self._document_ai_configured()
                    and bool(
                        credentials["credentialsFileExists"]
                        or str(os.environ.get("GOOGLE_CLOUD_PROJECT") or "").strip()
                    ),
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
                """SELECT payload_json,image_width,image_height FROM page_ocr_cache
                WHERE pdf_hash=? AND page_number=?
                ORDER BY (provider=? AND language_key=?) DESC, (language_key=?) DESC,
                         created_at DESC, render_scale DESC""",
                (pdf_hash, page_number, descriptor.key, language_key, language_key),
            ).fetchall()
        for row in rows:
            try:
                if row['image_width'] <= 0 or row['image_height'] <= 0:
                    continue
                if abs((row['image_width'] / row['image_height']) / (image_width / image_height) - 1) > 0.02:
                    continue
                payload = json.loads(row['payload_json'])
                if payload.get('ok') is False or payload.get('page') != page_number or not isinstance(payload.get('words'), list):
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
            merge_gap = max(previous_height, current_height) * 0.62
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
