from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import sqlite3
import ssl
import threading
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel, Field

try:
    import jwt  # PyJWT
    from jwt import PyJWKClient  # type: ignore

    _HAS_PYJWT = True
except ImportError:
    jwt = None  # type: ignore
    PyJWKClient = None  # type: ignore
    _HAS_PYJWT = False

try:
    import boto3  # type: ignore

    _HAS_BOTO3 = True
except ImportError:
    boto3 = None  # type: ignore
    _HAS_BOTO3 = False


SAFE_HASH_RE = re.compile(r"^[a-fA-F0-9]{16,128}$")
SAFE_ID_RE = re.compile(r"^[A-Za-z0-9._:@/-]{1,180}$")
ALLOWED_ANNOTATION_KINDS = {"fawaid", "bookmarks", "drawings", "settings"}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _parse_csv_set(raw: str) -> set[str]:
    return {item.strip() for item in str(raw or "").split(",") if item.strip()}


def _build_ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    try:
        import certifi

        ctx.load_verify_locations(cafile=certifi.where())
    except ImportError:
        pass
    return ctx


@dataclass(slots=True)
class AuthUser:
    user_id: str
    email: str = ""
    role: str = "authenticated"
    is_admin: bool = False


class SupabaseAuthVerifier:
    """Verify Supabase Auth JWTs (asymmetric JWKS ES256/RS256, legacy HS256, or /auth/v1/user fallback).

    - In local dev (`MUTALAAH_REQUIRE_AUTH=0`, default), unauthenticated requests map to `local-owner`.
    - In production (`MUTALAAH_REQUIRE_AUTH=1`), every protected API route requires a valid Supabase Bearer JWT.
    - Invite-only allowlist is enforced via `MUTALAAH_ALLOWED_USER_IDS` (UUIDs or emails).
    """

    def __init__(self) -> None:
        self.require_auth = os.environ.get("MUTALAAH_REQUIRE_AUTH", "0").strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }
        self.supabase_url = (
            os.environ.get("SUPABASE_URL") or os.environ.get("MUTALAAH_SUPABASE_URL") or ""
        ).strip().rstrip("/")
        self.supabase_publishable_key = (
            os.environ.get("SUPABASE_PUBLISHABLE_KEY")
            or os.environ.get("SUPABASE_ANON_KEY")
            or os.environ.get("MUTALAAH_SUPABASE_KEY")
            or ""
        ).strip()
        self.jwt_secret = (os.environ.get("SUPABASE_JWT_SECRET") or "").strip()
        self.allowed_users = _parse_csv_set(os.environ.get("MUTALAAH_ALLOWED_USER_IDS", ""))
        self.admin_users = _parse_csv_set(os.environ.get("MUTALAAH_ADMIN_USER_IDS", ""))
        self.jwks_url = (
            os.environ.get("SUPABASE_JWKS_URL")
            or (f"{self.supabase_url}/auth/v1/.well-known/jwks.json" if self.supabase_url else "")
        ).strip()

        self._jwk_client: Any = None
        if _HAS_PYJWT and PyJWKClient is not None and self.jwks_url:
            try:
                self._jwk_client = PyJWKClient(self.jwks_url, cache_keys=True, lifespan=3600)
            except Exception:
                self._jwk_client = None

        # Short-lived verified-token cache to keep /auth/v1/user fallback fast (token_sha -> (exp_ts, AuthUser))
        self._token_cache: dict[str, tuple[float, AuthUser]] = {}
        self._cache_lock = threading.Lock()
        self._ssl_ctx = _build_ssl_context()

    def _is_allowed(self, user_id: str, email: str) -> bool:
        if not self.allowed_users:
            return True
        return (user_id in self.allowed_users) or (bool(email) and email.lower() in {u.lower() for u in self.allowed_users})

    def _is_admin(self, user_id: str, email: str) -> bool:
        if not self.require_auth:
            return True
        if not self.admin_users:
            # If no explicit admin list is set, allowlisted single-owner deployments grant admin to allowed users
            return bool(self.allowed_users) and len(self.allowed_users) <= 2 and self._is_allowed(user_id, email)
        return (user_id in self.admin_users) or (bool(email) and email.lower() in {u.lower() for u in self.admin_users})

    def _verify_via_auth_server(self, token: str) -> AuthUser:
        if not self.supabase_url or not self.supabase_publishable_key:
            raise HTTPException(
                status_code=503,
                detail="Supabase Auth verification is not configured on the server (set SUPABASE_URL & SUPABASE_PUBLISHABLE_KEY).",
            )
        req = urllib.request.Request(
            f"{self.supabase_url}/auth/v1/user",
            headers={
                "Authorization": f"Bearer {token}",
                "apikey": self.supabase_publishable_key,
                "Accept": "application/json",
            },
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=8.0, context=self._ssl_ctx) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="replace") or "{}")
        except urllib.error.HTTPError as exc:
            raise HTTPException(status_code=401, detail="Invalid or expired Supabase session token.") from exc
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Supabase Auth verification unreachable: {exc}") from exc

        uid = str(data.get("id") or "").strip()
        email = str(data.get("email") or "").strip()
        if not uid:
            raise HTTPException(status_code=401, detail="Invalid Supabase session payload.")
        return AuthUser(
            user_id=uid,
            email=email,
            role=str(data.get("role") or "authenticated"),
            is_admin=self._is_admin(uid, email),
        )

    def verify_bearer_token(self, token: str) -> AuthUser:
        clean = str(token or "").strip()
        if not clean:
            raise HTTPException(status_code=401, detail="Authentication required.")

        token_key = hashlib.sha256(clean.encode("utf-8")).hexdigest()
        now = time.time()
        with self._cache_lock:
            cached = self._token_cache.get(token_key)
            if cached and cached[0] > now:
                return cached[1]

        user: AuthUser | None = None
        exp_ts = now + 180.0

        # Path 1: Local cryptographic verification via PyJWT (JWKS ES256/RS256 preferred, HS256 legacy supported)
        if _HAS_PYJWT and jwt is not None:
            try:
                header = jwt.get_unverified_header(clean)
                alg = str(header.get("alg") or "").upper()
                if alg in {"ES256", "ES384", "RS256", "RS384"} and self._jwk_client is not None:
                    signing_key = self._jwk_client.get_signing_key_from_jwt(clean)
                    claims = jwt.decode(
                        clean,
                        signing_key.key,
                        algorithms=[alg],
                        options={"verify_aud": False},
                    )
                elif alg == "HS256" and self.jwt_secret:
                    claims = jwt.decode(
                        clean,
                        self.jwt_secret,
                        algorithms=["HS256"],
                        options={"verify_aud": False},
                    )
                else:
                    claims = None

                if isinstance(claims, dict) and claims.get("sub"):
                    uid = str(claims["sub"]).strip()
                    email = str(claims.get("email") or "").strip()
                    exp_ts = min(float(claims.get("exp") or (now + 300.0)), now + 300.0)
                    user = AuthUser(
                        user_id=uid,
                        email=email,
                        role=str(claims.get("role") or "authenticated"),
                        is_admin=self._is_admin(uid, email),
                    )
            except jwt.ExpiredSignatureError as exc:
                raise HTTPException(status_code=401, detail="Session expired. Please sign in again.") from exc
            except jwt.InvalidTokenError:
                # Fall through to Supabase /auth/v1/user if local JWKS/secret didn't match (e.g., key rotation)
                user = None
            except Exception:
                user = None

        # Path 2: Direct verification against Supabase Auth server (works for any signing key algorithm)
        if user is None:
            user = self._verify_via_auth_server(clean)

        if not self._is_allowed(user.user_id, user.email):
            raise HTTPException(
                status_code=403,
                detail="This account is not on the Mutalaah invite allowlist.",
            )

        with self._cache_lock:
            if len(self._token_cache) >= 512:
                self._token_cache.clear()
            self._token_cache[token_key] = (exp_ts, user)
        return user

    def resolve_request_user(self, request: Request) -> AuthUser:
        auth_header = request.headers.get("authorization") or ""
        token = ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip()
        elif request.query_params.get("access_token"):
            token = str(request.query_params.get("access_token") or "").strip()

        if token:
            return self.verify_bearer_token(token)

        if not self.require_auth:
            return AuthUser(user_id="local-owner", email="local@mutalaah.local", role="owner", is_admin=True)

        raise HTTPException(status_code=401, detail="Missing Bearer access token.")


