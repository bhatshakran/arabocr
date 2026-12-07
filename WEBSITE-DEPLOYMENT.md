# Mutalaah website — local preview and public beta

This source is based on `mutalaah-web-library-migration.zip`, not the user's unshared local variant. The website is a static marketing site plus the actual existing Vite reader. No rewrite in Next.js is required. Desktop and mobile build configurations were left unchanged.

## 1. Preview the design immediately

Install Node.js 22 or newer. From this project's root:

```sh
npm run site:design
```

Open `http://127.0.0.1:4173/`. This command requires no npm dependencies; it previews the homepage, downloads page, privacy page, and interactive illustration. The illustration has three selectable Arabic words, a preview-only save button and a simulated playback timeline (no audio). The reader link shows a clear build-required page until the real app is built. Stop this preview with Ctrl+C.

## 2. Build the complete website and reader

```sh
npm install
npm run site:test
npm run site:build
npm run site:preview
```

Open `http://127.0.0.1:4173/`. Select **Open web app**. The real reader is served at `/app/`, on the same origin as the product website. It includes the existing prepared-library sample, personal library, reader, vocabulary, audio/subtitles, drawing and study-data transfer tools.

`site:build` stages the marketing site, prepares the reader's matched local PDF.js worker, decoder resources and fonts, builds the Vite reader with a public-only mode into `app/`, generates its offline precache manifest, validates the output and writes `site-dist/`. It does not overwrite the normal `dist/` output. Do not upload the source root, backend folder, `.env`, credentials, or SQLite database as static assets.

The public reader's own service worker is scoped to `/app/`. After an initial successful load/cache and after a prepared book download, reopening `/app/` can work offline, subject to browser storage, browser support, and the original reader's limitations. The marketing homepage itself is not installed as a separate offline app. Save a bookmark directly to `/app/` for offline study.

## 3. Deploy for free with Cloudflare Pages (recommended for the first beta)

1. Create a Git repository for this project. Review files for secrets and private/copyrighted books before pushing. Do not add your personal cache or service-account JSON files. Keep a local backup.
2. Open the Cloudflare dashboard, Workers & Pages → Create application → Pages → Import an existing Git repository.
3. Choose your repository. Framework preset: None (custom static build).
4. Use these settings:

| Setting | Value |
|---|---|
| Production branch | main (or your chosen release branch) |
| Root directory | project root containing package.json |
| Node version | 22 (`NODE_VERSION=22`, `.node-version` also supplied) |
| Build command | `npm run site:build` |
| Build output directory | `site-dist` |
| Environment secrets | None required for this static build |

The host installs npm dependencies before running the build. Do not set a shared cloud OCR or AI key as a `VITE_` variable. A free `pages.dev` URL is supplied if deployment succeeds. Add a custom domain later if desired; domain registration is separate. Verify the first deployed build using the checklist below.

Cloudflare Pages permits up to 25 MiB per individual static asset and 20,000 files on its free plan, as of Dec 1, 2026. The build enforces these limits. The existing prepared-pack catalogue uses strict same-origin paths: keep each published pack within the static-asset limit in this release. Supporting larger externally hosted packs needs a controlled catalogue/download extension (e.g., object storage, approved origins, checksums and CORS). Do not simply bypass the check. See https://developers.cloudflare.com/pages/platform/limits/ and https://developers.cloudflare.com/pages/configuration/build-configuration/.

Alternative: build locally and upload **only `site-dist/`** using the Pages direct-upload workflow. You can use Git integration instead for automatic subsequent deployments.

## 4. Vercel alternative

Import the same repository on Vercel. `vercel.json` sets the custom build and output directory. Use Node 22, `npm install`, `npm run site:build`, `site-dist`. Do not choose a Next.js preset. Vercel's free Hobby plan is limited to personal, non-commercial use; verify terms before a public commercial product. https://vercel.com/docs/plans/hobby

## 5. Public beta vs local edition

| Feature | Public static website | Existing local app |
|---|---|---|
| Open PDFs | Browser PDF.js | Browser PDF.js / local Python renderer |
| Video, audio and SRT | Local media playback | Existing behavior |
| Prepared books | Local cached maps; no repeated page OCR | Existing behavior |
| Included prepared definitions | Offline, where included | Existing behavior |
| Drawings, notes, bookmarks | Browser-local | Existing behavior |
| Digital PDF word lookup | Embedded text layer | Existing behavior |
| New scanned PDF OCR | Optional legacy browser OCR; model/language resources may require connectivity and quality is limited | Existing cloud/local OCR providers |
| Shared cloud OCR, AI proxy and Nuqta | Disabled | Local configured backend |
| Personal-key AI | Existing optional browser integration; user must intentionally supply their own key | Existing behavior |
| Quran API features and online dictionary | Connectivity as required | Existing behavior |
| Private SQLite publisher/cache | Not deployed | Kept on your computer |

