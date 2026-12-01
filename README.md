# Web workspace update

Start with [WEB-WORKSPACE-UPDATE.md](WEB-WORKSPACE-UPDATE.md) for the redesigned reader home screen and safe migration from your old app. This update is web-only; native packaging has not been rebuilt.

# Website and public beta

See [WEBSITE-DEPLOYMENT.md](WEBSITE-DEPLOYMENT.md). Preview the marketing design with `npm run site:design`; build the full website and reader using `npm run site:build` after `npm install`. Public hosting uses `site-dist/`. The original local and native build commands are unchanged.

# Mutalaah — prepared web library update

**Read [WEB-LIBRARY-SETUP.md](WEB-LIBRARY-SETUP.md) first.** It covers migration of the old OCR cache and study data, web build, and book publishing. Native packaging remains from the previous source release.

# Mutalaah v0.2.0 - cross-platform source release

This package updates the previous cross-platform starter. Read [RELEASE-NOTES.md](RELEASE-NOTES.md) and [QA-RESULTS.md](QA-RESULTS.md) before rebuilding.

## Quick start (fresh folder)

The ZIP contains **source**, not prebuilt installers or `node_modules`. One online dependency install/build is required on your build machine. End-user reading does not require the npm registry or a PDF.js CDN.

```bash
npm install
npm run verify
npm run build
```

- Web: serve `dist/` through an HTTPS static host with an `/api` reverse proxy for the optional backend, or install `backend/requirements.txt` and run `npm run web:serve` to serve the built app and local API together on http://127.0.0.1:9000.
- Desktop: `npm run tauri:build` on Windows or macOS.
- Android: `npm run android:init` (fresh project only), `npm run android:sync`, then use Android Studio or `gradlew assembleDebug` in `android/`.
- If upgrading an existing Android project, keep your existing generated Android folder, signing configuration and application ID; run `npm install` and `npm run android:sync`. Back up locally saved data first.

The PDF engine, worker, support assets and UI fonts are assembled into `dist/` before packaging. No runtime CDN fallback is used for PDF.js. PWA offline availability requires one successful online installation of the full precache. AI and cloud OCR still require a configured service and network access. Local OCR models/language packs and Quran audio/translations may also need separate downloads.

This package keeps the existing Mutalaah web application and uses native packaging instead of rewriting the UI.

## Architecture

- **Shared UI and study logic:** existing HTML, CSS and JavaScript in `web/`
- **Windows/macOS desktop:** Tauri 2
- **Desktop OCR/PDF backend:** the existing FastAPI, PyMuPDF, OpenCV, Google OCR and Nuqta code, bundled as a PyInstaller sidecar
- **Android/iOS:** Capacitor 8
- **Android floating captions:** local Capacitor Kotlin plugin in `plugins/mutalaah-overlay`
- **Mobile OCR/AI:** optional deployed FastAPI API; the mobile app renders the current page locally and uploads only that page image, not the full PDF
- **Web/PWA:** installable shell with offline static-asset caching

## Included additions

- Native Android `TYPE_APPLICATION_OVERLAY` captions and bottom playback controls
- Media3 background playback through `MediaSessionService`
- Native Android document picker with persistent URI permission
- Cross-platform file export bridge for web, Tauri and Capacitor
- Page-image OCR endpoint for mobile clients
- Lightweight spaced-repetition vocabulary review
- PWA manifest and service worker
- Tauri sidecar lifecycle management
- Dockerfile for the optional mobile API

## Repository layout

```text
web/                         Existing Mutalaah application + platform bridge
backend/                     FastAPI/PyMuPDF/OpenCV/page-OCR service
src-tauri/                   Windows/macOS desktop shell
plugins/mutalaah-overlay/     Android overlay service and iOS capability shim
scripts/                     Build helpers
docs/                        Architecture and build guides
```

## Prerequisites

Common:

- Node.js 22+
- Python 3.11-3.13

Desktop:

- Rust 1.90+
- Windows: Visual Studio Build Tools and WebView2
- macOS: Xcode Command Line Tools

Android:

- Android Studio
- Android SDK 36
- JDK 21

IOS:

- A Mac
- Xcode 26+
- An Apple Developer account for device/App Store signing

## Install

```bash
npm install
```

The first desktop build also installs Python requirements and PyInstaller through `scripts/build-backend.mjs`.

## Web development

Run the backend in one terminal:

```bash
npm run backend:dev
```

Run the frontend in another:

```bash
npm run dev
```

Open `http://localhost:5173`.

## Windows `.exe` / `.msi`

Run on Windows:

```powershell
npm install
npm run tauri:build
```

Typical outputs:

```text
src-tauri\target\release\bundle\nsis\*.exe
src-tauri\target\release\bundle\msi\*.msi
```

The Python backend is bundled inside the installer. End users do not need Python.

## macOS `.app` / `.dmg`

Run on macOS:

```bash
npm install
npm run tauri:build
```

Typical outputs:

```text
src-tauri/target/release/bundle/macos/Mutalaah.app
src-tauri/target/release/bundle/dmg/*.dmg
```

For distribution outside your own Mac, sign and notarize both the application and the bundled Python sidecar.

## Android APK

First time:

```bash
npm install
npm run android:init
```

Build and synchronize:

```bash
npm run android:sync
```

Open Android Studio:

```bash
npm run android:open
```

For a local release APK:

```bash
npm run android:apk
```

The overlay flow is available in Reader Settings:

1. Grant **Display over other apps**.
2. Choose the media using the native picker.
3. Attach/load an SRT in Mutalaah.
4. Select **Start overlay**.
5. Open Acrobat, Drive PDF Viewer or another reading app.

For Google Play, build a signed AAB using Android Studio or `npm run android:aab` after configuring a release keystore.

## iOS app

First time, on a Mac:

```bash
npm install
npm run ios:init
npm run ios:sync
npm run ios:open
```

In Xcode:

1. Select your Team and bundle identifier.
2. Add the **Background Modes > Audio, AirPlay, and Picture in Picture** capability if background audio/PiP is used.
3. Run on a device or choose **Product > Archive**.
4. Export through Organizer for TestFlight/App Store or an Ad Hoc `.ipa`.

The full application works in its own iOS window. iOS does not permit an arbitrary subtitle-only window above unrelated applications. The supported cross-app design is video Picture in Picture.

## Mobile backend URL

Mobile builds do not run Python inside the app. Deploy `backend/` and set the API at build time:

```bash
# macOS/Linux
VITE_API_BASE_URL=https://api.example.com npm run android:sync

# PowerShell
$env:VITE_API_BASE_URL="https://api.example.com"
npm run android:sync
```

The app renders the PDF locally. Only the current rendered page or exact word crop is sent to the API when cloud OCR/AI is requested.

## Configuration and secrets

Never ship a Google service-account JSON or Gemini key in the web bundle, APK or IPA.

Desktop sidecar configuration is read from the Tauri app config directory via `.env` or `captionreader.env`. Mobile production builds should use a backend that holds provider credentials.

Use `backend/captionreader.env.example` as the template.

## Important build facts

- A Windows installer must be built on Windows.
- A signed/notarized DMG must be built on macOS.
- An iOS archive must be built on macOS with Xcode.
- Android can be built on Windows, macOS or Linux.
- Store signing credentials are intentionally not included in this package.

See `docs/` for the detailed design and release checklist.

## Validation scope

Run `npm run verify` for source-level checks. See `docs/KNOWN-LIMITATIONS.md` before treating this as a store-ready release.