class PdfBlobStorage:
    """Deduplicated persistent PDF storage on local NVMe disk with optional Cloudflare R2 / S3 mirroring."""

    def __init__(self, pdf_dir: Path) -> None:
        self.pdf_dir = Path(pdf_dir)
        self.pdf_dir.mkdir(parents=True, exist_ok=True)
        self.r2_bucket = (os.environ.get("R2_BUCKET") or "").strip()
        self.r2_endpoint = (os.environ.get("R2_ENDPOINT_URL") or "").strip()
        self.r2_access_key = (os.environ.get("R2_ACCESS_KEY_ID") or "").strip()
        self.r2_secret_key = (os.environ.get("R2_SECRET_ACCESS_KEY") or "").strip()
        self._s3: Any = None
        if _HAS_BOTO3 and boto3 is not None and self.r2_bucket and self.r2_endpoint and self.r2_access_key and self.r2_secret_key:
            try:
                self._s3 = boto3.client(
                    "s3",
                    endpoint_url=self.r2_endpoint,
                    aws_access_key_id=self.r2_access_key,
                    aws_secret_access_key=self.r2_secret_key,
                    region_name="auto",
                )
            except Exception:
                self._s3 = None

    @property
    def r2_enabled(self) -> bool:
        return self._s3 is not None

    def local_path(self, pdf_hash: str) -> Path:
        if not SAFE_HASH_RE.match(pdf_hash):
            raise ValueError("Invalid pdf_hash format.")
        return self.pdf_dir / f"{pdf_hash}.pdf"

    def save_pdf(self, pdf_hash: str, src_path: Path) -> tuple[Path, str]:
        dest = self.local_path(pdf_hash)
        if not dest.exists():
            tmp = dest.with_suffix(".pdf.tmp")
            tmp.write_bytes(src_path.read_bytes())
            tmp.replace(dest)
        storage_key = f"pdfs/{pdf_hash}.pdf"
        if self._s3 is not None:
            try:
                self._s3.head_object(Bucket=self.r2_bucket, Key=storage_key)
            except Exception:
                try:
                    self._s3.upload_file(str(dest), self.r2_bucket, storage_key, ExtraArgs={"ContentType": "application/pdf"})
                except Exception:
                    pass
        return dest, storage_key

    def ensure_local(self, pdf_hash: str) -> Path | None:
        dest = self.local_path(pdf_hash)
        if dest.is_file():
            return dest
        if self._s3 is not None:
            storage_key = f"pdfs/{pdf_hash}.pdf"
            tmp = dest.with_suffix(".pdf.tmp")
            try:
                self._s3.download_file(self.r2_bucket, storage_key, str(tmp))
                tmp.replace(dest)
                return dest
            except Exception:
                tmp.unlink(missing_ok=True)
        return None


