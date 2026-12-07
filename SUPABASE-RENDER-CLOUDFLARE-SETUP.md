# Mutaala Cloud setup — Supabase Auth + Render API + Cloudflare Pages

This configuration enables cloud OCR and server-side Gemini without putting provider credentials in the browser. Supabase is used for **authentication only**; the current reader's library, notes, bookmarks and study data remain in browser-local storage unless a separate sync feature is built.

## 1. Create the Supabase project

1. Create a Supabase project.
2. Open **Authentication → URL Configuration**. Set the Site URL to your production Cloudflare Pages origin, for example `https://YOUR_PROJECT.pages.dev`. Add the production origin to the allowed redirect URLs as well. If you use a custom domain, add that exact origin too.
3. Open **Authentication → Providers → Email** and enable email sign-in.
4. Disable public user signups. The frontend calls `signInWithOtp` with `shouldCreateUser: false`, so users must already exist in Supabase Auth.
5. Open the **Magic Link** email template and make sure the email includes `{{ .Token }}` (the numeric one-time code). This app displays a code field and calls `verifyOtp({ type: 'email' })`; a template that only uses `{{ .ConfirmationURL }}` sends a link instead of the code this UI expects.
6. Open **Authentication → JWT Signing Keys** and activate an asymmetric signing key. Use **ES256** (recommended) or **RS256**. The Render verifier accepts these algorithms and validates tokens using the project's public JWKS endpoint. It intentionally does not accept the legacy shared-secret `HS256` algorithm.
7. Under **Authentication → Users**, create or invite your account. Open the user record and copy its UUID. The app does not allow self-registration.

No Supabase database tables or service-role key are required for this authentication flow.

## 2. Deploy the cloud API on Render

Create a **Docker Web Service** from the same Git repository:

| Render setting | Value |
|---|---|
| Root Directory | `backend` |
| Runtime | Docker |
| Dockerfile Path | `./Dockerfile.cloud` |
| Health Check Path | `/api/health` |
| Instance count | `1` |
| Persistent disk mount path | `/var/data` |

Attach a persistent disk mounted at `/var/data`. The cloud API stores OCR maps, per-user AI cache and usage counters there. Keep one instance: the current SQLite design is intended for a single service instance. A Render free web service cannot attach a persistent disk; without durable storage, caches and quotas can be lost when the instance is replaced.

Set these **Render environment variables** (do not put them in Cloudflare):

```env
MUTALAAH_AUTH_ISSUER=https://YOUR_PROJECT_REF.supabase.co/auth/v1
MUTALAAH_CORS_ORIGINS=https://YOUR_PROJECT.pages.dev
MUTALAAH_DATA_DIR=/var/data
MUTALAAH_ALLOWED_USER_IDS=YOUR_SUPABASE_USER_UUID
MUTALAAH_REQUESTS_PER_MINUTE=30
MUTALAAH_OCR_PER_USER_DAY=60
MUTALAAH_AI_PER_USER_DAY=30
MUTALAAH_OCR_MONTHLY_LIMIT=1000
MUTALAAH_AI_MONTHLY_LIMIT=500
MUTALAAH_MAX_CONCURRENT=3
MUTALAAH_CLOUD_OCR_PROVIDER=google_vision
CAPTIONREADER_OCR_MONTHLY_PAGE_LIMIT=1000
GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/vision.json
GEMINI_API_KEY=YOUR_GEMINI_API_KEY
llm_model=gemini-3.5-flash-lite
```

- Replace the project reference, Pages origin and user UUID with your real values.
- `MUTALAAH_ALLOWED_USER_IDS` is mandatory. Add additional user UUIDs separated by commas only when you deliberately invite more users.
- If you use a custom website domain, add its exact origin to `MUTALAAH_CORS_ORIGINS`, comma-separated with the `pages.dev` origin. Do not use `*`.
- In Render **Environment → Secret Files**, upload the Google service-account JSON at `/etc/secrets/vision.json`. If you choose a different filename/path, update `GOOGLE_APPLICATION_CREDENTIALS` to match exactly.
- Keep `GEMINI_API_KEY` in Render's environment only. Never expose it as a `VITE_*` variable.
- Do not set `MUTALAAH_ALLOW_ALL_AUTHENTICATED`; this release requires an explicit UUID allowlist.

