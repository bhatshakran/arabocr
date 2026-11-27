# CaptionReader+ - Arabic page word-map build

CaptionReader+ plays a local video or audio file in the background, overlays synchronized SRT captions over a freely scrollable PDF, and lets the reader tap words to build a personal vocabulary dictionary.

This build changes Arabic word selection fundamentally. It no longer tries to discover a word by running OCR around every tap. Instead, it processes a PDF page once, stores every recognized word with its normalized polygon and confidence, and resolves later taps locally against that cached word map.

## New word-selection architecture

```text
Open or scroll to a PDF page
          |
Render that page locally at high resolution
          |
Google Cloud Vision or Document AI page OCR
          |
word text + polygon + confidence
          |
SQLite cache keyed by PDF hash and page
          |
Tap a word
          |
instant local polygon hit-test and highlight
          |
optional Nuqta/Gemini reread of that exact crop
          |
local/Gemini vocabulary definition
```

This separation is important:

- **Page OCR provider** locates words and supplies geometry.
- **Low-confidence rereader** confirms uncertain Arabic text after the exact polygon is known.
- **Vocabulary provider** generates meaning, translation, root, morphology, and examples.

A missing Gemini key can no longer turn a successful word selection into an apparent OCR error. Gemini-only choices are disabled until a key is present, and local vocabulary fallback remains available.

## Main workflow

1. Select a PDF.
2. Select a video or audio file.
3. Select its SRT subtitle file.
4. Start the reading session.
5. Scroll the PDF freely while the media continues.
6. Turn on **Word lookup**.
7. Wait until the current page says that its words are mapped.
8. Tap a word to highlight its complete polygon.
9. Correct the recognized text in the lookup card when necessary.
10. Save the entry to **My Dictionary**.

The media and SRT remain browser-local. The PDF is sent only to the bundled local service at `localhost`, stored in a temporary server session, and deleted when the local CaptionReader process stops. Persistent OCR maps contain recognized text and coordinates, not the original PDF bytes.

## Install and run

### Windows

1. Extract the ZIP into a new folder.
2. Open `subtitle-pdf-overlay-web`.
3. Copy `captionreader.env.example` to `captionreader.env`.
4. Configure either Google Cloud Vision or Google Document AI in that file.
5. Optional: install Ollama and run `setup-nuqta-windows.bat` for private Arabic rereading.
6. Double-click `start-windows.bat`.
7. Open `http://localhost:8765` if the browser does not open automatically.

The first launch creates `.venv` and installs the local PDF renderer, page-OCR clients, and Arabic rereader dependencies. SQLite is provided by Python and stores only the page word-map cache.

### macOS or Linux

```sh
cd subtitle-pdf-overlay-web
cp captionreader.env.example captionreader.env
# Edit captionreader.env, then:
./setup-nuqta-mac-linux.sh   # optional
./start-mac-linux.sh
```

See `PAGE-OCR-SETUP.md` for Google configuration and `NUQTA-SETUP.md` for the optional local rereader.

## Recommended settings

For scanned Arabic books:

```text
Document language: Arabic
Text direction: Automatic
Word-selection method: Page word map
Page OCR provider: Automatic configured Google provider
Low-confidence rereader: Nuqta local only, or Smart
Translation language: English
```

Use **Check page OCR** before starting a long reading session. The status reports the selected provider, cached-page count, and local monthly cloud-page limit.

## What happens when a page is opened

- The current page is processed first.
- The next page is prefetched after the current page.
- Each page is charged/processed only once unless **Rescan current page** is selected.
- Cached maps are reused after reopening the same PDF because the cache key contains its SHA-256 fingerprint.
- Coordinates are normalized from `0` to `1`, so highlighting remains aligned across zoom levels and screen sizes.
- If OCR splits naturally disconnected Arabic glyph groups without an explicit word break, the backend can combine them into one lexical token before caching.

## OCR cache and spending guard

Page OCR is stored in:

```text
captionreader_data/ocr_cache.sqlite3
```

The cache key includes:

- PDF hash
- Page number
- Provider and provider/model version
- OCR language hints
- Render scale

