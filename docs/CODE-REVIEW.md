# Review of the attached code

## Strong parts

- Arabic/Urdu RTL handling is already extensive.
- Page OCR and vocabulary lookup are correctly separated.
- OCR polygons are normalized and cached.
- PDF, media, SRT, bookmarks and reading position are associated in the local library.
- Drawing, Fawaid, transcript and Quran study features are already substantial.
- Secrets can be kept in the Python backend instead of browser JavaScript.

## Issues to address

### 1. `app.js` is too large

The file owns nearly every state domain and UI event. This increases regression risk. Move code incrementally into modules; do not perform a complete framework rewrite at once.

Suggested modules:

```text
reader/pdf-controller.js
reader/media-controller.js
reader/subtitle-controller.js
study/dictionary-controller.js
study/review-controller.js
annotations/drawing-controller.js
platform/platform.js
storage/study-repository.js
```

### 2. Local dictionary mode currently has no real provider

`lookupLocalEntry()` returns `null`, so a user selecting Local only will usually receive no substantive Arabic definition. Add a bundled SQLite/JSON lexicon, or make the UI call it “Saved/cache only” until a local lexicon exists.

### 3. Browser storage is not suitable for large media

The current library deliberately avoids storing large blobs. Native builds should store file URIs/security-scoped bookmarks and metadata in SQLite rather than copying large videos into IndexedDB.

### 4. Direct browser Gemini keys

A session-only key is safer than permanent localStorage, but production mobile/web builds should still use a backend proxy with per-user rate limits. Never place service credentials in Vite environment variables because those are compiled into the app.

### 5. Provider fallbacks must be capability-driven

The starter removes `gemini-4-hydrogen` from the automatic Developer API fallback list. Keep only model IDs verified for the Gemini Developer API and query provider/model availability instead of silently trying consumer-product model names.

### 6. Backup schema needs migrations

Backups currently use a version string, but restore logic should explicitly migrate v1 -> v2 -> v3. Never replace all data before validating the complete backup.

### 7. Page OCR access needs server controls

For a hosted mobile API add:

- authentication
- per-user quotas
- request size limits
- provider spending caps
- encrypted secrets
- short retention for page images
- no request body logging

### 8. Accessibility and keyboard focus

The UI has many custom panels and canvases. Add focus trapping, Escape behavior tests, accessible names for drawing controls, reduced-motion handling and screen-reader announcements.
