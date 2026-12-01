# Web release candidate QA

- `npm run verify`: PASS, 446 unique HTML IDs; syntax and local loader checks.
- `npm run test:workspace`: PASS, 14 tests (dashboard, prepared book, search, branding and website contracts).
- `npm run test:cloud`: PASS, 7 tests (locally signed JWTs, allowlist, cache ownership and reuse, size caps, atomic quotas, failed upstream attempt counting and fail-closed configuration; simulated upstream services).
- `python tests/test_library_migration.py`: PASS, 3 tests, including 320 historical page maps with no OCR requests.
- `python tests/test_shared_theme.py`: PASS, six themes plus phone layout; matching computed toolbar/dock/dialog/dictionary/Fawaid colors and distinct active controls. Real markup, illustrative content.
- `python tests/test_draw_layout.py`: docked toolbar regression.
- `python tests/test_home_bootstrap.py`: PASS, browser bootstrap, dictionary, revision, notebook and theme with fixture storage; bundled module stubs.
- SQLite backup helper: verified snapshot contents and integrity.

Blocked: actual production Vite dependency installation/build (registry unavailable), deployed browser, real auth/SMTP and paid OCR/AI integrations, real user data migration and external object storage. Test those before enabling public registration. No hosting resources were created. The previous native packaging source is retained, but not updated or tested for this web release. See WEB-PRODUCTION-DEPLOYMENT.md for the deployment checklist and limits.