Deploy the service. Open `https://YOUR-RENDER-SERVICE.onrender.com/api/health`; it should return `{"ok":true}`. A `200` health response does not mean authentication is configured correctly; test the protected endpoints after signing in.

## 3. Configure Cloudflare Pages

Use the Git-integrated **Cloudflare Pages** project (not Workers Builds). Build settings:

| Pages setting | Value |
|---|---|
| Framework preset | None |
| Production branch | `master` (or the release branch you choose) |
| Root directory | `/` (repository root) |
| Build command | `npm run site:build` |
| Build output directory | `site-dist` |
| Node version | `22` |

Under **Settings → Environment variables**, add these three variables to the **Production** build environment:

```env
VITE_API_BASE_URL=https://YOUR-RENDER-SERVICE.onrender.com
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_YOUR_PUBLIC_KEY
```

Use the Supabase project's **publishable** key (`sb_publishable_...`). Do not use a Supabase secret key or service-role key. The publishable key is intended for browser use; authorization is enforced by the signed-in user's JWT and the Render UUID allowlist.

Set the same three variables in the Preview environment only if you want preview deployments to use cloud features. If you do, add each preview origin you use to the Render CORS allowlist. For a private single-user rollout, it is also fine to leave preview cloud variables unset.

Save the variables and trigger a new Pages deployment from `master`. These are build-time `VITE_*` variables: changing them requires a new build/deployment.

## 4. Verify the full flow

1. Visit the deployed site and open `/app/`.
2. Click **Sign in**. Enter the Supabase user email. The app should send a numeric OTP, then accept the code.
3. After login, the frontend calls Render `/api/config` and `/api/ocr/providers/status` with the Supabase access token.
4. In reader settings, check Page OCR. It should report that the Google Vision provider is ready if the Render secret file and permissions are correct.
5. Run a page word map on a non-prepared PDF. It should create a cache under the Render persistent disk.
6. Test a Gemini dictionary lookup. The browser sends the request to Render; Render calls Gemini using `GEMINI_API_KEY`.
7. Sign out and retry a cloud endpoint. It should fail with `401`. A valid Supabase account whose UUID is not in `MUTALAAH_ALLOWED_USER_IDS` should receive `403`.

The following endpoints are intentionally protected by Supabase authentication: `/api/config`, `/api/ocr/providers/status`, `/api/ocr/page-image`, `/api/ocr/reread-image`, `/api/gemini/generate` and `/api/ocr/my-cache`. `/api/health` is public for Render health checks.

## 5. About your existing SQLite OCR database

The `backend-raw` archive contained a local `captionreader_data/ocr_cache.sqlite3` with 331 rows in `page_ocr_cache` and 2 rows in `page_ocr_usage`. I have not modified it and have excluded it from the deployment/update ZIP because it is private local cache data, not an application source file.

The cloud API creates its own separate databases on the Render persistent disk:

- `/var/data/cloud_ocr.sqlite3`
- `/var/data/cloud_quotas.sqlite3`

The cloud cache keys are scoped to the authenticated user and the uploaded page image, so copying the local database straight into the cloud service would not automatically make those entries reusable. Keep your original SQLite file and migration backups private. To serve preprocessed books to website users, publish rights-cleared prepared `.mutalaah` packs through the existing book-publisher workflow instead of uploading the private cache database.

## 6. Security notes

- Supabase is authentication only here; this does not sync the reader's IndexedDB data between devices.
- The browser receives only the Supabase publishable key. Google service-account JSON and the Gemini API key remain on Render.
- The backend limits request size, concurrency, request rates and daily/monthly paid OCR/AI attempts. These limits are safeguards, not a guaranteed provider-billing cap; also configure Google and Gemini billing alerts/quotas.
- Keep the Render persistent disk private and back up its SQLite files using the included backup script and SQLite's online backup API.
- Before inviting other users, test that an unlisted user is denied and review the data-retention and privacy notices for page images and selected text sent to Google providers.
