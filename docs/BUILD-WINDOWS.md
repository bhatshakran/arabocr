# Windows release

1. Install Node 22+, Python 3.11-3.13, Rust 1.90+, Visual Studio Build Tools and WebView2.
2. Run `npm install`.
3. Run `npm run tauri:build`.
4. Test both the portable release binary and installer.
5. Code-sign the application, sidecar and installer before public distribution.

The sidecar build is architecture-specific. Run the build on each architecture you intend to ship. The helper appends the Tauri target triple automatically.
