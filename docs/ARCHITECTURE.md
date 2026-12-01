# Architecture decision

## Decision

Use a shared web core with **Tauri 2 for desktop** and **Capacitor 8 for mobile**.

Do not rewrite Mutalaah in React Native at this stage.

## Why this fits the current code

The application is already strongly web-native:

- Canvas-based PDF rendering and annotations
- HTML/CSS toolbars, panels and RTL layouts
- IndexedDB and localStorage data
- PDF.js workers
- Browser media elements and SRT timing
- A very large existing DOM-oriented JavaScript application

React Native does not render HTML DOM/CSS directly. Reusing the business logic is possible, but the reader, drawing studio, Quran screens, dictionary panels and PDF overlays would need substantial UI rewrites. Windows and macOS also use separate React Native platform projects rather than the same core mobile target.

Capacitor preserves the current browser application and allows Kotlin/Swift only where native APIs are necessary. Tauri does the same on desktop and can bundle the current Python backend as a sidecar.

## Runtime diagram

```text
                         shared web application
               HTML + CSS + JS + PDF.js + SRT + study data
                       /                       \
                      /                         \
            Tauri desktop                  Capacitor mobile
          Windows and macOS               Android and iOS
                 |                              |
       PyInstaller FastAPI sidecar        Native plugins
       PyMuPDF/OpenCV/OCR cache           storage/media/overlay
                 |                              |
          Google OCR / Gemini       optional remote FastAPI OCR API
          optional local Nuqta        (page images/crops only)
```

## Desktop API

Tauri starts `mutalaah-backend` on `127.0.0.1:17853` and injects its URL through the `backend_url` command. The sidecar receives platform-appropriate app data/config directories. It is terminated with the desktop app.

## Mobile API

Python, PyMuPDF and OpenCV are not embedded in the APK/IPA. PDF.js renders PDFs on the device. The remote API accepts:

- `/api/ocr/page-image`: rendered page image to cached normalized word polygons
- `/api/ocr/reread-image`: exact word crop for Nuqta/Gemini rereading
- `/api/gemini/generate`: protected server-side Gemini proxy

## Storage migration

The current browser storage remains usable initially. The next storage layer should expose a repository interface:

```ts
interface StudyRepository {
  listBooks(): Promise<Book[]>;
  saveBook(book: Book): Promise<void>;
  listWords(): Promise<DictionaryEntry[]>;
  saveWord(entry: DictionaryEntry): Promise<void>;
  listAnnotations(bookId: string): Promise<Annotation[]>;
}
```

Implementations:

- Web: IndexedDB
- Desktop: SQLite through Tauri or the FastAPI sidecar
- Mobile: native SQLite
- Optional cloud sync: encrypted metadata API

This removes the current browser quota problem for large PDFs and media.
