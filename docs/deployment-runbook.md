# Deployment and rollback runbook — Package S

Status: release preparation, not a deployed service. This runbook assumes the
existing single Node process and same-host HTTPS proxy contract. No hosting
provider, domain, retention policy or production credentials have been selected for that contract. For the separate Render staging candidate see [Render staging](render-staging.md).
Do not substitute the development database, `.env`, upload folder or test mail
mode. Obtain owner approval before provisioning, deployment or restoration.

## 1. Release prerequisites and environment

- Record the approved Git SHA, previous working SHA, Node/npm and PostgreSQL
  versions, migration ledger, host configuration and rollback decision owner.
  Use a clean, immutable release checkout with the committed lockfile. Pin an
  approved supported Node version; CI currently exercises Node 26.x.
- Pass Node regression, syntax, PostgreSQL integration, dependency audit and
  the complete browser job on the candidate SHA. Check the exact hosted
  contexts; see [CI gates](ci-quality-gates.md). Keep deployment credentials
  out of CI, browser fixtures and Git. Do not leave a development `.env` in
  the production release checkout.
- Install `npm ci --omit=dev --include=optional --no-audit --no-fund` on the
  target platform. Sharp needs its native platform dependencies; Quagga's
  bundled asset must be available. Do not reuse Windows node_modules on Linux.
- Use a dedicated non-root OS account, a dedicated PostgreSQL role with the
  required application and migration privileges (not a superuser), a private
  environment/secret manager and a persistent upload directory outside the
  checkout and any proxy document root. See [production configuration](production-configuration.md).
  Restrict network access to PostgreSQL and verify remote TLS certificates and
  hostname using the provider's supported settings. Never set
  `NODE_TLS_REJECT_UNAUTHORIZED=0` or disable database certificate verification.
- Provision an HTTPS certificate and renewal monitoring. Bind Node only to
  IPv4 loopback; accept public traffic only via the same-host reverse proxy.
  Configure exact Host, overwritten X-Forwarded-For and X-Forwarded-Proto,
  resource limits and HTTP-to-HTTPS redirects as documented. Keep untrusted
  local workloads out of the trust boundary. No CDN or multi-instance topology
  is approved by this runbook.

## 2. Preflight (run on the selected host under the service account)

Inject the exact production environment used by the service manager; these
commands deliberately do not load `.env`. Run separately and stop on nonzero
exit status. The first command needs installed dependencies and an existing
upload directory; the second also connects to the explicitly configured DB.

```sh
node scripts/deployment-preflight.js --config-only
node scripts/deployment-preflight.js --database
```

The configuration check reuses startup validation, loads Sharp and verifies
local assets. The database check uses a read-only transaction with timeouts,
checks required tables and SELECT privileges, and compares existing migration
ledger entries to the candidate's registered checksums. A missing ledger or
missing registered entry is reported as pending, never automatically created
by preflight. An unknown or altered entry blocks preflight; do not delete ledger
rows. These checks do not prove write privileges, complete schema/column or
constraint compatibility, database TLS verification, email delivery, disk
persistence, or proxy correctness. Test these in isolated staging first.

For a **new, empty** production database only, provision the application role
and execute `db/setup.sql` with `psql -X -v ON_ERROR_STOP=1 -f db/setup.sql`
using securely configured connection settings for that target. Never run
`db/seed.sql` in production. If setup fails, inspect and recreate only the
confirmed new empty installation target; do not retry against populated data.
Existing installations must not run setup: use only reviewed incremental
migrations after checking their compatibility and backing up the data.
See [migration management](database-migrations.md).

## 3. Consistent backup and staging recovery gate

Before any upgrade, migration or destructive maintenance, record the current
revision and stop or fence every application, maintenance worker and other
writer to both the database and upload directory. Drain existing requests;
keep public traffic in maintenance mode. A logical dump and a file copy made
while writes continue are not guaranteed to describe the same state.

- With a securely configured, authorised backup role, capture a PostgreSQL
  custom-format dump (`pg_dump --format=custom --file=database.dump` using
  provider-approved connection settings) and the entire persistent upload
  directory as one offline recovery set. Use an access-restricted destination
  outside the web root, not the working tree. Preserve source SHA, server and
  tool versions, necessary role/grant/extension definitions, upload ownership,
  timestamp and a SHA-256 manifest for dump and files. Store secrets separately.
- Confirm successful tool exit, inspect `pg_restore --list database.dump`,
  verify file inventory/hashes and compare database photo references with
  the archived upload filenames and matching source static images. Do not
  remove orphan files automatically; investigate unreferenced and missing
  files with retention and deletion requirements in mind.
