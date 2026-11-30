# Mutaala updated project files (v3)

## Included
- `index.html`, `styles.css`, `app.js`, `library.js`, `vocabulary.js` — updated Mutaala frontend.
- `server.py` — FastAPI/Python backend.
- `.env.example` — configuration template without a real API key.
- `MutaalaAndroid/` — Android Studio WebView wrapper source.
- `README-ANDROID.md` — Android setup and APK build instructions.

## Gemini key pasted in the UI
The browser-key flow has been restored to the earlier working design:
- A key pasted into Vocabulary settings is sent directly from the browser to Google's Gemini API using the `x-goog-api-key` header, including dictionary lookup and the explicit Gemini Vision word-crop flow.
- That browser-key request does not pass through Python/urllib, so it is not affected by Python's CA certificate store.
- The key remains in the current browser session's sessionStorage, as before.
- When no browser key is present, the app can use a server-side key from `.env` through `/api/gemini/generate`.

This direct-browser path is what to use when you want to paste the Gemini key in the UI. Do not put the key into a URL or share it.

## Optional server-side Gemini configuration
1. Copy `.env.example` to `.env` beside `server.py`.
2. Set `GEMINI_API_KEY=...` and optionally `GEMINI_MODEL=...`.
3. Restart the server.

The `/api/config` endpoint reports only whether a server key is configured; it never returns the secret.

## Android app
`MutaalaAndroid/` is an Android Studio project that wraps the Mutaala web app in a native WebView. It connects to the Python server running on your computer or a hosted server. It does not bundle the Python PDF/OCR backend into the APK.

Read `README-ANDROID.md` for LAN setup and APK build steps. For a phone on the same Wi-Fi, start the backend on the computer using `MUTAALA_HOST=0.0.0.0 python server.py`, then enter `http://<computer-LAN-IP>:9000` in the Android app.

## Supporting files
Keep existing backend helpers and assets that were not part of the uploaded source set, especially `page_ocr.py`, `srt.js`, and the `vendor/` directory. Keep existing dependencies installed.

## TLS note
The `.env` proxy uses verified TLS. If the local Python environment still cannot verify Google's certificate, update `certifi` in that same environment or configure `GEMINI_CA_BUNDLE` with the trusted root CA. Do not disable certificate verification. The pasted-in-UI dictionary lookup intentionally avoids that Python TLS path.
