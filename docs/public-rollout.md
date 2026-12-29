# Hirly public site rollout

## Local verification

Use Node 24 and install the committed lockfile with npm ci. Install Chromium with npx playwright install chromium, then run npm test. The public tests serve the actual templates on loopback with fixture data, block third-party resources and submit no emails. The database tests use PGlite. Optional HIRLY_PREVIEW=1 writes local screenshots under tmp. The committed WebP sizes can be regenerated with npm run images:public.

## First CI rollout

1. Confirm the existing Render service points to Adam044/Hirly on main. Check whether it syncs render.yaml. For a manually configured service, apply the equivalent settings in Render. Keep automatic deployment off during the initial rollout until the migration and backup checks below are complete.
2. Open a pull request from a release branch. Inspect both Hirly checks jobs on GitHub. The test job runs the Node and Chromium suite. The docker job builds the production image and checks its entry points without live credentials. Require both checks and pull requests on main in repository rules where available.
3. After staging verification, merge and confirm both jobs pass on the main commit. Verify Render uses After CI Checks Pass for subsequent automatic releases. Match the deployed commit to GitHub and check both endpoints.
4. Run Hirly uptime manually in GitHub Actions after /ready is live. Set the repository Actions variable HIRLY_UPTIME_ENABLED to true to request checks every 15 minutes. The workflow retries once and reports a failed run on repeated failure. Confirm Actions failure notifications reach the operator. This uses runner minutes and does not provide dedicated paging.

## Before releasing

- Review the Arabic and English privacy text, AI provider terms and retention arrangements. The public demo uses fictional records. The contact form requests a demo without sending CVs.
- Verify a recent database backup and restore in a separate environment. Keep the current DIRECT_ACCESS_SECRET and SESSION_SECRET stable. Test against staging with its own credentials.
- The Render blueprint targets a Git-backed Docker service and waits for CI. Confirm the linked service uses this blueprint. The pre-deploy script expects the existing Hirly jobs table and a role with migration permissions. It adds Pilot columns and tables without rotating credentials. The normal schema initializer still runs on startup.
- Set BASE_URL to the canonical public origin. PG_POOL_MAX defaults to 30 per process. Budget connections across replicas and background tasks. Run internal scheduled jobs in only one instance or configure the existing external scheduler. Serial sequence repair is opt-in through REPAIR_SEQUENCES_ON_START and should only be used following an import with writes paused.
- Verify /health and /ready after rollout. The first reports process availability. The second requires successful initialization and a query against the jobs and Pilot schema. Set BASE_URL for the deployed host and run npm run health or npm run monitor. These scripts report status to the terminal. External paging is not configured.
- Smoke-test /, /jobs, /talent, /pilot, /for-companies, /signup?type=employer, /contact?topic=pilot and /privacy. Check outgoing demo email with a controlled test recipient. Verify the public counters against the database after the five-minute cache expires.
- New CV batches have no deletion date by default. The admin can explicitly schedule or cancel deletion. Verify the worker and retention policy before importing live CVs. Link expiration and file deletion are independent.
- If startup fails, keep the last healthy revision serving traffic and inspect migration and initialization logs. Avoid removing additive columns or changing secrets during rollback.
