# Integration notes

## Changes made to the supplied application

- Added `web/platform.js` and routed local API calls through `apiFetch()`.
- Added cross-platform export handling.
- Added stable SHA-256 PDF fingerprints for mobile page OCR.
- Added page-image OCR and exact-crop reread endpoints.
- Added the Android overlay controls to Reader Settings.
- Added `web/review.js` and a due-word review modal.
- Added PWA metadata and caching.
- Removed `gemini-4-hydrogen` from Developer API automatic fallbacks.
- Kept existing storage keys and data structures so current browser data remains compatible.

## Recommended next refactor

Create a small TypeScript domain package containing only pure models and logic:

```text
packages/domain/
  srt.ts
  arabic-normalization.ts
  review-scheduler.ts
  dictionary-model.ts
  ocr-contracts.ts
```

The current web app, Tauri commands, Capacitor plugins and future native UI can all depend on it.
