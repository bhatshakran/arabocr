#!/usr/bin/env python3
"""Local Mutalaah publisher. Export/publish never call an OCR provider."""
from __future__ import annotations
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import sqlite3
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MAX_PACK = 256 * 1024 * 1024
MAX_PAGES = 2000
MAX_MAP = 4 * 1024 * 1024
MAX_VOCAB = 8 * 1024 * 1024
ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,79}\Z")


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def file_sha(path):
    with Path(path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def pdf_info(path):
    import fitz
    with fitz.open(path) as doc:
        if doc.needs_pass or not 0 < doc.page_count <= MAX_PAGES:
            raise ValueError(f"PDF must be unlocked and have 1–{MAX_PAGES} pages")
        return doc.page_count


def polygon_valid(poly):
    if not isinstance(poly, list) or not 3 <= len(poly) <= 12:
        return False
    try:
        points = [(p["x"], p["y"]) for p in poly]
        if not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and 0 <= v <= 1 for xy in points for v in xy):
            return False
        area = abs(sum(x * points[(i+1) % len(points)][1] - y * points[(i+1) % len(points)][0] for i, (x,y) in enumerate(points))) / 2
        return area > 1e-12
    except (TypeError, KeyError):
        return False


def clean_page(payload, page):
    if not isinstance(payload, dict) or payload.get("page") != page or payload.get("ok") is False or not isinstance(payload.get("words"), list):
        raise ValueError(f"Invalid cached map for page {page}")
    out, ids = [], set()
    for i, word in enumerate(payload["words"]):
        text = word.get("text")
        poly = word.get("polygon")
        if not isinstance(text, str) or not text.strip() or len(text) > 512 or not polygon_valid(poly):
            raise ValueError(f"Invalid word geometry or text on page {page}, word {i+1}")
        wid = str(word.get("id") or sha(dump([page, i, text, poly]))[:20])
        if len(wid) > 128 or not wid or wid in ids:
            raise ValueError(f"Duplicate or invalid word ID on page {page}")
        ids.add(wid)
        conf = word.get("confidence")
        if not isinstance(conf, (int, float)) or isinstance(conf, bool) or not math.isfinite(conf) or not 0 <= conf <= 1:
            conf = None
        # Deliberately omit provider names, credentials, request diagnostics and raw responses.
        out.append({"id": wid, "text": text.strip(), "polygon": poly, "confidence": conf})
    result = {"page": page, "words": out, "wordCount": len(out), "text": " ".join(w["text"] for w in out)}
    if len(dump(result)) > MAX_MAP:
        raise ValueError(f"Page {page} map is too large")
    return result


def read_cache(db, digest, count, provider=None, language_key=None, scale=None):
    """Read only. Prefer newest valid row per page; ignore unrelated hashes and versions."""
    if not Path(db).is_file():
        return {}, {}
    sql = "SELECT page_number,provider,provider_version,language_key,render_scale,created_at,payload_json FROM page_ocr_cache WHERE pdf_hash=? AND page_number BETWEEN 1 AND ?"
    args = [digest, count]
    for name, value in [("provider", provider), ("language_key", language_key), ("render_scale", scale)]:
        if value is not None:
            sql += f" AND {name}=?"
            args.append(value)
    sql += " ORDER BY page_number, created_at DESC, provider, provider_version, language_key, render_scale DESC"
    maps, origins = {}, {}
    with sqlite3.connect(Path(db).resolve().as_uri() + "?mode=ro", uri=True) as conn:
        for page, prov, ver, lang, scale, created, raw in conn.execute(sql, args):
            if page in maps:
                continue
            try:
                maps[page] = clean_page(json.loads(raw), page)
                origins[page] = {"provider": prov, "version": ver, "language": lang, "scale": scale, "createdAt": created}
            except (ValueError, TypeError, AttributeError):
                continue
    return maps, origins


