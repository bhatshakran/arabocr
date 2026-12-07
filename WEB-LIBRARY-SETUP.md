# Mutalaah — prepared web library and data migration

This is a web feature update based on the v0.2.0 source release. Native packaging has not been rebuilt or modified. The shared source still includes native folders because the npm configuration references them. Keep your old app and data until the migration is verified. Do not delete browser site data.

## 1. Migrate your old OCR database without scanning

The usual database locations are:

- Older standalone app: `<old app>/captionreader_data/ocr_cache.sqlite3`
- Cross-platform web backend: `<old app>/backend/captionreader_data/ocr_cache.sqlite3`
- Custom data location: the directory in the `MUTALAAH_DATA_DIR` environment variable (or the prior variant's equivalent).

On Windows, from the old project root, find it with:

```powershell
Get-ChildItem -Path . -Filter ocr_cache.sqlite3 -Recurse -Force | Select-Object FullName,Length,LastWriteTime
```

Close both applications/servers before migration. Keep the original database, including any `-wal` and `-shm` files; the migration uses SQLite's backup API rather than blindly copying the main file. Run the following from the NEW project root (adjust old path):

```powershell
python tools/migrate_ocr_cache.py --source "C:\old-mutalaah\captionreader_data\ocr_cache.sqlite3"
```

The default action is a preview. It reports source/target cached rows, unique PDF pages, book fingerprints, historical monthly usage, conflicting records and the proposed totals. It creates no destination database during preview. Check that the source page count matches what you expect. Then:

```powershell
python tools/migrate_ocr_cache.py --source "C:\old-mutalaah\captionreader_data\ocr_cache.sqlite3" --apply
```

By default, data goes to `backend/captionreader_data/ocr_cache.sqlite3`. If you set a custom data directory, pass `--target "C:\path\ocr_cache.sqlite3"` explicitly. The utility keeps destination records on an exact key conflict, inserts missing keys, and creates original-source and pre-migration destination snapshots and a report under `migration-backups/`. It does not call the internet or OCR services. Running it again will not duplicate records.

The monthly counters are migrated using the maximum value for each month/provider, not by summing overlapping counters. A fresh destination receives the old counters unchanged. Both original histories are preserved in backups if both variants have separately recorded calls. This is a conservative deduplication assumption, not a reconciliation of Google billing. For independent usage, consult the provider's usage/billing dashboard; the app's local count can understate combined usage. A new month starts a new usage count, even though all cached pages remain available. Cache rows can include multiple scans of the same PDF page, so unique pages and usage are different.

The web reader requests reuse of a compatible prior page if the exact current provider/model/scale cache key misses. It still requires the same PDF SHA-256 and page, valid normalized word polygons and a compatible page aspect ratio. Explicit rescans are allowed for personal books. Previously unprocessed pages may still call cloud OCR. Keep the original PDF bytes; changing the file name or location does not change its hash, but editing, compressing, optimizing or re-exporting the PDF may change it. If the older schema is different or corrupt, the tool stops rather than guessing. No personal data or keys are bundled in the new release.

## 2. Preserve your existing books, progress, vocabulary and notes

If possible, use the **same browser profile and exact browser origin** (scheme, hostname and port) as before, e.g. `http://localhost:9000`, not `http://127.0.0.1:9000` or `http://localhost:8765`. Close the old server, and serve the new build at that exact address. The existing IndexedDB database `MutaalaLibrary` and study storage keys are deliberately preserved; the schema upgrade adds prepared-book stores without deleting the existing books store. Back up your old study data first. If your local variant renamed the browser database, use the transfer tool below.

For a custom port, build the new web app, then in PowerShell run:

```powershell
$env:MUTALAAH_FRONTEND_DIR = (Resolve-Path .\dist).Path
python backend/server.py --host 127.0.0.1 --port 9001
```

Replace 9001 with the OLD port. The normal `npm run web:serve` uses 9000. Open the browser using the exact old hostname and port.

### Different origin / port

1. Copy `web/public/study-transfer.html` from the NEW project into the OLD project's web-served root (beside its `index.html`, or the folder your old static server actually serves).
2. Start the old server, using the same origin/browser profile as when you studied. Open `http://localhost:OLD_PORT/study-transfer.html`. If an old service worker intercepts the URL, use DevTools Application > Service Workers > Bypass for network temporarily; don't clear storage.
3. Export notes and preferences, then select each personal book and export it. No credentials are copied. The tool reads the known old library database (`MutaalaLibrary` or `MutalaahLibrary`) and study keys, not arbitrary browser data.
4. Stop the old server. Start the new build. Open `http://localhost:NEW_PORT/study-transfer.html` directly before opening the main app on the new origin, if possible.
5. Import the notes file and each book file. Close other app tabs before import. Existing keys and book IDs are kept unchanged, not overwritten. On a nonempty new origin this does not merge competing notes; the UI reports skipped keys. Keep your old exports. Reload the app after importing.
6. Reattach original large PDF/media files if they were never stored as blobs. File handles cannot be transferred between origins; no tool can recover files that were never saved. The individual book ID and stored page/media position are retained. Reimport missing PDFs using the same original filename and size to reconnect the legacy book ID. Prepared book copies have independent IDs; your personal book/notes are retained separately.

The legacy app's Full Backup JSON is useful for notes, vocabulary and drawings, but does **not** include PDFs, OCR cache or all IndexedDB book records. The new transfer helper exports these separately. Quran bookmark/note/preferences in the known storage namespace are included; cached remote Quran content is not copied. The helper supports individual transfer files up to 200 MiB (stored blob sum at most 140 MiB). It is not a full browser-profile clone. Use only your own trusted transfer files.

## 3. Build and run the web application

Node 22+, Python 3.11+ required. Use a fresh project folder; keep the original .env/credential files privately, never publish them. On the build machine:

```powershell
npm install
python -m pip install -r backend/requirements.txt
npm run verify
npm run build
npm run web:serve
```

For development use `npm run backend:dev` in one terminal and `npm run dev` in another. Vite uses 8765 and proxies to port 9000. Do not use the dev origin if you want to preserve browser data from port 9000 without transferring it.

## 4. Publish pre-scanned books (admin/owner only)

The publisher is a local command-line tool, not an unauthenticated public admin API. For each exact original PDF:

```powershell
python tools/book_publisher.py inspect "C:\books\my-book.pdf"
python tools/book_publisher.py review "C:\books\my-book.pdf" --out review.json
```

This prints prepared/missing pages, using the migrated cache by hash. You can instead pass `--db "C:\old-app\captionreader_data\ocr_cache.sqlite3"` to read an old cache directly, without first migrating it. Export and inspect never scan. If you have already scanned 70 of 70 pages, skip the next command.

Only if there are missing pages, optionally scan an explicitly limited batch (cloud provider charges may apply):

```powershell
python tools/book_publisher.py scan-missing "C:\books\my-book.pdf" --max-pages 10
```

The tool checks all cached variants before sending a new OCR request. Set the existing provider credentials in `backend/.env` or `backend/captionreader.env` locally. Review results and verify empty maps or unusual word boundaries. You can supply corrections as an array of `{ "page": 1, "wordId": "...", "text": "دُودَةٌ" }` objects; merge with `removeWordIds` and a full corrected normalized `polygon` if required. `review` exports word IDs and geometry. Optional vocabulary is an array of entries with `word`, `meaning`, and optional normal Mutalaah dictionary fields, including `targetLanguage`. Supply optional `--subtitles path.srt`.

Export a complete pack (refuses missing/invalid page maps):

```powershell
python tools/book_publisher.py export "C:\books\my-book.pdf" --book-id my-book --title "My Arabic Book" --out my-book.mutalaah
```

The output contains the exact PDF, every normalized word map, cover, manifest/checksums and optional vocabulary/subtitles. You can import privately in the home screen via **Import book pack**. For a public catalogue, ONLY publish PDFs/cover/text you are permitted to redistribute:

```powershell
python tools/book_publisher.py publish my-book.mutalaah --rights-confirmed
npm run build
```

The publisher updates `web/public/library/catalogue.json`, `packs/` and `covers/`. Deploy `dist/` or update its `library/` assets atomically. New books can be published as static files without any user-facing admin controls or OCR credentials. Use HTTPS in production. The pack reader verifies hashes and geometry, requires complete OCR maps, stores the PDF and maps together in IndexedDB, and does not upload prepared PDFs for OCR. Install a book once online, then it can be reopened offline (browser storage and the installed app shell must remain available). An explicit prepared-page rescan is disabled. Word correction overrides are saved locally. Meanings are offline only if supplied in the pack or previously saved; otherwise optional AI may require connectivity.

The example in the catalogue is an original two-page Arabic practice PDF with deterministic word geometry, not a Google OCR quality benchmark. Your old PDF and cache are not included. The pack uses uncompressed ZIP entries and is limited to 256 MiB and 2,000 pages; use separate volumes for larger books. Browser storage may be cleared or evicted; keep the original pack. A complete successful initial build/online service-worker install is required for browser offline reading. Do not put credentials or private databases inside `web/public` or `dist`.

## 5. Checks and remaining work

Run `python tests/test_library_migration.py`, `node tests/test_book_pack.mjs`, `node tests/test_prepared_reader.mjs`, `npm run verify`. The original database is not available in this environment. Tests use synthetic 320-page cache records, a tiny original PDF and original demo pack; no real cloud request was made. The source has not been compiled with real npm dependencies here. Do the live browser import/migration on a backed-up copy of your own files before relying on it. The owner publishing UI is a CLI for this first web release, not a graphical admin studio; graphical OCR review is a later feature.
