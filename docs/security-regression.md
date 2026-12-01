# Package P7: local security regression gate

For local execution, run only on the isolated `unimarket_stabilisation` development database, console mail mode, and server on localhost:3001. Do not expose the test server or allow other clients to interact with the synthetic fixtures. Run from the repository root with the same environment as the server. Do not run on production. Use a supported Node 22, 24 or 26 release and the installed dependencies.

The new `node scripts/security-regression-check.js` check creates two temporary verified students and sessions, confirms their identities against the running server, and uses one synthetic listing and generated PNG images. It checks owner-only metadata writes, cross-origin rejection, file upload ownership, failed replacement integrity, non-active listing restrictions, stale edits, revocation of image URLs, moderation permissions and logout. It cleans up fixture accounts and referenced uploads in a finally block. If interrupted or cleanup fails, inspect only the uniquely tagged `security-qa-` fixture records; do not delete unrelated records. Unreferenced files may require maintenance after crashes.

## CI isolation contract (Package Q3.1)

The five database-connected integration scripts share `scripts/integration-environment.js`. Local runs retain the stabilisation database and fixed localhost:3001 target; the three HTTP fixture checks require explicit console mail. The database-only migration and maintenance checks retain their existing mail-independent local behaviour. Every script checks the connected database name before executing its test queries. CI additionally checks the connected PostgreSQL role.

The CI path requires an explicit `UNIMARKET_INTEGRATION_MODE=ci`, GitHub-hosted Linux runner markers, the current numeric workflow run ID and attempt, `NODE_ENV=development`, console mail, port 3001 and `UNIMARKET_TEST_ORIGIN=http://127.0.0.1:3001`. It accepts only the disposable `unimarket_ci_<run_id>_<attempt>` database on 127.0.0.1:5432 using the test-only `unimarket_ci` role and its fixed public fixture password. This password is not a production or developer credential. It requires an existing non-symlink upload directory at `$RUNNER_TEMP/unimarket-ci-<run_id>_<attempt>/uploads`, outside the checkout. CI rejects `.env` files, PostgreSQL and dotenv overrides, production mail/proxy settings and code secrets. The two HTTP-only scripts retain their existing origin option; the CI orchestrator supplies the approved origin.

The markers are accidental-targeting safeguards, not proof of runner identity against arbitrary code. Actual isolation depends on an ephemeral hosted runner, a disposable PostgreSQL service and a server started by the workflow. Q3.2–Q3.3 provision and execute those components; see [continuous integration](continuous-integration.md). Hosted validation is recorded separately; do not simulate CI by setting these variables on a personal machine. The offline recovery utility remains unchanged.

## Release gate

- `git -c core.whitespace=cr-at-eol diff --check`
- `npm run check:syntax`, `npm test` and `npm run audit:security`
- `node scripts/smoke-api.js`
- `node scripts/http-hardening-check.js`
- `node scripts/auth-limits-check.js`
- `node scripts/roommate-messaging-check.js`
- `node scripts/migration-check.js`
- `node scripts/auth-maintenance-check.js`
- `node scripts/security-regression-check.js`

Set `UNIMARKET_TEST_ORIGIN=http://localhost:3001` for scripts that honour it. Run checks sequentially. The recovery drill has its own offline procedure in database-recovery.md; do not run it while the server is active. Record actual results before committing. No `.env`, uploaded images, cookies, database dumps or recovery artefacts belong in Git.

Production release remains conditional on real email delivery, TLS and proxy configuration, remote database transport and permissions, persistent storage, encrypted independent backups and a recovery exercise. Local tests are not a penetration test or a guarantee of security.
