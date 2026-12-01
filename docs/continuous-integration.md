# Continuous integration (Package Q)

The `UniMarket CI` workflow at `.github/workflows/ci.yml` provides repeatable
regression, integration, dependency and browser checks (extended in Package S). It does not deploy UniMarket,
create pull requests, merge code or change repository settings.

## Workflow architecture

Pushes to any branch, pull requests targeting `main` and manual dispatches
(when the workflow is on the default branch) trigger the workflow. Each job
uses a separate GitHub-hosted Ubuntu 24.04 runner. The first three use Node.js 26.x; the browser job uses Python 3.12. The package
metadata also permits Node 22 and 24; those release lines are not covered by a
CI matrix. Checkout and Node setup are pinned to action commit SHAs, checkout
credentials are not persisted, and workflow permissions are read-only for
repository contents. Superseded runs for the same event and ref are cancelled.

| Job / status check | Steps | Timeout |
| --- | --- | --- |
| Node.js regression | Changed-line whitespace check, `npm ci`, syntax checks, `npm test` | 15 minutes |
| PostgreSQL integration | Disposable PostgreSQL 17 service, fresh setup, rollback-only SQL tests, `npm ci`, supervised live API checks | 20 minutes |
| Dependency security | `npm run audit:security` against the full locked dependency tree | 10 minutes |
| Browser regression | Pinned Python packages, Chromium installation, layout and synthetic interactions | 15 minutes |

The whitespace check compares the pushed range or the pull request base with
the checked-out commit. A manual run or a new-branch push with no previous SHA
checks the last commit (or the initial tree). `npm ci --no-audit --no-fund`
installs the locked dependencies; security auditing is a separate blocking job.
The syntax checker includes tracked and non-ignored untracked JavaScript files.
The PostgreSQL image uses a major-version tag, and Node uses a release-line
selector, so minor and patch releases may change between runs. Review action
pins and runtime compatibility when updating them.

## Disposable PostgreSQL and application environment

The workflow starts `postgres:17-bookworm` as a service container with a
loopback host port. A separate bootstrap administrator uses the container's
local socket to create an unprivileged application role and a fresh database
named `unimarket_ci_<run_id>_<attempt>`. The application role owns this database
but cannot create databases or roles, bypass row-level security, replicate or
act as a superuser. The public fixture credentials in the CI source are solely
for this disposable service; no GitHub secrets, local database credentials,
Gmail credentials or production credentials are necessary.

The environment guard requires explicit hosted Linux CI markers, numeric run
and attempt identifiers, a canonical loopback database URL, development mode,
console email, port 3001 and HTTP origin `http://127.0.0.1:3001`. Uploads are
stored in a new directory beneath `$RUNNER_TEMP/unimarket-ci-<run_id>_<attempt>`.
The guard rejects `.env` files, conflicting PostgreSQL/dotenv settings, known
production mail/proxy settings, code secrets and unsafe upload paths.
These checks prevent accidental targeting, not malicious code from the checkout;
never simulate them on a personal machine or run the job on a self-hosted runner.

The integration job proceeds in this order:

1. `scripts/ci-database.js` verifies the CI configuration and service container ID.
2. Provision a fresh role and database. Refuse to reuse existing objects; no
   database drop or overwrite is performed.
3. Use `psql -X -w -v ON_ERROR_STOP=1` with explicit TCP connection parameters.
   Verify database identity and role privileges in each session before executing
   `db/setup.sql` or `test/database.integration.sql`. `pg_trgm` is required.
4. Verify every public table is empty after installation and again after the
   SQL suite rolls back. Do not load `db/seed.sql`. Sequence counters may advance.
5. Install locked dependencies. `scripts/ci-integration.js` starts the actual
   application as a supervised child. The CI server skips dotenv, verifies the
   connected database and binds to IPv4 loopback. Its IPC readiness message is
   required before HTTP health verification; an unrelated HTTP listener is not
   accepted merely because it responds on the expected port.
6. Execute the following scripts sequentially (32 checks in the Package P baseline):

   | Script | Expected checks |
   | --- | ---: |
   | `smoke-api.js` | 7 |
   | `http-hardening-check.js` | 5 |
   | `auth-limits-check.js` | 4 |
   | `roommate-messaging-check.js` | 6 |
   | `migration-check.js` | 2 |
   | `auth-maintenance-check.js` | 3 |
   | `security-regression-check.js` | 5 |

7. Verify the health endpoint reports zero student accounts and the temporary
   upload directory is empty. This is not a full post-HTTP table audit: startup
   legitimately adds a migration ledger record, and the earlier SQL stage
   verifies all public tables before application startup.
