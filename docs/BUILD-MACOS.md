# macOS release

1. Install Node 22+, Python 3.11-3.13, Rust 1.90+ and Xcode Command Line Tools.
2. Run `npm install`.
3. Run `npm run tauri:build`.
4. Sign the app and every embedded executable, including `mutalaah-backend`.
5. Enable hardened runtime, notarize the DMG and staple the ticket.

Build Intel and Apple Silicon artifacts separately or configure a universal binary pipeline. A sidecar compiled for one architecture cannot be reused for the other.