- Encrypt backups at rest and in transit, maintain a separate off-host copy,
  restrict access and define approved retention, RPO, RTO and alerting. Record
  ownership of scheduled backup jobs and restoration drills. A hash manifest
  is not a signature; protect it and accept only trusted backup sources.
- Restore into a new isolated database and independent upload directory, never
  over the active database. Verify the backup manifest, restore with error-stop
  behaviour and reviewed role/grant mapping, confirm representative records,
  constraints, migration ledger and every referenced upload. Revoke restored
  sessions and invalidate restored verification codes before allowing any users
  or mail delivery. Reconcile deletion requests, keep staging inaccessible to
  the public and use separate credentials and a designated staging mail provider
  or controlled test inbox; production mode does not allow console mail. Only promote after
  explicit approval and a documented recovery drill.

The existing `scripts/recovery.js` intentionally works only with the local
`unimarket_stabilisation` database. Do not remove its target guards to use it in
production. Provider-specific snapshot tooling, backup automation and actual
recovery validation must be established on the chosen infrastructure.

## 4. Deploy and verify in staging, then production only after approval

1. Keep maintenance mode active and confirm a verified, recoverable backup.
   Install the reviewed release in a new checkout; do not overwrite persistent
   uploads. Run both preflight commands. Review pending migration entries.
2. Start `npm start` under the existing service manager with production
   environment and automatic restart policy appropriate to the host. Observe
   migration completion and startup logs; the listener is not opened if
   startup migration fails. Stop and investigate failures instead of looping
   through destructive retries. Graceful stop is required before replacement.
3. From an authorised monitoring machine with the canonical HTTPS origin set
   in `UNIMARKET_PUBLIC_ORIGIN`, run `node scripts/deployment-health.js`.
   This performs a credential-free HTTPS GET without redirects and checks
   HTTP 200, JSON readiness, no-store, HSTS of at least one year and the expected application CSP. It fails
   closed on request errors or unexpected payload. No student counts are
   exposed by production health; development and CI retain their counts.
4. In isolated staging, verify the certificate chain/hostname and renewal,
   public HTTP redirect, rejection of unknown hosts and direct external Node
   connections, replacement of spoofed forwarded headers, secure cookies,
   authentication/email delivery, persistent upload retrieval after restart,
   migration status and clean shutdown. Test with designated staging accounts,
   not real student records. Check browser console and network requests without
   weakening CSP. Verify a controlled database outage returns 503, and recovery
   returns 200. The health probe alone cannot certify these behaviours.
5. Only after staging acceptance and explicit deployment approval, repeat the
   approved release procedure against production and open traffic after health
   and designated smoke checks pass. Record the revision, times, evidence and
   person approving the change. Do not run integration fixtures against it.

## 5. Monitoring and maintenance

Monitor the public HTTPS probe at a host-approved interval (for example 60
seconds); allow at least 15 seconds per request and alert on repeated failures.
The readiness endpoint checks database access to `users`, not every dependency
or background worker. Monitor service restarts, error rates, disk free space and
inode availability, DB connections/locks, mail delivery, certificate expiry,
worker failures and backup freshness independently. Logs must not include
credentials, verification codes, request bodies or private student records.
Document operational ownership, escalation contacts and maintenance windows.
Keep upload storage private; files are served only through the application.
Treat backup retention and orphan-file cleanup as deliberate authorised tasks.

## 6. Rollback decision

- Keep traffic fenced if startup, migration, proxy, auth, storage or health
  fails. Preserve the failed release logs and a protected copy of the current
  data. Do not edit migration checksums or run setup against populated data.
- If the previous release is compatible with the current schema and ledger,
  stop the candidate gracefully, select the recorded previous checkout with
  its locked dependencies, reuse the correct persistent storage and unchanged
  secrets, and rerun the applicable preflight and health checks for that revision before
  reopening traffic (older releases may have a different health response). Obtain
  review for any forward migration; a code rollback is not a schema rollback.
- If incompatible, choose a reviewed forward fix or an authorised isolated
  restore of the matched pre-release database and upload backup. Reconcile any
  post-backup writes, session/code invalidation and deletion requests before
  promotion. Restoration loses subsequent writes unless separately recovered;
  never silently overwrite the live database or mix uploads from another point
  in time. Revalidate staging, record the decision and only then switch traffic.

## Outstanding infrastructure acceptance

Production host/domain, actual TLS and proxy verification, real email delivery,
backup scheduling and isolated restore, persistent storage durability, operator
ownership, RPO/RTO, and final deployment approval remain pending. Physical
mobile testing, certified accessibility conformance and comprehensive
fully authenticated browser E2E tests are outside Package S. The fixture suite
never accesses real database records or a running application.
