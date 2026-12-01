# Mutalaah web release candidate

## 1. Choose the launch mode
- Free static beta: deploy the website and reader to Cloudflare Pages. Downloaded, prepared books, personal reading data and local PDF/audio/SRT features do not need a server. New cloud OCR/AI is disabled.
- Cloud beta: add Supabase Auth and a Render Docker service with a paid persistent disk. Start invite-only. Do not publish the desktop/local `server.py` service. This is a security baseline, not an independently audited production system.

## 2. Prepare the shared books locally
Keep the old OCR database and original PDFs. Migrate the cache with `tools/migrate_ocr_cache.py` using the instructions in WEB-LIBRARY-SETUP.md. For each fully prepared book (only redistribute books you have rights to distribute):

```sh
python tools/book_publisher.py inspect book.pdf
python tools/book_publisher.py export book.pdf --book-id arabic-reader --title "Arabic Reader" --out reader.mutalaah
python tools/book_publisher.py publish reader.mutalaah --rights-confirmed
```

The catalogue, covers and packs live in `web/public/library/`. These commands reuse existing maps and do not scan again. A pack contains the PDF and word maps, with optional prepared vocabulary. Keep the original SQLite database private. Packs must be <=256 MiB; the Pages per-file limit is 25 MiB. For larger packs, upload **all** `web/public/library/packs/` files to an R2 bucket with a public HTTPS custom domain, preserving `packs/` paths beneath a base such as `https://books.example.com/library/`. Allow GET from the final website origin in the bucket CORS configuration. Set `VITE_MUTALAAH_BOOK_ASSET_BASE_URL` to that base at build time; the build then excludes local copies of the packs from `site-dist/`. Catalogue and covers stay on Pages. Verify every download after deployment. External pack downloads retain checksum validation. Do not put private PDFs or credentials in this bucket.

## 3. Deploy authentication and the cloud backend (optional)
1. Create a Supabase project. Enable email OTP, use an asymmetric JWT signing key (ES256 or RS256), and set the email OTP template to include `{{ .Token }}`. Configure custom SMTP for real users; the default sender is restricted. Disable public registration initially and create/invite beta users via Auth. Record their UUIDs. A Supabase publishable key is safe in the browser; secret/service-role keys are not required by this API.
2. Create a Render Docker web service from the GitHub repo, root directory `backend`, Dockerfile `Dockerfile.cloud`, one instance, health path `/api/health`. Attach a persistent disk mounted at `/var/data`. Render free web services cannot attach persistent disks. Do not use an ephemeral disk for durable caching. Choose a paid service and disk size after checking current pricing.
3. Set the environment values from `backend/cloud.env.example` in the hosting dashboard. Most important: `MUTALAAH_AUTH_ISSUER=https://PROJECT.supabase.co/auth/v1`, `MUTALAAH_CORS_ORIGINS=https://YOUR_SITE.pages.dev`, `MUTALAAH_DATA_DIR=/var/data`, `MUTALAAH_ALLOWED_USER_IDS=comma-separated-UUIDs`. Set `GEMINI_API_KEY` and an enabled `GEMINI_MODEL` on the server only. Configure restricted Google OCR credentials; for a service-account file, mount the host secret file as `/etc/secrets/vision.json` and set `GOOGLE_APPLICATION_CREDENTIALS` accordingly. Never commit real keys. Select appropriate provider permissions, configure billing/quota alerts and restrictions. The example model is not verified against your live account.
4. Verify the health endpoint is reachable over HTTPS. All other routes require signed user JWTs and an allowed account. Public OCR only uploads a bounded page image, not an entire book. A cloud AI request may include selected text or a small image. Inform users before they use these features. The existing local API remains available only for your trusted local installation.

## 4. Deploy frontend
Push the source to GitHub (review ignored files and assets first). Cloudflare Pages settings: framework None, Node 22, build `npm run site:build`, output `site-dist`. Set the following public build variables for cloud mode; omit all three for the static-only beta:

```
VITE_API_BASE_URL=https://YOUR_API.onrender.com
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Optional: object-store base as above. Never set a private key or provider secret in `VITE_*`. Check the site origin matches the backend CORS allowlist exactly. Users open `/app/`; prepared books work without sign-in; sign-in is needed for new cloud OCR/AI. Use `/app/study-transfer.html` and the prior transfer guide to import study data from a local origin. Existing browser data does not automatically move between localhost and a hosted site. Native builds are intentionally not synchronized in this release.

## 5. Limits and durable data
Defaults: 30 API requests/user/minute; 300 across the service/minute; 3 concurrent requests; 60 OCR and 30 AI attempts/user/day; 1,000 OCR and 500 AI attempts across the service/month. Request body max 8 MiB, page image 5 MiB, crop 3 MiB, 12 megapixels, AI text 20k characters and output capped at 4,096 tokens. Attempts are reserved before contacting a paid provider. Cached results do not use the paid-attempt quota; all authenticated calls count toward request-rate limits. Limits are request counts, not a guaranteed dollar cap. Use provider-level billing controls too.

`/var/data/cloud_ocr.sqlite3` and `/var/data/cloud_quotas.sqlite3` are private, durable, account-scoped caches and usage counters. AI cache entries expire after 30 days; expired entries are cleared on subsequent writes. Cache results can contain private text. Keep the disk and backups restricted; users can clear their own cloud cache. Deleting cached data does not reset consumption counters. Single-instance SQLite is suitable for this beta; use PostgreSQL/shared rate-limit storage before horizontal scaling. Shared published books are not stored in the database.

Back up the two SQLite files regularly using the SQLite online backup API (`tools/backup_cloud_cache.py`), store copies encrypted and privately offsite, and test restoration. Do not copy live WAL-mode database files directly. Apply a documented retention policy and account deletion procedure before public registration. Protect the edge from unauthenticated abuse, monitor logs/storage and configure alerts; these require host configuration. The enforced baseline CSP blocks plugins and framing; a tighter script/connect CSP needs testing on the deployed reader.

## 6. Release checklist
- Install dependencies, run `npm run verify`, `npm run test:workspace`, `npm run test:cloud` (install backend cloud test requirements first), `npm run site:build` and `npm run site:preview`.
- Test actual PDF rendering offline, playback, drawing, dictionary, Fawaid, Quran and all reader themes on browsers/devices. Confirm existing local data is preserved.
- Test email OTP and allowlist against real Supabase; invalid/absent token 401, disallowed user 403, oversize body 413, quota exceeded 429. Verify no secrets in generated assets.
- Open a licensed prepared book offline; confirm zero cloud calls. Verify new OCR/AI calls with real provider credentials, and cache reuse after restarting the server. Verify separate users cannot access one another's cache. Check backup/restore.
- Perform dependency/security scanning, abuse testing and browser QA; only then consider opening signup. Set exact origins, deployment secrets, SMTP, backups and edge limits first.

## Validation limits
Source tests used synthetic data, mocked paid-provider responses and locally signed JWTs. Actual cloud credentials, SMTP, public hosting and a full production Vite build were not exercised here because the package registry could not be reached. The Chromium screenshots use the real UI markup with illustrative book and vocabulary data, not a live PDF.js document. No public service has been deployed. The local source is preserved, and user-selected drawing colors and book pages are intentionally not recolored. This release is for web only.
