# Arabic page word-map release

## Main fix

Arabic word selection is no longer based on a guessed crop around each tap. The current PDF page is OCRed once by a provider that returns word-level geometry. CaptionReader caches those words and polygons, then resolves taps locally.

This directly addresses words containing naturally disconnected Arabic letters, dense Arabic paragraphs, harakat, and scanned textbook layouts.

## New functionality

- Google Cloud Vision page OCR
- Google Document AI Enterprise OCR
- PDF SHA-256 fingerprinting
- Persistent SQLite page-map cache
- Current/next page prefetch
- Normalized polygon hit testing and SVG highlighting
- Provider/confidence display
- Exact-polygon Nuqta, Gemini, or Tesseract rereading
- Manual correction field
- Cloud page usage guard
- Separate word-selection, rereader, and vocabulary settings

## Compatibility

The previous PDF text-layer and tap-time OCR modes remain as fallback choices. Existing dictionary entries and playback settings are retained.

## Configuration required

The recommended page word-map mode requires Google credentials in `captionreader.env`. See `PAGE-OCR-SETUP.md`.