The public guard prevents `/api/` calls and whole-document server PDF rendering, ignores stale local backend configuration, hides server-only OCR controls, and preserves prepared-map selection. It does not disable intentional external online features. In-app personal-key usage is optional and the key is held in browser session storage; for a future production product replace this with a secured server-side integration. Use no shared/admin credential in a browser. The branding remains Mutalaah AI; the privacy page explains the external processing and personal-key behavior. The public build is a beta, not a full hosted replacement for the local cloud OCR pipeline.

The existing Python app is not appropriate to expose to the internet as-is. It assumes a local trusted environment. For shared cloud processing later: introduce authentication, per-user authorization, hard usage limits, request and size limits, provider secrets on the server, durable cache storage and logging/abuse protection. Render has a free Python service for testing but its free filesystem is ephemeral and it sleeps on idle, so do not migrate the only copy of your OCR cache there. https://render.com/docs/free

## 6. Publish prepared books without new OCR

Use the existing `tools/migrate_ocr_cache.py` and `tools/book_publisher.py` on your machine. See `WEB-LIBRARY-SETUP.md`. Keep your original cache local. Export fully scanned books using the original PDFs; publish only books that you have the right to redistribute. The starter catalogue contains an original two-page practice demo, not your actual study books.

When publishing, the tool updates `web/public/library/catalogue.json` and writes the checksummed pack and cover. Rebuild/redeploy the website. Visitors see the book in the library, and can download it with the prepared word maps. Only included vocabulary definitions are available offline.

## 7. Transfer your existing study data

The new domain is a different browser origin from your old localhost port. The site will not automatically see your old IndexedDB or localStorage. Export from the old application using `study-transfer.html`, import via `/app/study-transfer.html` on the new site, and import `.mutalaah` prepared book packs to bring OCR maps. Reattach media that was not stored. Keep the old app/database until you have verified everything. Do not expose your historical private database to all users.

## 8. Enable native downloads later

`site/downloads/releases.json` is intentionally empty. The download page will show unavailable states until release links are supplied. When a tested, signed installer or official store listing is available, use this schema (illustration only; do not deploy example domains):

```json
{
  "schemaVersion": 1,
  "releases": {
    "windows": {
      "available": true,
      "version": "0.3.0",
      "size": "85 MB",
      "url": "https://your-release-host.example/Mutalaah-Setup.exe"
    }
  }
}
```

Other keys: `macos`, `android`, `ios`. Only HTTPS URLs (or same-origin HTTP in local preview) are accepted. Store large installers separately, e.g. release hosting, not in the static Pages assets. Rebuild and publish. Check signatures and test installers separately; the website does not verify native signing.

## 9. First-deploy checklist

- Homepage, downloads, privacy and `/app/` all return HTTP 200, including a direct reload of `/app/`.
- Click Open web app; it opens the real reader, not the marketing preview.
- Open a personal PDF. Confirm local PDF.js module, matching worker and decoder assets return 200, not an HTML fallback.
- Download the original sample in Mutalaah Library. Tap its words and check included vocabulary; confirm zero server OCR calls.
- Import a private prepared pack and check corrections. Test zoom, reading, playback, drawing and Tashkeel on a phone.
- After offline caching completes, disconnect internet and reload `/app/`; reopen the downloaded prepared book.
- Verify no shared keys, private PDFs, personal cache databases or publisher controls were deployed.
- Export and restore a small study backup before asking other users to migrate.

## Validation in this environment

Marketing pages and CSS were rendered and interaction-tested in Chromium using isolated DOM/CSS/JS injection at 1440×1000, 768×1024 and 390×844. The preview HTTP server separately served all marketing routes. Node tests validate route/link targets, no fake releases, public-mode API guard, and the existing prepared-book reader/cache bypass. Existing project syntax checks pass. Native builds were not run or modified.

A real npm registry install failed with DNS resolution (`EAI_AGAIN`), so the Vite production reader build, actual browser navigation through the built reader, service-worker offline load, and hosted deployment are not verified here. The full source and build scripts are provided; perform the first-deploy checklist before releasing. No real public site, DNS record, or hosting account was created.
