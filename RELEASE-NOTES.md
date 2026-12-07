# Web library update

- Prepared-book catalogue, local import, offline word maps, per-word correction storage, optional offline vocabulary.
- Local publisher CLI: inspect/review/reuse cache, explicitly scan missing pages, export validated packs and publish permitted titles.
- Safe cache migration CLI with preview, snapshots, idempotent merge and historical usage preservation.
- Web-only cache reuse across compatible render/provider settings for identical PDF bytes.
- Browser study data transfer helper for moving between ports.
- Native packaging unchanged; no installers built. Read WEB-LIBRARY-SETUP.md.

# Mutalaah 0.2.0 — desktop, Android and web fixes

## Changes corresponding to the seven reported issues

1. **Desktop PDF loading:** use PDF.js's existing pinned 6.5.438 compatibility (legacy) build and matching worker. Vite previously copied assets into `web/vendor`, while the runtime used a variable relative import from a generated chunk. These assets were not reliably emitted or resolved in production. `scripts/prepare-web.mjs` now copies them into `web/public/vendor/pdfjs`, and `web/app.js` resolves them from `document.baseURI`. Worker, CMaps, standard fonts, WASM, ICC resources (when present), and other decoder assets are packaged from the same dependency. Runtime CDN fallbacks have been removed.
2. **Offline:** `npm run build` now fails if required local assets are missing. `scripts/finalize-web.mjs` emits a content-versioned precache manifest. `web/public/sw.js` installs a coherent full static build and does not cache API responses or user documents. Desktop uses the local service if ready, falls back to bundled PDF.js if not, and waits for local startup only if the bundled reader also fails. The error screen has an in-app Retry button. The Rust shell no longer aborts the reader when the optional sidecar cannot start. Windows windowed Python builds get a log stream if stdout/stderr are absent. UI font packages are copied locally; Tesseract engine and worker are local, but language data is not guaranteed offline.
3. **Studio / Tashkeel:** dedicated independent state, explicit `hidden`/`aria-expanded` handling, and high-specificity CSS to override the legacy `display:flex !important` rule.
4. **No drawing-tool overlay over content:** toolbar is docked below the main reader header, with a measured reserved PDF viewport. The tool area scrolls internally on smaller screens. Visible captions are positioned below the drawing dock. Closing drawing mode restores the original viewport. The old free-floating drag grip is intentionally removed.
5. **Provider-neutral product UI:** text, lookup badges, error handling, settings, sentence/box analysis, Quran analysis, and dictionary export metadata use Mutalaah AI / generic cloud-recognition labels. The technical model field is hidden from normal settings. Existing API routes, provider keys, models and underlying services are retained for compatibility. External processing is disclosed in generic privacy text. This is a presentation change, not a replacement AI model or a security boundary; the underlying integration remains inspectable in developer tools/source. Do not ship a private service credential with a public app.
6. **Rename:** package/folder names, display names, sidecar filenames, native plugin namespace, build scripts and exports use `mutalaah` / `Mutalaah`. The existing application ID `com.mutaala.reader`, existing IndexedDB names and existing data/preference storage namespaces intentionally remain stable for upgrades. Old backend configuration environment variable names are also accepted. If you already changed your application ID, retain your installed application's actual ID to avoid creating a separate app/data sandbox.
7. **Single source ZIP:** the shared web frontend, Python backend, Tauri desktop shell, Capacitor Android overlay plugin and build workflows are included. The earlier iOS scaffold remains included but was not modified beyond shared changes/branding.

## Rebuild

```bash
npm install
npm run verify
npm run build
```

For a web deployment, serve the `dist/` output, not the `web/` source folder. For local web operation with the Python renderer, install the backend requirements (`python -m pip install -r backend/requirements.txt`) and run `npm run web:serve`. An online first install is required for PWA offline caching. Clear an old site's cached service worker only if the prior version persists; back up data and do not clear all site data if you want to retain IndexedDB/localStorage.

Windows/macOS: `npm run tauri:build` from the root on the relevant OS. The sidecar executable is built for the host and bundled with the Vite output. Look in `src-tauri/target/release/bundle/nsis/`, `msi/`, `dmg/` and `macos/` as applicable. Rebuild the actual installer; reusing the older one does not apply the fixes.

Android: `npm run android:init` only if you don't already have the generated `android/` project; then `npm run android:sync`. Build using `gradlew assembleDebug` (`.\gradlew.bat assembleDebug` on Windows), or the existing APK/AAB release scripts with your signing setup. Use the existing application ID/signing key for an upgrade.

## Important remaining verification

The npm registry and full browser navigation were unavailable in the release-preparation environment. The actual npm dependencies could not be downloaded here, so this archive has not been compiled into a real Vite distribution, APK, EXE or DMG. On your build machine, the mandatory asset checks prevent shipping a partial PDF.js build. See QA-RESULTS.md for the tests actually executed and the remaining native acceptance checklist.
