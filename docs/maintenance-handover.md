# Technical and maintenance handover

## Application overview

UniMarket is a UT Tyler student capstone marketplace, not an official university
service. The application is a mobile-first PWA using vanilla HTML/CSS/JavaScript,
Express on Node.js and PostgreSQL. No separate frontend build is required.
The supported production contract is a single application process behind a
same-host HTTPS reverse proxy, not an approved multi-instance topology. Render compatibility is a separate [staging candidate](render-staging.md), with hosted functional and proxy acceptance completed on 1 December 2026.

| Layer | Entry points and maintenance responsibility |
| --- | --- |
| Presentation | `public/`: HTML pages, shared styles, client scripts, manifest, service worker and static images. Preserve the 480 px shell and three text sizes. |
| HTTP/application | `server/index.js`: middleware, route mounting, static assets, health and startup. `server/routes/`: auth, marketplace, academic, transactions, messages, profiles, roommates, safety, reputation and support. |
| Identity/security | `server/requireUser.js`, `auth-rules.js`, `auth-throttle.js`, `http-security.js`, `production-config.js`, `mail.js`; preserve verified identity, resource ownership, safe errors and proxy boundary. |
| Persistence | `server/db.js`, `db/setup.sql` and ordered feature SQL; `server/startup.js` registers reviewed incremental migrations. Preserve recorded migration checksums. |
| Uploads | `server/routes/photos.js`, `photo-validation.js`, `photo-storage.js`, `photo-edit.js`; coordinate persistent files with database references. |
| Lifecycle | `server/lifecycle.js`, `periodic-worker.js`, `reservation-expiry.js`, `auth-maintenance.js`; bounded maintenance and graceful shutdown. |
| Quality gates | `test/`, `scripts/`, `.github/workflows/ci.yml`; separate Node, PostgreSQL, audit and browser jobs. |
| Operations | `scripts/deployment-preflight.js`, `scripts/deployment-health.js`, `scripts/recovery.js` and deployment documentation. Recovery script is development-only. |

## Local maintenance (Windows)

For the established stabilisation worktree, use the existing ignored `.env`,
`unimarket_stabilisation` database and localhost:3001. The README explains
fresh installation (its example uses port 3000); never run `db/setup.sql` or
`db/seed.sql` on an existing populated database. Use Node 26.x for alignment
with CI. Stop the local server before a clean dependency reinstall if needed.
Use `npm ci` rather than regenerating the lockfile casually. Never commit
`.env`, cookies, private uploads, database dumps, `.vscode/`, virtual
environments or generated browser reports. `.vscode/` is intentionally untracked
in this worktree, not globally ignored by the repository.

Terminal A: `npm start`; stop normally with Ctrl+C. Terminal B, repository root:

```powershell
npm run check:syntax
npm test
npm run audit:security
.\.venv-browser\Scripts\python.exe -m pip check
.\.venv-browser\Scripts\python.exe scripts/browser-smoke.py
Invoke-RestMethod http://localhost:3001/api/health
```

Run each command only if the preceding one succeeds; PowerShell native commands
need explicit exit-code checks in bulk scripts. Install the pinned Python
requirements and Chromium as described in [browser testing](browser-testing.md)
when preparing a new environment. Do not downgrade Greenlet to 3.5.1 on the
verified Python 3.15.2 environment. The complete browser run uses synthetic
fixtures only; it does not need Terminal A or database access. Window C is the
manual Firefox browser; exercise changed behaviour when a regression or a new
requirement warrants it rather than repeating all past manual checks.

## Operating boundaries

- Production must use the exact validated HTTPS origin, approved proxy topology,
  external persistent upload directory, explicit database URL, private code
  secret and functioning email provider. Never use console mail in production.
- Use the [production configuration](production-configuration.md) and
  [deployment runbook](deployment-runbook.md) as the authoritative procedures
  for preflight, staging, backup, public health and rollback. Do not run
  production probes or change the development environment merely for local QA.
- Fresh database installation and reviewed incremental migrations are different
  operations. Startup registers `roommate-messaging.sql` and `sample-data-fixes.sql`; it is not a general
  schema upgrade mechanism for arbitrary legacy installations. See
  [migration management](database-migrations.md).
- Only an authorised database operator may grant or revoke moderator access.
  Follow [reputation and moderation](reputation.md) and [support](support.md).
  Review access periodically; reports, messages and support records are private.
- Keep authentication rate limits, same-origin checks, CSP and protected route
  guards intact. Investigate a console warning before altering policy.
- For a suspected security or data-loss incident, restrict traffic, preserve
  protected evidence, notify the designated owner and use the runbook for a
  reviewed recovery. Do not post secrets, private records or raw backup files
  in issue trackers or CI logs.

## Proposed operator checklist

Ownership and intervals below are proposed, not assigned or configured. The
repository owner must designate people, escalation paths and service targets.

| Responsibility | Suggested cadence / trigger | Acceptance evidence |
| --- | --- | --- |
| Repository maintainer | Every change | Reviewed diff, four hosted checks, authorised merge |
| Dependency maintainer | Regular review and advisory notification | Reviewed lock/pin updates, tests and security audit |
| Service operator | Continuous after deployment | HTTPS health, errors, restarts, resource and certificate alerts |
| Database/storage operator | Before upgrades and agreed backup schedule | Consistent DB/photo backup, manifest, encrypted off-host copy |
| Recovery owner | Before launch and agreed periodic drill | Isolated restoration, session/code invalidation and documented RPO/RTO |
| Moderation lead | Agreed queue review cadence | Restricted access, audited decisions, retention and escalation policy |
| Release reviewer | Before any public release | Staging evidence, authorised deployment, rollback decision and mobile/accessibility follow-up |

See [database maintenance](database-maintenance.md), [photo uploads](photo-uploads.md),
[local recovery](database-recovery.md) and [CI guidance](continuous-integration.md).

## Release handoff record

Package T closed at `50b6bfc`. Package U's accepted implementation is
`a1f3a9fcbd62720408b81d446de2e066ccaba045` on
`feature/post-merge-stabilisation`. PR #9 was open and unmerged at acceptance.
See the [Render staging record](render-staging.md) for the tested topology and
limitations. Maintainer approval and production rollout remain outstanding. A tracked-source ZIP is
not a database backup and cannot reproduce local accounts or uploaded files.
Keep the private operational data and secrets separately under approved access.

The individual contribution assessment is a separate capstone deliverable;
repository team credit remains in the README. See [release notes](release-notes.md)
for the verified baseline and unresolved release limitations.
