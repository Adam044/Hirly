# Hirly operations

## Release

Open a pull request to main. GitHub requires both the test and Docker jobs, including for admins. The test job also checks high and critical production dependency advisories. After merging, confirm the main checks, Render deployment SHA and public health endpoints. Use the steps in public-rollout.md for staging, backup and rollback planning.

## Availability

The GitHub Actions uptime workflow checks /health and /ready every 15 minutes when HIRLY_UPTIME_ENABLED is true. It retries once before failing. Scheduled runs can be delayed. Review GitHub Actions notification preferences and Render failure notifications for the operator. Delivery to a particular inbox requires separate verification.

## Admin Overview

Operations refreshes every minute while Overview is visible and on Sync Data. Totals start at deployment and roll over at UTC midnight. Only daily aggregate counts and cost estimates are written to hirly_operations. The table has row level security enabled. Access uses the server role through the authenticated admin endpoint. Connection counts reflect the main application pool on the current instance.

DeepSeek requests include retries and rubric, scoring, job, collection and interview work. Cached scoring results make no new request. The per-call range divides scoring request costs by successful scoring responses, excluding job criteria and unrelated tasks. It is not the total cost of processing a batch. Missing usage is flagged. Low and high estimates use the Flash off-peak and peak token rates from https://api-docs.deepseek.com/quick_start/pricing. Review rates after pricing or model changes. Confirm actual charges with provider billing.

HTTP 5xx responses, failed Pilot processing attempts, queue errors, provider errors and failed job collection runs are counted separately and may overlap. A failed CV that succeeds on retry still counts as one failure. Check Pilot history and job aggregation history for current status. Admin Live View and the server logs receive the first alert per category per minute. These are in-app alerts. External uptime checks cover service availability only.

Live View requires a stored admin session. It refreshes authorization on the ten-second sync. Visitor tracking starts after consent. Visitor map geolocation is disabled unless IP_API_PRO_KEY is configured for the HTTPS IP-API Pro service. Review data sharing and privacy terms before enabling it. No additional subscription is required for the rest of Live View.

## Data recovery

The Supabase Free plan has no managed project backups. Automated backups and a production restore drill remain deferred. A schema export or synthetic recovery test cannot restore production records or Storage files.
