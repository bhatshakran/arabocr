# Mutaala Supabase cloud integration update

This is an overlay/update bundle for the existing Mutaala repository, not a replacement for every root-level project file.

Included: the supplied `backend/`, `scripts/` and `web/` source folders, the `package.json` contents supplied in chat, `.node-version`, and `SUPABASE-RENDER-CLOUDFLARE-SETUP.md`.

When extracting into the existing repository, merge/replace these included paths. Keep the other existing project paths that were not part of the upload, especially:

- `site/` (the marketing website source referenced by `scripts/build-site.mjs`)
- `vite.config.js`
- `plugins/` (the local `@mutalaah/overlay` package referenced in `package.json`)
- `tests/` and top-level `tools/`
- `src-tauri/`, Android/iOS native folders, and other project configuration files
- any existing `.gitignore`, lockfile and private local configuration

The attached SQLite database and migration-backup databases are intentionally not included. They remain in your original `backend-raw.zip` and should stay private/local. The cloud API creates its own databases on the Render persistent disk.

## Source changes in this bundle

- `web/cloud-auth.js`: Supabase email OTP sign-in is explicitly invite-only (`shouldCreateUser: false`).
- `backend/cloud_server.py`: Render startup now requires an explicit `MUTALAAH_ALLOWED_USER_IDS` list; the broad allow-all-authenticated bypass is removed. Supabase JWT verification remains asymmetric-key-only (ES256/RS256).
- `backend/cloud.env.example`: clarified the required Supabase, CORS, persistent-disk, Google Vision and Gemini settings.
- `scripts/build-site.mjs`: clearer cloud-mode configuration validation; still requires all three public variables together or none for static-only mode.

No Google service-account JSON, Gemini key, Supabase secret/service-role key, `.env` file, or SQLite cache is included.