def apply_corrections(maps, corrections):
    if not isinstance(corrections, list):
        raise ValueError("Corrections must be a JSON array")
    for edit in corrections:
        page = edit["page"]
        if page not in maps:
            raise ValueError(f"Correction references missing page {page}")
        words = maps[page]["words"]
        target = next((w for w in words if w["id"] == edit["wordId"]), None)
        if target is None:
            raise ValueError(f"Correction references unknown word {edit['wordId']} on page {page}")
        if "text" in edit:
            target["text"] = edit["text"]
        if "polygon" in edit:
            target["polygon"] = edit["polygon"]
        remove = edit.get("removeWordIds", [])
        if not isinstance(remove, list) or target["id"] in remove or any(not any(w["id"] == wid for w in words) for wid in remove):
            raise ValueError("Invalid merge/remove IDs")
        if remove and "polygon" not in edit:
            raise ValueError("A merged word requires its full corrected polygon")
        if remove:
            words[:] = [w for w in words if w["id"] not in remove]
        maps[page] = clean_page(maps[page], page)
    return maps


def atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        f.write(data)
    try:
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def export_pack(pdf, output, maps, *, book_id, title, author="", language="ar", version="1.0.0", vocabulary=None, subtitles=None, demo=False, allow_partial=False):
    pdf = Path(pdf)
    count = pdf_info(pdf)
    if not ID_RE.fullmatch(book_id) or not title.strip() or len(title) > 200 or len(author) > 200 or not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Use a lowercase slug ID, title, and numeric version (e.g. 1.0.0)")
    missing = sorted(set(range(1, count+1)) - set(maps))
    if missing and not allow_partial:
        raise ValueError(f"Missing valid OCR for {len(missing)} pages: {missing}. Run scan-missing or fix the cache; export does not scan.")
    if not maps:
        raise ValueError("No valid OCR pages found in cache; nothing to export.")
    files = {"book.pdf": pdf.read_bytes()}
    for p in sorted(maps):
        files[f"ocr/page-{p:06d}.json"] = dump(clean_page(maps[p], p))
    if vocabulary is not None:
        if not isinstance(vocabulary, list) or any(not isinstance(v, dict) or not isinstance(v.get("word"), str) or not v["word"].strip() or not isinstance(v.get("meaning"), str) or not v["meaning"].strip() for v in vocabulary):
            raise ValueError("Vocabulary must be an array of entries with word and meaning")
        files["vocabulary.json"] = dump(vocabulary)
        if len(files["vocabulary.json"]) > MAX_VOCAB:
            raise ValueError("Vocabulary too large")
    if subtitles:
        files["lesson.srt"] = Path(subtitles).read_bytes()
        if len(files["lesson.srt"]) > 5*1024*1024:
            raise ValueError("Subtitles exceed 5 MiB")
    # Thumbnail generated from the redistributable PDF, not from an external image service.
    import fitz
    with fitz.open(pdf) as doc:
        page = doc[0]
        files["cover.jpg"] = page.get_pixmap(matrix=fitz.Matrix(300/page.rect.width, 300/page.rect.width), alpha=False).tobytes("jpeg", jpg_quality=85)
    if len(files["cover.jpg"]) > 1024*1024:
        raise ValueError("Cover too large")
    is_partial = bool(missing)
    manifest = {"formatVersion": 1, "bookId": book_id, "title": title, "author": author, "language": language, "version": version, "pdfName": pdf.name, "pdfSha256": sha(files["book.pdf"]), "pageCount": count, "partial": is_partial, "ocr": {"completed": not is_partial, "processedPages": len(maps), "coordinateSystem": "normalized-top-left"}, "demo": bool(demo), "files": {name: sha(data) for name, data in files.items()}}
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    if sum(map(len, files.values())) > MAX_PACK - 1024*1024:
        raise ValueError("Pack exceeds the web prototype's 256 MiB limit")
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as f:
        temp = Path(f.name)
    try:
        with zipfile.ZipFile(temp, "w", compression=zipfile.ZIP_STORED, allowZip64=False) as z:
            z.writestr("manifest.json", dump(manifest))
            for name, data in files.items():
                z.writestr(name, data)
        if temp.stat().st_size > MAX_PACK:
            raise ValueError("Pack exceeds 256 MiB")
        os.replace(temp, output)
    finally:
        temp.unlink(missing_ok=True)
    return manifest


