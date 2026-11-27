# Code changes - page OCR word maps

## 1. New backend service: `page_ocr.py`

`PageOcrService` provides a provider-independent result shape:

```json
{
  "page": 52,
  "provider": "google_vision",
  "words": [
    {
      "text": "يَدْعُوهُ",
      "confidence": 0.98,
      "polygon": [
        {"x": 0.62, "y": 0.41},
        {"x": 0.70, "y": 0.41},
        {"x": 0.70, "y": 0.45},
        {"x": 0.62, "y": 0.45}
      ],
      "bboxRatio": {"x0": 0.62, "y0": 0.41, "x1": 0.70, "y1": 0.45}
    }
  ]
}
```

It adds:

- Google Cloud Vision adapter
- Google Document AI adapter
- normalized word polygons
- confidence and language metadata
- optional Arabic fragment merging
- persistent SQLite page-map cache
- monthly cloud-page usage counter and safety limit

## 2. New and changed API routes in `server.py`

```text
GET  /api/ocr/providers/status
POST /api/pdf/{session_id}/page/{page_number}/word-map
POST /api/pdf/{session_id}/page/{page_number}/reread-word
```

`POST /api/pdf/open` now calculates and returns a SHA-256 PDF fingerprint. The fingerprint allows page OCR results to survive browser refreshes and new temporary PDF sessions.

The old `/ocr-word` tap endpoint remains only as a compatibility fallback.

## 3. Frontend word-map flow in `app.js`

The frontend now:

- uploads the PDF to the local server before choosing any display-only PDF.js fallback
- prefetches the current and next page
- stores in-flight requests to prevent duplicate calls
- reuses mapped pages from memory and SQLite
- builds invisible hit targets from normalized word bounds
- performs polygon or nearest-word hit-testing
- highlights the actual OCR polygon with SVG
- calls the rereader only below the confidence threshold
- displays provider and confidence in the lookup card
- supports manual correction and reruns vocabulary lookup with the corrected word

## 4. Settings separation

The old single OCR selector was split into:

1. **Word-selection method** - page map, automatic fallback, PDF text, or legacy tap OCR.
2. **Page OCR provider** - automatic Google provider, Vision, or Document AI.
3. **Low-confidence rereader** - Nuqta, Gemini, Tesseract exact crop, or none.
4. **Vocabulary provider** - local, smart, or Gemini.

Gemini-only options are disabled when no Gemini key is present.

## 5. Cache key

The SQLite primary key contains:

```text
pdf_hash
page_number
provider
provider_version
language_key
render_scale
```

A normal word tap performs no OCR network call.

## 6. Error handling

- Provider-not-configured errors return a structured backend response.
- The UI reports page-map failures separately from vocabulary failures.
- Null confidence no longer displays incorrectly as `0%`.
- Low-confidence reread failure retains the original page result and keeps the warning visible.
- An editable recognized-word field provides a deterministic fallback.

## 7. Dependencies

Added:

```text
python-dotenv
google-cloud-vision
google-cloud-documentai
```

The launcher dependency marker was raised to `v3` so existing installations install the new packages once.
