# Bulk CV analysis

Open **Admin → Bulk CV Analysis** at /admin/pilot. Upload a ZIP or select individual PDF and DOCX files. Add the company, job title and description. The batch stays separate from jobs and registered users. No application or invitation emails are sent.

The admin list shows progress and failed files. Open review to see details. Share the link and password separately. Both posted jobs and imports use /applicants.html in direct mode. Previous /pilot/<uuid> links redirect there. Open Hirly Pilot using the existing PIN prompt to access the same /ai.html analysis workspace. Imported records support stage changes without email, profile navigation or interview invitations. The analysis source is fixed to CV Only. A reviewer sees ranked results, evidence, strengths, weaknesses, interview questions and original files. The worker reads email, phone, city and profession from the opening CV text. It fills in earlier batches locally without sending a new scoring request. Missing or ambiguous fields may remain blank. Names are inferred from the first line or fall back to filenames. Check the original before contacting anyone.

## Deployment

- The startup schema initializer applies supabase/migrations/pilot_batches.sql. On managed databases, apply the same idempotent SQL with the schema owner before rollout. Verify the server role can access the new tables with row security enabled. Do not grant browser roles access.
- Configure DEEPSEEK_API_KEY and a persistent, high-entropy DIRECT_ACCESS_SECRET of at least 32 bytes. Keep the existing secret to preserve password retrieval. Use HTTPS and production secure cookies. Password attempt limits are per server process. Use a shared limiter when running multiple instances.
- Original files are stored as PostgreSQL bytea, never under public paths. Check database capacity, backup protection and retention before importing personal data. CV text and job context are sent to DeepSeek. Expiry stops access. Delete a batch to remove the live records and files. Deletion cannot recall downloads, backups or requests already sent to the provider.
- Each server processes one file at a time. Abandoned work is eligible for recovery after 15 minutes. A reattempt may incur provider charges. No OCR or malware scanning is included. Use text-based documents from trusted sources.
- New passwords expire after 30 days. Existing posted-job passwords keep their previous validity until updated. Old unversioned sessions require a new login. Rotating, disabling or setting an expiry invalidates grants on the next request. An unlocked browser session lasts up to six hours. Open review requires a verified batch password even for admins. Share becomes available after the initial queue finishes with at least one successful evaluation. A previously unlocked session remains valid until expiry or revocation.
- Upload limits are 100 entries, 50 MB per HTTP request, 80 MB expanded, 8 MB per document, 50 PDF pages and 4 MB of DOCX body XML. Duplicate detection compares bytes within each batch.

## Integration test

In PowerShell, install the optional in-memory PostgreSQL test dependency locally and run the suite with Playwright Chromium available.

    npm install --prefix tmp/pilot-check --ignore-scripts --no-audit --no-fund @electric-sql/pglite
    $env:NODE_PATH = (Resolve-Path tmp/pilot-check/node_modules).Path
    node --test tests/*.test.js

The integration test uses synthetic PDF and DOCX documents and a simulated scoring response. Without PGlite the database/browser test is skipped.

## Retention

There is no automatic deletion by default. An admin can schedule permanent deletion of an entire batch in 1–365 days or cancel before the deadline. This includes later uploads. Review access stops at the deadline. The worker removes due batches on its next cleanup cycle. Keep the worker running and monitor queue delays.