class LibraryStore:
    """Server-side SQLite WAL persistence for user books, shared glossary:v5 bundles, vocabulary, and annotations."""

    def __init__(self, db_path: Path, pdf_storage: PdfBlobStorage) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.pdf_storage = pdf_storage
        self._lock = threading.RLock()
        self._init_db()

    @contextmanager
    def _connect(self):
        conn = sqlite3.connect(self.db_path, timeout=30.0)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.execute("PRAGMA foreign_keys=ON")
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS stored_pdfs (
                    pdf_hash TEXT PRIMARY KEY,
                    filename TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    page_count INTEGER NOT NULL DEFAULT 0,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    storage_key TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS user_books (
                    user_id TEXT NOT NULL,
                    book_id TEXT NOT NULL,
                    pdf_hash TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    pdf_name TEXT NOT NULL DEFAULT '',
                    page_count INTEGER NOT NULL DEFAULT 0,
                    last_page INTEGER NOT NULL DEFAULT 1,
                    dialect TEXT NOT NULL DEFAULT 'auto',
                    cover_data_url TEXT NOT NULL DEFAULT '',
                    cover_style TEXT NOT NULL DEFAULT '',
                    meta_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, book_id)
                );
                CREATE INDEX IF NOT EXISTS idx_user_books_user_updated
                    ON user_books(user_id, updated_at DESC);

                -- Shared by pdf_hash so multiple users reading the same Arabic book reuse glossary:v5 & tashkil bundles!
                CREATE TABLE IF NOT EXISTS shared_page_bundles (
                    pdf_hash TEXT NOT NULL,
                    page INTEGER NOT NULL,
                    kind TEXT NOT NULL,
                    target_language TEXT NOT NULL DEFAULT 'English',
                    schema_version TEXT NOT NULL DEFAULT 'v5',
                    model TEXT NOT NULL DEFAULT '',
                    dialect TEXT NOT NULL DEFAULT 'auto',
                    complete INTEGER NOT NULL DEFAULT 0,
                    missing_count INTEGER NOT NULL DEFAULT 0,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (pdf_hash, page, kind, target_language)
                );
                CREATE INDEX IF NOT EXISTS idx_shared_bundles_hash
                    ON shared_page_bundles(pdf_hash, kind);

                CREATE TABLE IF NOT EXISTS user_vocabulary (
                    user_id TEXT NOT NULL,
                    entry_id TEXT NOT NULL,
                    word TEXT NOT NULL DEFAULT '',
                    normalized_word TEXT NOT NULL DEFAULT '',
                    pdf_hash TEXT NOT NULL DEFAULT '',
                    document_name TEXT NOT NULL DEFAULT '',
                    page_number INTEGER NOT NULL DEFAULT 0,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, entry_id)
                );
                CREATE INDEX IF NOT EXISTS idx_user_vocab_user
                    ON user_vocabulary(user_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS user_annotations (
                    user_id TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, kind)
                );
                """
            )

    def register_pdf(
        self,
        *,
        pdf_hash: str,
        filename: str,
        title: str,
        page_count: int,
        size_bytes: int,
        storage_key: str,
    ) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO stored_pdfs (pdf_hash, filename, title, page_count, size_bytes, storage_key, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(pdf_hash) DO UPDATE SET
                    filename = CASE WHEN excluded.filename != '' THEN excluded.filename ELSE stored_pdfs.filename END,
                    title = CASE WHEN excluded.title != '' THEN excluded.title ELSE stored_pdfs.title END,
                    page_count = CASE WHEN excluded.page_count > 0 THEN excluded.page_count ELSE stored_pdfs.page_count END,
                    size_bytes = CASE WHEN excluded.size_bytes > 0 THEN excluded.size_bytes ELSE stored_pdfs.size_bytes END,
                    storage_key = CASE WHEN excluded.storage_key != '' THEN excluded.storage_key ELSE stored_pdfs.storage_key END
                """,
                (pdf_hash, filename, title, max(0, int(page_count)), max(0, int(size_bytes)), storage_key, now),
            )

    def upsert_user_book(
        self,
        *,
        user_id: str,
        book_id: str,
        pdf_hash: str,
        title: str,
        pdf_name: str,
        page_count: int = 0,
        last_page: int = 1,
        dialect: str = "auto",
        cover_data_url: str = "",
        cover_style: str = "",
        meta: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        now = _utc_now()
        meta_json = json.dumps(meta or {}, ensure_ascii=False, separators=(",", ":"))
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO user_books (
                    user_id, book_id, pdf_hash, title, pdf_name, page_count,
                    last_page, dialect, cover_data_url, cover_style, meta_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, book_id) DO UPDATE SET
                    pdf_hash = CASE WHEN excluded.pdf_hash != '' THEN excluded.pdf_hash ELSE user_books.pdf_hash END,
                    title = CASE WHEN excluded.title != '' THEN excluded.title ELSE user_books.title END,
                    pdf_name = CASE WHEN excluded.pdf_name != '' THEN excluded.pdf_name ELSE user_books.pdf_name END,
                    page_count = CASE WHEN excluded.page_count > 0 THEN excluded.page_count ELSE user_books.page_count END,
                    last_page = CASE WHEN excluded.last_page > 0 THEN excluded.last_page ELSE user_books.last_page END,
                    dialect = CASE WHEN excluded.dialect != '' THEN excluded.dialect ELSE user_books.dialect END,
                    cover_data_url = CASE WHEN excluded.cover_data_url != '' THEN excluded.cover_data_url ELSE user_books.cover_data_url END,
                    cover_style = CASE WHEN excluded.cover_style != '' THEN excluded.cover_style ELSE user_books.cover_style END,
                    meta_json = CASE WHEN excluded.meta_json != '{}' THEN excluded.meta_json ELSE user_books.meta_json END,
                    updated_at = excluded.updated_at
                """,
                (
                    user_id,
                    book_id,
                    pdf_hash,
                    title,
                    pdf_name,
                    max(0, int(page_count)),
                    max(1, int(last_page)),
                    dialect or "auto",
                    cover_data_url,
                    cover_style,
                    meta_json,
                    now,
                    now,
                ),
            )
            row = conn.execute(
                "SELECT * FROM user_books WHERE user_id = ? AND book_id = ?",
                (user_id, book_id),
            ).fetchone()
        return self._book_row_to_dict(row)

    def _book_row_to_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        p_hash = str(row["pdf_hash"] or "")
        return {
            "id": str(row["book_id"]),
            "pdfHash": p_hash,
            "title": str(row["title"] or ""),
            "pdfName": str(row["pdf_name"] or ""),
            "pageCount": int(row["page_count"] or 0),
            "lastPage": int(row["last_page"] or 1),
            "dialect": str(row["dialect"] or "auto"),
            "coverDataUrl": str(row["cover_data_url"] or ""),
            "coverStyle": str(row["cover_style"] or ""),
            "meta": json.loads(str(row["meta_json"] or "{}")),
            "hasServerPdf": bool(p_hash and (self.pdf_storage.local_path(p_hash).is_file() or self.pdf_storage.r2_enabled)),
            "pdfUrl": f"/api/v1/library/books/{p_hash}/pdf" if p_hash else "",
            "createdAt": str(row["created_at"] or ""),
            "updatedAt": str(row["updated_at"] or ""),
        }

    def list_user_books(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM user_books WHERE user_id = ? ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()
        return [self._book_row_to_dict(r) for r in rows]

    def delete_user_book(self, user_id: str, book_id: str) -> int:
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM user_books WHERE user_id = ? AND book_id = ?",
                (user_id, book_id),
            )
            return int(cur.rowcount or 0)

    def upsert_shared_bundle(
        self,
        *,
        pdf_hash: str,
        page: int,
        kind: str,
        target_language: str,
        payload: dict[str, Any],
        model: str = "",
        dialect: str = "auto",
        complete: bool = False,
        missing_count: int = 0,
    ) -> dict[str, Any]:
        now = _utc_now()
        clean_kind = str(kind or "glossary").strip().lower()
        clean_lang = str(target_language or "English").strip() or "English"

        with self._lock, self._connect() as conn:
            # Merge words dictionaries on glossary upserts so concurrent users never overwrite each other's words
            if clean_kind == "glossary" and isinstance(payload.get("words"), dict):
                existing = conn.execute(
                    """
                    SELECT payload_json, complete FROM shared_page_bundles
                    WHERE pdf_hash = ? AND page = ? AND kind = ? AND target_language = ?
                    """,
                    (pdf_hash, int(page), clean_kind, clean_lang),
                ).fetchone()
                if existing is not None:
                    try:
                        prev_payload = json.loads(str(existing["payload_json"]))
                        if isinstance(prev_payload, dict) and isinstance(prev_payload.get("words"), dict):
                            merged_words = {**prev_payload["words"], **payload["words"]}
                            payload = {**prev_payload, **payload, "words": merged_words}
                            complete = bool(complete or existing["complete"])
                    except Exception:
                        pass

            conn.execute(
                """
                INSERT INTO shared_page_bundles (
                    pdf_hash, page, kind, target_language, schema_version,
                    model, dialect, complete, missing_count, payload_json, updated_at
                ) VALUES (?, ?, ?, ?, 'v5', ?, ?, ?, ?, ?, ?)
                ON CONFLICT(pdf_hash, page, kind, target_language) DO UPDATE SET
                    model = CASE WHEN excluded.model != '' THEN excluded.model ELSE shared_page_bundles.model END,
                    dialect = CASE WHEN excluded.dialect != '' THEN excluded.dialect ELSE shared_page_bundles.dialect END,
                    complete = MAX(shared_page_bundles.complete, excluded.complete),
                    missing_count = excluded.missing_count,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (
                    pdf_hash,
                    int(page),
                    clean_kind,
                    clean_lang,
                    str(model or ""),
                    str(dialect or "auto"),
                    1 if complete else 0,
                    max(0, int(missing_count or 0)),
                    json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
                    now,
                ),
            )
        return {
            "ok": True,
            "pdfHash": pdf_hash,
            "page": int(page),
            "kind": clean_kind,
            "targetLanguage": clean_lang,
            "complete": bool(complete),
            "updatedAt": now,
        }

    def list_shared_bundles(
        self,
        pdf_hash: str,
        *,
        kind: str | None = None,
        target_language: str | None = None,
    ) -> list[dict[str, Any]]:
        clauses = ["pdf_hash = ?"]
        params: list[Any] = [pdf_hash]
        if kind:
            clauses.append("kind = ?")
            params.append(kind.strip().lower())
        if target_language:
            clauses.append("target_language = ?")
            params.append(target_language.strip())

        with self._lock, self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM shared_page_bundles WHERE {' AND '.join(clauses)} ORDER BY page ASC",
                tuple(params),
            ).fetchall()

        out: list[dict[str, Any]] = []
        for r in rows:
            payload = json.loads(str(r["payload_json"] or "{}"))
            out.append(
                {
                    "pdfHash": str(r["pdf_hash"]),
                    "page": int(r["page"]),
                    "kind": str(r["kind"]),
                    "targetLanguage": str(r["target_language"]),
                    "schemaVersion": str(r["schema_version"]),
                    "model": str(r["model"]),
                    "dialect": str(r["dialect"]),
                    "complete": bool(r["complete"]),
                    "missingCount": int(r["missing_count"] or 0),
                    "updatedAt": str(r["updated_at"]),
                    **payload,
                }
            )
        return out

    def sync_vocabulary(self, user_id: str, entries: list[dict[str, Any]], delete_ids: list[str] | None = None) -> int:
        now = _utc_now()
        saved = 0
        with self._lock, self._connect() as conn:
            for del_id in delete_ids or []:
                conn.execute(
                    "DELETE FROM user_vocabulary WHERE user_id = ? AND entry_id = ?",
                    (user_id, str(del_id)),
                )
            for item in entries:
                if not isinstance(item, dict):
                    continue
                entry_id = str(item.get("id") or "").strip()
                word = str(item.get("word") or "").strip()
                if not entry_id or not word:
                    continue
                updated_at = str(item.get("updatedAt") or item.get("savedAt") or now)
                conn.execute(
                    """
                    INSERT INTO user_vocabulary (
                        user_id, entry_id, word, normalized_word, pdf_hash,
                        document_name, page_number, payload_json, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(user_id, entry_id) DO UPDATE SET
                        word = excluded.word,
                        normalized_word = excluded.normalized_word,
                        pdf_hash = excluded.pdf_hash,
                        document_name = excluded.document_name,
                        page_number = excluded.page_number,
                        payload_json = excluded.payload_json,
                        updated_at = excluded.updated_at
                    WHERE excluded.updated_at >= user_vocabulary.updated_at
                    """,
                    (
                        user_id,
                        entry_id,
                        word,
                        str(item.get("normalizedWord") or word.lower()),
                        str(item.get("pdfHash") or ""),
                        str(item.get("documentName") or ""),
                        max(0, int(item.get("pageNumber") or 0)),
                        json.dumps(item, ensure_ascii=False, separators=(",", ":")),
                        updated_at,
                    ),
                )
                saved += 1
        return saved

    def list_vocabulary(self, user_id: str) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT payload_json FROM user_vocabulary WHERE user_id = ? ORDER BY updated_at DESC",
                (user_id,),
            ).fetchall()
        return [json.loads(str(r["payload_json"])) for r in rows]

    def put_annotation(self, user_id: str, kind: str, data: Any) -> str:
        clean_kind = str(kind or "").strip().lower()
        if clean_kind not in ALLOWED_ANNOTATION_KINDS:
            raise HTTPException(status_code=400, detail=f"Unsupported annotation kind: {clean_kind}")
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO user_annotations (user_id, kind, payload_json, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, kind) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (user_id, clean_kind, json.dumps(data, ensure_ascii=False, separators=(",", ":")), now),
            )
        return now

    def get_all_annotations(self, user_id: str) -> dict[str, Any]:
        out: dict[str, Any] = {"fawaid": [], "bookmarks": [], "drawings": {}, "settings": {}}
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT kind, payload_json FROM user_annotations WHERE user_id = ?",
                (user_id,),
            ).fetchall()
        for r in rows:
            try:
                out[str(r["kind"])] = json.loads(str(r["payload_json"]))
            except Exception:
                pass
        return out

    def get_bootstrap(self, user: AuthUser) -> dict[str, Any]:
        return {
            "ok": True,
            "user": {
                "id": user.user_id,
                "email": user.email,
                "isAdmin": user.is_admin,
            },
            "books": self.list_user_books(user.user_id),
            "vocabulary": self.list_vocabulary(user.user_id),
            "annotations": self.get_all_annotations(user.user_id),
            "r2Enabled": self.pdf_storage.r2_enabled,
        }


