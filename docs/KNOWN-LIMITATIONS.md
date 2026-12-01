# Known limitations of this starter

1. **Native builds were not compiled in the generation environment.** JavaScript and Python syntax, FastAPI startup, JSON structure, duplicate IDs and review logic were validated. Rust, Android SDK and Xcode toolchains were not available together here, so run the first native build on the target platform and address toolchain-specific version changes.
2. **Mobile cloud OCR needs a deployed API.** Without `VITE_API_BASE_URL`, PDF reading and local study features work, but Google OCR/server Gemini calls do not.
3. **Android overlay must be tested on real devices.** Manufacturer battery optimization and overlay behavior vary. Add device-specific guidance only after testing Samsung, Pixel, Xiaomi/Redmi and OnePlus.
4. **iOS has no arbitrary cross-app overlay.** The plugin reports `pip-only`; it does not fake unsupported behavior.
5. **Large-file persistence still needs a native repository.** The current library uses IndexedDB limits. The overlay media picker itself uses a persistent Android URI, but the main in-app book library should move to native file references/SQLite for very large books and media.
6. **Signing is not included.** Windows certificates, Apple signing/notarization, Android keystores and App Store profiles are private release credentials.
7. **Tesseract language data is not bundled.** The legacy browser OCR path may still download language assets. Page-level Google OCR and the optional Nuqta backend are the preferred Arabic paths.