def publish(pack, library):
    pack, library = Path(pack), Path(library)
    if pack.stat().st_size > MAX_PACK:
        raise ValueError("Pack too large")
    with zipfile.ZipFile(pack) as z:
        names = z.namelist()
        if len(names) != len(set(names)) or any(i.compress_type != zipfile.ZIP_STORED or i.flag_bits & 9 for i in z.infolist()):
            raise ValueError("Use the uncompressed pack created by this publisher")
        m = json.loads(z.read("manifest.json"))
        if m["formatVersion"] != 1 or not ID_RE.fullmatch(m["bookId"]) or not re.fullmatch(r"\d+\.\d+\.\d+", m["version"]):
            raise ValueError("Unsupported manifest")
        n = m["pageCount"]
        is_partial = m.get("partial") is True
        processed = m.get("ocr", {}).get("processedPages")
        completed = m.get("ocr", {}).get("completed")
        if not isinstance(n, int) or not 0 < n <= MAX_PAGES or not isinstance(processed, int):
            raise ValueError("Incomplete manifest")
        if is_partial:
            if not 0 < processed <= n:
                raise ValueError("Invalid partial manifest processedPages")
        elif not completed or processed != n:
            raise ValueError("Incomplete manifest")
        allowed = {"book.pdf", "cover.jpg", "vocabulary.json", "lesson.srt"} | {f"ocr/page-{p:06d}.json" for p in range(1, n+1)}
        ocr_files = [name for name in m["files"] if name.startswith("ocr/")]
        required = {"book.pdf", "cover.jpg"} if is_partial else ({"book.pdf", "cover.jpg"} | {f"ocr/page-{p:06d}.json" for p in range(1, n+1)})
        if set(m["files"]) != set(names)-{"manifest.json"} or not required <= set(m["files"]) <= allowed or len(ocr_files) != processed:
            raise ValueError("Unexpected or missing pack files")
        for name, digest in m["files"].items():
            if sha(z.read(name)) != digest:
                raise ValueError(f"Checksum mismatch: {name}")
        if m["files"]["book.pdf"] != m["pdfSha256"]:
            raise ValueError("PDF hash mismatch")
        for name in sorted(ocr_files):
            p = int(name[len("ocr/page-"):-len(".json")])
            clean_page(json.loads(z.read(name)), p)
        cover = z.read("cover.jpg")
    digest = file_sha(pack)
    basename = f"{m['bookId']}-{m['version']}-{digest[:12]}"
    dest = library / "packs" / f"{basename}.mutalaah"
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists() or file_sha(dest) != digest:
        shutil.copyfile(pack, dest)
    atomic_write(library / "covers" / f"{basename}.jpg", cover)
    catalog_path = library / "catalogue.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8")) if catalog_path.exists() else {"formatVersion": 1, "books": []}
    if catalog.get("formatVersion") != 1:
        raise ValueError("Unsupported catalogue format")
    entry = {k: m[k] for k in ("bookId", "title", "author", "language", "version", "pageCount", "pdfSha256", "demo")}
    entry.update({"pack": f"packs/{basename}.mutalaah", "cover": f"covers/{basename}.jpg", "packSha256": digest, "bytes": pack.stat().st_size})
    existing = next((v for v in catalog["books"] if v["bookId"] == m["bookId"]), None)
    if existing and existing["pdfSha256"] != entry["pdfSha256"]:
        raise ValueError("Use a new book ID for a different PDF edition; existing notes must not move to different pages")
    if existing:
        old_v = tuple(map(int, existing["version"].split(".")))
        new_v = tuple(map(int, entry["version"].split(".")))
        if new_v < old_v or (new_v == old_v and existing["packSha256"] != digest):
            raise ValueError("Increase the version when changing a published pack")
    catalog["books"] = [v for v in catalog["books"] if v["bookId"] != m["bookId"]] + [entry]
    atomic_write(catalog_path, json.dumps(catalog, ensure_ascii=False, indent=2).encode("utf-8"))
    return dest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    def cache_args(command):
        p = commands.add_parser(command)
        p.add_argument("pdf", type=Path)
        p.add_argument("--db", type=Path, default=Path(os.environ.get("MUTALAAH_DATA_DIR", ROOT / "backend/captionreader_data")) / "ocr_cache.sqlite3")
        p.add_argument("--provider", choices=["google_vision", "google_document_ai"])
        p.add_argument("--language-key")
        p.add_argument("--scale", type=float)
        return p
    cache_args("inspect")
    review = cache_args("review")
    review.add_argument("--out", type=Path, required=True)
    scan = cache_args("scan-missing")
    scan.add_argument("--max-pages", type=int, required=True, help="Maximum new OCR calls this run (paid provider may charge)")
    scan.add_argument("--env", type=Path)
    export = cache_args("export")
    export.add_argument("--out", type=Path, required=True)
    export.add_argument("--book-id", required=True)
    export.add_argument("--title", required=True)
    export.add_argument("--author", default="")
    export.add_argument("--language", default="ar")
    export.add_argument("--version", default="1.0.0")
    export.add_argument("--corrections", type=Path)
    export.add_argument("--vocabulary", type=Path)
    export.add_argument("--subtitles", type=Path)
    export.add_argument("--allow-partial", action="store_true")
    pub = commands.add_parser("publish")
    pub.add_argument("pack", type=Path)
    pub.add_argument("--library", type=Path, default=ROOT / "web/public/library")
    pub.add_argument("--rights-confirmed", action="store_true", required=True)
    a = parser.parse_args()
    if a.command == "publish":
        print("Published:", publish(a.pack, a.library)); return
    count, digest = pdf_info(a.pdf), file_sha(a.pdf)
    maps, origins = read_cache(a.db, digest, count, a.provider, a.language_key, a.scale)
    missing = sorted(set(range(1, count+1)) - set(maps))
    print(f"PDF SHA-256: {digest}\nCache: {a.db}\nPrepared: {len(maps)}/{count}; missing: {missing}")
    if a.command == "inspect":
        for page, origin in origins.items(): print(f"Page {page}: {len(maps[page]['words'])} words; {origin}")
    elif a.command == "review":
        atomic_write(a.out, dump({"pdfSha256": digest, "pages": [maps[p] for p in sorted(maps)], "origins": origins, "missing": missing}))
        print("Review file:", a.out)
    elif a.command == "export":
        if a.corrections: apply_corrections(maps, json.loads(a.corrections.read_text(encoding="utf-8")))
        vocab = json.loads(a.vocabulary.read_text(encoding="utf-8")) if a.vocabulary else None
        export_pack(a.pdf, a.out, maps, book_id=a.book_id, title=a.title, author=a.author, language=a.language, version=a.version, vocabulary=vocab, subtitles=a.subtitles, allow_partial=a.allow_partial)
        print("Exported without OCR:", a.out)
    elif a.command == "scan-missing":
        if a.max_pages < 1: raise ValueError("--max-pages must be positive")
        # Don't rescan a page just because the selected provider/model differs from its cache.
        all_maps, _ = read_cache(a.db, digest, count)
        missing = sorted(set(range(1, count+1)) - set(all_maps))
        if not missing: print("All pages already prepared. Zero provider calls."); return
        from dotenv import load_dotenv
        for path in (a.env, ROOT / "backend/.env", ROOT / "backend/captionreader.env", ROOT / ".env"):
            if path and path.is_file(): load_dotenv(path, override=False)
        sys.path.insert(0, str(ROOT / "backend"))
        from page_ocr import PageOcrService
        import fitz
        service = PageOcrService(a.db)
        scale = a.scale if a.scale is not None else service.default_render_scale
        if not 1.5 <= scale <= 4: raise ValueError("--scale must be between 1.5 and 4")
        hints = (a.language_key or "ar,en").split(",")
        with fitz.open(a.pdf) as doc:
            for p in missing[:a.max_pages]:
                # Recheck in case another process populated the cache while preparing the book.
                if p in read_cache(a.db, digest, count)[0]: continue
                pix = doc[p-1].get_pixmap(matrix=fitz.Matrix(scale,scale), alpha=False, annots=True)
                result = service.map_page(pdf_hash=digest, page_number=p, image_bytes=pix.tobytes("png"), image_width=pix.width, image_height=pix.height, provider=a.provider or "auto", language_hints=hints, render_scale=scale, force=False)
                clean_page(result, p)
                print(f"Page {p}: {len(result['words'])} words; cached={result.get('cached')}", flush=True)
        print("Run inspect again for remaining coverage.")

if __name__ == "__main__":
    try: main()
    except (ValueError, OSError, sqlite3.Error, KeyError, TypeError) as error:
        sys.exit(f"Publisher: {error}")