# ==============================================================================
# Pydantic Request Models
# ==============================================================================
class BookUpdateRequest(BaseModel):
    title: str | None = None
    last_page: int | None = Field(default=None, ge=1)
    dialect: str | None = None
    cover_data_url: str | None = None
    cover_style: str | None = None
    meta: dict[str, Any] | None = None


class BundlePutRequest(BaseModel):
    kind: str = "glossary"
    target_language: str = "English"
    model: str = ""
    dialect: str = "auto"
    complete: bool = False
    missing_count: int = 0
    words: dict[str, Any] | None = None
    vocalized_lines: list[str] | None = None
    digest: str | None = None


class VocabularySyncRequest(BaseModel):
    entries: list[dict[str, Any]] = Field(default_factory=list)
    delete_ids: list[str] = Field(default_factory=list)


class AnnotationPutRequest(BaseModel):
    data: Any


def create_library_router(
    *,
    auth: SupabaseAuthVerifier,
    store: LibraryStore,
    inspect_pdf_fn: Any,
    record_ocr_meta_fn: Any,
) -> APIRouter:
    router = APIRouter(prefix="/api/v1/library", tags=["library"])

    @router.get("/bootstrap")
    async def library_bootstrap(request: Request) -> JSONResponse:
        user = await asyncio.to_thread(auth.resolve_request_user, request)
        data = await asyncio.to_thread(store.get_bootstrap, user)
        return JSONResponse(data, headers={"Cache-Control": "no-store"})

    @router.post("/books")
    async def library_upload_or_link_book(
        request: Request,
        pdf: UploadFile | None = File(None),
        book_id: str = Form(""),
        pdf_hash: str = Form(""),
        title: str = Form(""),
        pdf_name: str = Form(""),
        dialect: str = Form("auto"),
        last_page: int = Form(1),
        cover_data_url: str = Form(""),
        cover_style: str = Form(""),
    ) -> JSONResponse:
        user = await asyncio.to_thread(auth.resolve_request_user, request)
        resolved_hash = str(pdf_hash or "").strip()
        resolved_name = Path(pdf_name or (pdf.filename if pdf else "") or "document.pdf").name
        page_count = 0
        doc_title = ""

        if pdf is not None:
            raw_bytes = await pdf.read()
            await pdf.close()
            if not raw_bytes:
                raise HTTPException(status_code=400, detail="Uploaded PDF was empty.")
            resolved_hash = hashlib.sha256(raw_bytes).hexdigest()
            tmp_path = store.pdf_storage.pdf_dir / f".upload-{resolved_hash}-{time.time_ns()}.tmp"
            try:
                tmp_path.write_bytes(raw_bytes)
                page_sizes, doc_title = await asyncio.to_thread(inspect_pdf_fn, tmp_path)
                page_count = len(page_sizes)
                dest_path, storage_key = await asyncio.to_thread(store.pdf_storage.save_pdf, resolved_hash, tmp_path)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Invalid PDF: {exc}") from exc
            finally:
                tmp_path.unlink(missing_ok=True)

            await asyncio.to_thread(
                store.register_pdf,
                pdf_hash=resolved_hash,
                filename=resolved_name,
                title=title or doc_title,
                page_count=page_count,
                size_bytes=dest_path.stat().st_size,
                storage_key=storage_key,
            )
            try:
                await asyncio.to_thread(record_ocr_meta_fn, resolved_hash, resolved_name, title or doc_title, page_count)
            except Exception:
                pass
        elif resolved_hash:
            if not SAFE_HASH_RE.match(resolved_hash):
                raise HTTPException(status_code=400, detail="Invalid pdf_hash.")
            existing_path = await asyncio.to_thread(store.pdf_storage.ensure_local, resolved_hash)
            if existing_path is not None:
                try:
                    page_sizes, doc_title = await asyncio.to_thread(inspect_pdf_fn, existing_path)
                    page_count = len(page_sizes)
                except Exception:
                    pass

        final_book_id = str(book_id or "").strip() or (f"{resolved_name}::{resolved_hash[:12]}" if resolved_hash else resolved_name)
        if not SAFE_ID_RE.match(final_book_id):
            final_book_id = hashlib.sha1(final_book_id.encode("utf-8")).hexdigest()[:24]

        final_title = str(title or "").strip() or doc_title or resolved_name.removesuffix(".pdf")
        book = await asyncio.to_thread(
            store.upsert_user_book,
            user_id=user.user_id,
            book_id=final_book_id,
            pdf_hash=resolved_hash,
            title=final_title,
            pdf_name=resolved_name,
            page_count=page_count,
            last_page=max(1, int(last_page)),
            dialect=dialect,
            cover_data_url=cover_data_url,
            cover_style=cover_style,
        )
        return JSONResponse({"ok": True, "book": book}, headers={"Cache-Control": "no-store"})

    @router.patch("/books/{book_id:path}")
    async def library_update_book(book_id: str, body: BookUpdateRequest, request: Request) -> JSONResponse:
        user = await asyncio.to_thread(auth.resolve_request_user, request)
        book = await asyncio.to_thread(
            store.upsert_user_book,
            user_id=user.user_id,
            book_id=book_id,
            pdf_hash="",
            title=body.title or "",
            pdf_name="",
            page_count=0,
            last_page=body.last_page or 0,
            dialect=body.dialect or "",
            cover_data_url=body.cover_data_url or "",
            cover_style=body.cover_style or "",
            meta=body.meta,
        )
        return JSONResponse({"ok": True, "book": book}, headers={"Cache-Control": "no-store"})

    @router.delete("/books/{book_id:path}")
    async def library_delete_book(book_id: str, request: Request) -> JSONResponse:
        user = await asyncio.to_thread(auth.resolve_request_user, request)
        deleted = await asyncio.to_thread(store.delete_user_book, user.user_id, book_id)
        return JSONResponse({"ok": True, "deleted": deleted}, headers={"Cache-Control": "no-store"})

    @router.get("/books/{pdf_hash}/pdf")
    async def library_download_pdf(pdf_hash: str, request: Request) -> Response:
        await asyncio.to_thread(auth.resolve_request_user, request)
        if not SAFE_HASH_RE.match(pdf_hash):
            raise HTTPException(status_code=400, detail="Invalid pdf_hash.")
        pdf_path = await asyncio.to_thread(store.pdf_storage.ensure_local, pdf_hash)
        if pdf_path is None or not pdf_path.is_file():
            raise HTTPException(status_code=404, detail="Stored PDF not found on server.")
        return FileResponse(
            pdf_path,
            media_type="application/pdf",
            headers={"Cache-Control": "private, max-age=86400"},
        )

    @router.get("/bundles/{pdf_hash}")
    async def library_get_bundles(
        pdf_hash: str,
        request: Request,
        kind: str | None = None,
        target_language: str | None = None,
    ) -> JSONResponse:
        await asyncio.to_thread(auth.resolve_request_user, request)
        if not SAFE_HASH_RE.match(pdf_hash):
            raise HTTPException(status_code=400, detail="Invalid pdf_hash.")
        bundles = await asyncio.to_thread(
            store.list_shared_bundles,
            pdf_hash,
            kind=kind,
            target_language=target_language,
        )
        return JSONResponse({"ok": True, "bundles": bundles}, headers={"Cache-Control": "no-store"})

    @router.put("/bundles/{pdf_hash}/{page}")
    async def library_put_bundle(
        pdf_hash: str,
        page: int,
        body: BundlePutRequest,
        request: Request,
    ) -> JSONResponse:
        await asyncio.to_thread(auth.resolve_request_user, request)
        if not SAFE_HASH_RE.match(pdf_hash):
            raise HTTPException(status_code=400, detail="Invalid pdf_hash.")
        if page < 1:
            raise HTTPException(status_code=400, detail="Page must be >= 1.")
        payload: dict[str, Any] = {}
        if body.words is not None:
            payload["words"] = body.words
        if body.vocalized_lines is not None:
            payload["vocalizedLines"] = body.vocalized_lines
        if body.digest is not None:
            payload["digest"] = body.digest

        res = await asyncio.to_thread(
            store.upsert_shared_bundle,
            pdf_hash=pdf_hash,
            page=page,
            kind=body.kind,
            target_language=body.target_language,
            payload=payload,
            model=body.model,
            dialect=body.dialect,
            complete=body.complete,
            missing_count=body.missing_count,
        )
        return JSONResponse(res, headers={"Cache-Control": "no-store"})

    @router.post("/vocabulary/sync")
    async def library_sync_vocabulary(body: VocabularySyncRequest, request: Request) -> JSONResponse:
        user = await asyncio.to_thread(auth.resolve_request_user, request)
        saved = await asyncio.to_thread(store.sync_vocabulary, user.user_id, body.entries, body.delete_ids)
        return JSONResponse({"ok": True, "saved": saved}, headers={"Cache-Control": "no-store"})

    @router.put("/annotations/{kind}")
    async def library_put_annotation(kind: str, body: AnnotationPutRequest, request: Request) -> JSONResponse:
        user = await asyncio.to_thread(auth.resolve_request_user, request)
        updated_at = await asyncio.to_thread(store.put_annotation, user.user_id, kind, body.data)
        return JSONResponse({"ok": True, "kind": kind, "updatedAt": updated_at}, headers={"Cache-Control": "no-store"})

    return router