`CAPTIONREADER_OCR_MONTHLY_PAGE_LIMIT` is a local safety limit across configured cloud providers. Its default is `1000`. Set it to a smaller value for stricter control. A forced rescan counts as another cloud page request.

## Low-confidence rereading

Page OCR remains the source of the word polygon. When confidence is below the application threshold, CaptionReader can crop that exact polygon with padding and use:

- **Nuqta local only** - private Arabic-specific rereading through Ollama.
- **Smart** - Nuqta first, then Gemini when configured, otherwise retain the page-OCR result.
- **Gemini Vision only** - available only when a key is entered.
- **Tesseract.js exact polygon** - legacy browser fallback, no longer used for locating the word.
- **None** - accept the page-OCR text as-is.

Nuqta does not need to determine where the word begins and ends. It receives the already-located word crop, which is a much more reliable role for it.

## Recognition and correction UI

The word panel now shows:

- OCR provider
- OCR confidence
- Recognized word in an editable field
- **Use corrected word** action
- Meaning and translation
- Arabic root, lemma, pattern, grammar, and morphology when available
- Source PDF, page, context, and extraction method

The saved dictionary record keeps the original OCR metadata and any manual correction.

## Arabic handling

- RTL display for captions, lookup cards, and dictionary entries
- Arabic search normalization
- Harakat-insensitive matching while preserving the printed form
- Tatweel removal for matching
- Alef and ya normalization for duplicate detection
- Arabic-specific morphology fields
- No English `-ed`, `-ing`, or `-s` rules applied to Arabic words
- Browser speech synthesis requests an Arabic voice when available

## PDF and playback features

- Local PyMuPDF rendering for scanned and image-only PDFs
- Lazy page rendering and memory pruning for long books
- Freely scrollable PDF independent of playback
- Fixed RTL/LTR subtitle overlay
- Play, pause, seek, rewind, and forward controls
- Previous and next subtitle cue
- Playback speed and subtitle delay controls
- PDF zoom and fullscreen
- Responsive desktop and mobile layouts
- Page-level errors instead of a silent white screen

## Included test files

The `demo` folder contains synchronized PDF, media, and SRT samples, plus an image-only Arabic OCR PDF.

The implementation was also exercised against the reported 70-page `GateWay to Arabic Book 1_text.pdf`, including illustrated vocabulary pages and dense Arabic reading pages. Cloud provider calls require your own configured credentials, so the packaged regression tests use a provider-compatible mock to verify caching, polygons, and the UI/API contract without spending money.

## Keyboard controls

- `Space` - play or pause
- `Left Arrow` - rewind 5 seconds
- `Right Arrow` - forward 5 seconds
- `L` - toggle Word lookup
- `D` - open My Dictionary
- `Escape` - close the active panel or turn off Word lookup

## Privacy

- Google credentials stay in `captionreader.env` and are read only by the local Python backend.
- The browser never receives the Google credential file or Vision key.
- Nuqta crops stay on the computer and go only to local Ollama.
- Gemini receives a crop or word only when a Gemini mode is selected and a key is present.
- Media and SRT files remain browser-local object URLs.
- The personal dictionary remains in browser `localStorage`.
- The optional Gemini key remains in browser `sessionStorage` for the current tab.

For a hosted production deployment, move Gemini calls behind the backend as well.

## Current limitations

- Google Cloud credentials and API enablement are required for the recommended page word-map mode.
- Actual OCR quality depends on the scan and selected provider; the editable correction field remains the final safety net.
- The first Nuqta request is slower because Ollama must load the model.
- The legacy Tesseract fallback still downloads browser assets unless they are bundled locally.
- The web application must remain in its browser tab. Cross-application Android overlays require the later native Android build.

## Project files relevant to this release

- `page_ocr.py` - provider-independent page OCR, normalized polygons, SQLite cache, usage guard
- `server.py` - page-map and exact-crop reread API routes
- `app.js` - page prefetch, polygon hit-testing/highlighting, correction workflow
- `index.html` and `styles.css` - separated OCR/rereader/vocabulary settings and recognition UI
- `captionreader.env.example` - provider configuration
- `PAGE-OCR-SETUP.md` - Google setup
- `CODE-CHANGES.md` - implementation breakdown
- `QA-RESULTS.txt` - validated behavior and limitations
