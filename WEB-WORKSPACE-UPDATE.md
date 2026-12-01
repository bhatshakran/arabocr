# Mutalaah — web workspace update

This source archive builds on `mutalaah-website-and-webapp.zip`. The home screen inside the reader is now a study workspace. The marketing website, backend OCR service, publisher, migrations and native packaging are retained. Native packages have not been rebuilt; use the web build for this release.

## What changed

- Responsive workspace navigation (desktop sidebar, compact mobile menu), Arabic/English/Urdu labels, and theme support.
- Continue reading uses the most recently opened available PDF and existing page/media progress. The overview shows up to six recent books; the library view shows the complete personal collection including installed prepared books.
- Review and saved-study counters use actual existing data, not demonstration values. The review action opens the existing scheduler; grading refreshes the home count.
- Global search (Ctrl/Cmd+K) across saved book titles and filenames, dictionary entries, Fawaid, bookmarks, and downloaded prepared page word maps. It normalizes common Arabic letter variants and diacritics, and respects saved prepared-word corrections. Searching does not request OCR or AI. Search does not yet index private PDF text from the old backend SQLite cache or subtitle contents. Up to 100 results are displayed per search.
- Browse saved Fawaid and bookmarks across books and open their original pages when the book is unambiguously available. Bookmarks can restore the saved playback position if media is attached.
- Root explorer groups actual Arabic morphology already in your saved dictionary, and opens the existing word detail panel. It does not invent related words or implement a full external lexicon.
- Local storage status estimates browser usage, requests persistent storage when supported, and links to the existing transfer/backup utility. Persistence is not a guarantee against clearing browser data.
- Prepared book import/download/removal updates both library sections and overview counts. Removing a prepared download preserves the saved progress and corrections. Personal book removal now requires confirmation.

## Install on the other computer without losing OCR or study data

1. Keep the old project folder and the original PDFs. Export a study backup in the old app. Do not clear browser data.
2. Extract this archive into a **new** folder. Do not extract over your working older variant. Node 22+ and Python 3.11+ are expected.
3. From the old project folder, locate the existing OCR database in PowerShell:

   ```powershell
   Get-ChildItem -Path . -Filter ocr_cache.sqlite3 -Recurse -Force
   ```

4. Close both app servers. From the **new** project root, preview the migration, using the actual old file path:

   ```powershell
   python tools/migrate_ocr_cache.py --source "C:\old-mutalaah\captionreader_data\ocr_cache.sqlite3"
   ```

   Check the report for cached rows, unique scanned pages, and monthly usage. Apply only once you have verified the source:

   ```powershell
   python tools/migrate_ocr_cache.py --source "C:\old-mutalaah\captionreader_data\ocr_cache.sqlite3" --apply
   ```

   By default, the destination is `backend/captionreader_data/ocr_cache.sqlite3`. The original is preserved; the migration tool makes backups and merges missing records without running OCR. Monthly counters use the maximum for overlapping month/provider histories rather than blindly summing them. The provider's billing remains authoritative. For custom storage paths, use the documented `--target` option.

5. Privately copy your own backend configuration into `backend/.env` or `backend/captionreader.env` as needed; do not place keys, personal PDFs, or the private SQLite database in `web/public`, `site`, or published build output.
6. Install and build:

   ```powershell
   npm install
   python -m pip install -r backend/requirements.txt
   npm run verify
   npm run test:workspace
   npm run build
   npm run web:serve
   ```

7. Open the **same origin** (scheme, hostname and port) and browser profile as before. `npm run web:serve` uses port 9000. For example, if the old app used `http://localhost:9000`, open exactly that URL. `localhost` and `127.0.0.1` are different browser origins. If the old port differs, use the custom port command in `WEB-LIBRARY-SETUP.md`.
8. If moving between origins or browser profiles, use `web/public/study-transfer.html` on the OLD origin first to export notes/preferences and individual stored books. Import into the new origin. Existing keys/IDs are preserved, not overwritten automatically. Large unattached or unstored media and PDFs need reattachment. Full details: `WEB-LIBRARY-SETUP.md`.
9. Verify an exact original PDF with an already scanned page, vocabulary, notes, and annotations. Compatible prior OCR maps should be reused without another paid scan. New or modified PDF bytes, incompatible maps or previously unscanned pages may still need OCR. Do not manually rescan while verifying.

The browser IndexedDB name `MutaalaLibrary`, schema version 3, prepared-book IDs, and existing `captionReader.*` keys are unchanged from the previous source archive. Older variants that use unknown data schemas require a separate migration. The actual old database and browser profile were not available for testing here.

## Build the public product website (after verifying local study data)

```powershell
npm run site:build
npm run site:preview
```

The website output is `site-dist/`; the reader is under `/app/`. This remains a static public build with no shared cloud credentials or private OCR database. Public website origins have their own browser storage. See `WEBSITE-DEPLOYMENT.md`. Publish only PDFs you have redistribution rights for, using `tools/book_publisher.py` and the existing book catalogue.

## Source files

- `web/index.html`: dashboard markup, preserved reader/modal IDs.
- `web/home-dashboard.css`: isolated responsive home styling.
- `web/home-dashboard.js`: state-derived summaries, navigation, Arabic search, root groups, storage status.
- `web/app.js`: connect the home module to the existing controller, saved-study events, source-page navigation and progress-save ordering.
- `web/book-catalogue.js`: update local library after pack installation/removal.
- `tests/test_home_dashboard.mjs`, `tests/test_home_layout.py`: new regression checks.
- `scripts/verify.mjs`, `package.json`: verification commands.

No change to the actual OCR database schema, migration tool, public website build or native toolchains.

## Scope / release status

This is a source update, not a compiled native release or a live public deployment. The broader roadmap remains open: a licensed offline Arabic lexicon, full grammar studio, graphical OCR publisher, multiple lessons per book with automatic synchronization, advanced review algorithms and cross-device sync. Existing features remain accessible, but those new roadmap items are not implemented by this update.

The production dependency install, Vite build, real-origin browser transfer, service-worker offline test and native builds have not been completed here. Chromium layout/interaction tests use isolated fixture data; the full app bootstrap smoke test uses in-memory storage fixtures and unavailable API/PDF dependencies, not the real user database. Run the full build and migration checks on the target computer before making it your daily study app.