8. Shut down the owned child processes in success and failure paths. Startup
   has a 150-second deadline, each live script has a 120-second deadline, health
   has a 10-second deadline, and graceful termination has a 20-second deadline
   before forced termination with a further five-second deadline. Forced
   termination fails the run. The hosted runner lifecycle discards the service
   and temporary filesystem; the workflow never recovers a personal database.

The recovery utility is intentionally excluded. Use its separate offline
[backup and recovery procedure](database-recovery.md).

## Local development (Windows PowerShell)

Use the intended worktree. Terminal A is the application server; Terminal B
is for Git, npm, PostgreSQL and tests; Window C is Firefox. Routine regression
and dependency checks do not need a running application or database.

In Terminal B, from the repository root:

```powershell
npm run check:syntax
npm test
npm run audit:security
```

Use `npm ci` for a clean install when needed, with the local server stopped
first; it replaces `node_modules`. An existing working installation does not
need to be reinstalled merely to run these checks. Audit severity moderate or
higher blocks CI; low findings are reported. Registry failures also fail the
job. Do not automatically run `npm audit fix --force`.

For local live fixture checks, use only the approved `unimarket_stabilisation`
local database, the known server on localhost:3001 and explicit console mail.
Do not change an existing `.env` to simulate hosted CI. Confirm the instance
and keep unrelated clients away from fixture records. See
[security regression](security-regression.md) for the complete local commands.
Use a new dedicated QA database (not an existing populated database) for fresh
setup and SQL-only checks, following [integration](integration.md). Never run
`db/setup.sql` over an existing database. The Package S browser job runs independently of the database job; see [browser testing](browser-testing.md).

## Diagnosing failures

| Failure | Investigation |
| --- | --- |
| Checkout, runtime or dependency installation | Check pinned actions, Node version, registry availability and lockfile; do not regenerate the lockfile without review. |
| Whitespace or syntax | Inspect the indicated file and line. Preserve SQL migration checksums and intentional line endings. |
| Regression test | Reproduce using `node --test <test-file>` and investigate the assertion; do not suppress it. |
| Service or provisioning | Inspect service health, Docker and `psql` availability, role/database identity and the first failing SQL stage. Do not retry against a personal database. |
| SQL integration | Inspect the first error and rollback evidence; do not seed the service or suppress `ON_ERROR_STOP`. |
| Startup or API test | Inspect startup/migration output, IPC readiness, health and the named integration script. Do not bypass ownership, database or fixture guards. |
| Cleanup or shutdown | Treat residual accounts/files, forced termination and non-zero exit as failures, not successful tests. |
| Dependency audit | Review advisories or registry errors, make reviewed updates if necessary, and repeat the audit. |
| Browser regression | Inspect dependency or Chromium installation errors and named layout/fixture failures. Do not substitute static-only results for the complete job. |

Keep logs free of real account data, credentials, session tokens, verification
codes and private upload files. Do not add production secrets or attach personal
`.env` files to a hosted run. A cancelled run is not a passing run.

## Acceptance and handover

Package Q4–Q5 local evidence (29 November 2026; developer-supplied terminal
output on Windows with Node 26.13.1, npm 11.20.0 and PostgreSQL client 18.6):
314/314 automated tests, 116/116 JavaScript syntax checks, zero npm advisories
(exit 0), and all three workflow job definitions present. The earlier Q3.1 local
run passed all 20 modified live fixture/migration checks. Q3.3 reported a
connected health response with two existing students; graceful restart output
was not supplied. Package P reported all 32 live checks and backup/recovery
passing. These are local results, not GitHub Actions results.

For Package S, validate locally before committing and push only to the agreed
stabilisation branch after approval. Verify all four jobs for that exact commit
in GitHub Actions; record its full SHA, run URL, status and SQL/API/audit/browser
evidence. If any job
fails, correct it on that branch and rerun before declaring hosted acceptance.
The developer reported all three original hosted jobs passing at Package R.
At Package S checkpoint `5822b69`, the developer reported all four hosted
jobs passing, including the first browser gate. The run URL and individual job
logs were not supplied; see [release notes](release-notes.md). Branch
protection enforcement remains separately subject to owner confirmation. Configure required checks only with repository-owner approval, following
[quality gates](ci-quality-gates.md). Do not merge or open a pull request merely
to test CI without team approval.

CI does not establish production readiness. Actual HTTPS and reverse proxy
operation, Gmail delivery, persistent upload storage, production database TLS,
encrypted off-site backups, shared rate limiting across instances, independent
security assessment, browser camera/photo scanning and PWA offline acceptance
remain separate requirements. The workflow does not test production deployment,
recovery, actual email delivery, accessibility or physical-device interactions.
