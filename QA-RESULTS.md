# Web workspace update — validation

- `npm run verify`: passed, 443 unique HTML IDs, JavaScript/Python compilation and existing desktop version consistency.
- Workspace/search/root tests: 5 passed; existing book-pack, prepared-reader, branding and website tests: passed (14 total Node test cases).
- `python tests/test_library_migration.py`: 3 passed, including 320 historical cached pages and no duplicate OCR calls.
- `python tests/test_local_renderer.py <original test PDF>`: 70-page Arabic PDF, pages 1, 52 and 70 rendered locally with no cloud request.
- `python tests/test_home_layout.py <output directory>`: passed at 1440x1000 English/Arabic, 390x844 English/Urdu, 768x1024 Arabic, and dark mode; tested layout, mobile menu, search, root groups, counts, empty state, and controller callback arguments. Preview content is simulated personal data with the original demo pack.
- Full app bootstrap smoke test: passed using transpiled source modules, an in-memory library list/localStorage fixture, and blocked backend responses; real dictionary panel, review grading, notebook dialog and theme dialog opened and updated. This is not an end-to-end test against persistent IndexedDB.
- Production build / actual offline PDF.js / user database migration / real hosted origin: not verified in this restricted environment.

# Prepared web library update — validation

Executed in this update: `python tests/test_library_migration.py` (3 tests, 320 synthetic source pages, overlapping destination, count retention, no-provider-call reuse, empty-target import, exporter, invalid schema rejection), `node tests/test_book_pack.mjs` (original two-page demo, checksum validation, Arabic words, correction handling, tampered download rejected), `node tests/test_prepared_reader.mjs` (actual prepared-reader function, force/missing page bypass, transfer script syntax), `npm run verify` (420 unique HTML IDs; all listed JS/Python compile checks). No actual user cache supplied. No live cloud calls. Not tested: full browser import/IndexedDB transfer, real Vite build/service-worker installation, live provider requests, native apps. Previous release QA is retained below for reference and is not a claim of rerunning those tests.

# QA results — Mutalaah 0.2.0

## Executed checks

- `npm run verify`: passed JavaScript syntax checks (frontend, service worker and build scripts), Python compilation, 409 unique HTML IDs, desktop name/version agreement, absence of remote PDF.js fallback in the loader.
- `node tests/test_branding.mjs`: passed public provider-label replacement, upstream error masking, saved vocabulary source normalization, CSV metadata filtering and static HTML provider-label checks.
- `python tests/test_local_renderer.py <PDF>`: passed using the user's supplied 70-page Arabic book. FastAPI opened the PDF and PyMuPDF rendered pages 1, 52 and 70 as PNG and returned page-text payloads without cloud calls. Session cleanup passed. The sample book is not included in the ZIP.
- `CHROMIUM_EXECUTABLE=/usr/bin/chromium python tests/test_draw_layout.py`: passed isolated DOM/CSS and exact dock/section-function checks using Chromium. Studio and Tashkeel opened independently, together and closed again; the PDF viewport began 6 px below the toolbar in every checked state. Screen sizes: 1440x900, 900x650 and 390x844. In the phone viewport, the expanded toolbar was height-limited and scrollable internally. This test exercises the actual CSS and drawing-dock functions but not the full app bootstrap or actual drawing strokes.

## Not executed / release blockers

- npm registry DNS lookup failed (`EAI_AGAIN`). No real npm install or Vite production build was possible; no PDF.js runtime module/worker was downloaded or included in this source ZIP. Build scripts fetch dependencies during the user's initial online setup and enforce required assets. Actual offline PDF.js rendering and service-worker installation remain unverified until built.
- Full navigation to the local test web app was blocked by the managed Chromium policy (`ERR_BLOCKED_BY_ADMINISTRATOR`); no full in-browser reader end-to-end test was completed. The isolated layout tests above ran without navigation.
- No Rust/Tauri compilation, native installer creation, Android Gradle build, APK device testing, macOS signing/notarization or Windows signing performed here. AI/cloud provider live calls not tested.

## Acceptance tests after a real build

1. `npm run build` must end with `Offline build validated` and produce `dist/vendor/pdfjs/pdf.min.mjs`, `pdf.worker.min.mjs`, `cmaps/`, `standard_fonts/`, `wasm/` and `precache-manifest.js`.
2. Launch Windows/macOS cold with network disabled and open a scanned Arabic PDF. Repeat while the local sidecar is starting; no CDN load or external tab should be necessary. Test a text PDF and a PDF with embedded images.
3. On Android in airplane mode, open a local PDF and exercise scrolling, zoom, notebook creation, drawing and export. Repeat on desktop.
4. Open Studio, Tashkeel, then both. Check that none cover the PDF and that all controls are reachable by scrolling the tool area. Test with active captions and with both portrait and landscape windows.
5. Test AI lookup, sentence, box and Quran analysis with configured credentials and with deliberately invalid credentials; no underlying provider/model names should appear in the normal UI. Confirm privacy disclosure and AI errors are understandable.
6. For the web/PWA build, load the production site once online; wait for service-worker installation/activation, then reload with the network disabled and open a locally selected PDF. If offline installation fails, inspect the browser's service-worker/cache diagnostics.
7. Upgrade from the previous installed version using the same application ID and signing credentials. Confirm saved books, notes, vocabulary and settings survive. Back up first.
