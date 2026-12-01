# Render deployment compatibility — staging acceptance

Do not merge into main or change the live Render service/database for this trial.
Use a separate fork, free web service and disposable PostgreSQL database. This
candidate preserves the existing local TLS proxy mode, startup migration ledger,
HTTP security, secure cookies and authentication checks. It is not a production
release approval.

## Configuration

Build command: `npm ci --omit=dev --include=optional`

Start command: `mkdir -p /opt/render/project/uploads && node server/index.js`

The directory must exist at runtime, not just during the build. Confirm that the
resolved path is writable and outside the actual checkout. Use Render's default
TCP health probe for this initial trial: direct HTTP health probes might not carry
the edge headers required by the boundary. Separately test public HTTPS readiness.

| Setting | Staging value |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `22` (supported runtime; rerun hosted CI on its pinned version as well) |
| `DATABASE_URL` | Isolated database's internal URL |
| `UNIMARKET_PUBLIC_ORIGIN` | Exact staging HTTPS origin, no trailing slash |
| `UNIMARKET_CODE_SECRET` | Fresh random 32-byte hex secret, private and stable |
| `UNIMARKET_PROXY_MODE` | `render` |
| `UNIMARKET_UPLOAD_DIR` | `/opt/render/project/uploads` |
| `UNIMARKET_MAIL_MODE` | `email` |
| `RESEND_API_KEY` | Private staging key |
| `UNIMARKET_MAIL_FROM` | Authorised sender; verified domain for student recipients |

Render provides `RENDER=true` and `PORT`; do not manually spoof these settings.
Leave Gmail credentials unset so the existing mail implementation uses Resend.
Never enable console codes in public production mode. The free tier blocks SMTP.
Generate the secret locally using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
No new application environment variable names are required.

Initialise only the new empty staging DB using the existing setup instructions,
with `pg_trgm` available. Sample seed data is optional for disposable demo DBs;
never seed an existing live database. The upstream `sample-data-fixes.sql` is
registered in the startup ledger alongside the roommate migration. Review the
sample-title-based predicates against actual data before a production rollout.

## Required proxy acceptance

Render mode binds to `0.0.0.0:$PORT`, with the canonical Host and exact HTTPS
marker still mandatory. Express global trust proxy remains disabled. The
candidate uses a valid single `CF-Connecting-IP` as the client identity and
requires its membership in a bounded, valid `X-Forwarded-For` chain. The hosted
diagnostic observed three addresses with the edge client at index zero, not
the suffix. Membership is a consistency check only; it does not authenticate
the header. Public Cloudflare ingress rejects caller-supplied CF-Connecting-IP
and free Render web services cannot receive private-network requests. Invalid
or inconsistent headers fail closed with 403. Hosted verification passed for the tested public ingress cases on one client network; other topologies remain unverified. Do not use on a topology with direct untrusted access, including a paid
service with accessible private ingress, without a separately reviewed boundary.

On the isolated service, verify actual edge header replacement/append semantics
using a temporary restricted diagnostic (not a production endpoint), including
requests with forged XFF, CF-Connecting-IP, and X-Forwarded-Proto values, and
check from separate client networks. Establish that the accepted address cannot
be changed by caller headers, then remove the diagnostic. If the actual Render
chain differs, stop and revise the boundary based on observed topology; do not
simply bypass checks. Confirm HTTP redirects to HTTPS, production cookies are
Secure/HttpOnly, invalid host/forwarding requests are rejected, and auth source
and global throttling remain effective. Run the public health probe
from an environment without production secrets (PowerShell example):

```powershell
$env:UNIMARKET_PUBLIC_ORIGIN = "https://YOUR-STAGING-SERVICE.onrender.com"
node scripts/deployment-health.js
Remove-Item Env:UNIMARKET_PUBLIC_ORIGIN
```

## Storage and release gates

The directory above is temporary staging storage. Free Render files disappear
on restart, redeploy or idle spin-down; database rows can survive without their
referenced images. Do not call this production-ready. Select durable object
storage or a persistent disk with owner approval, validate compatibility with
the existing photo URLs, and test restart/redeploy retrieval before release.

Hosted application functionality has been verified using restricted synthetic
accounts as described below. Real email delivery and durable upload storage
remain release prerequisites. Revalidate the proposed merge candidate if the
base changes. Obtain maintainer approval after the submission deadline before
any merge to main.

References: https://render.com/docs/web-services, https://render.com/docs/free,
https://render.com/docs/health-checks, https://render.com/docs/environment-variables,
https://render.com/articles/how-to-proxy-analytics-through-your-own-domain,
https://render.com/articles/host-pocketbase-on-render,
https://render.com/docs/private-network.

## Acceptance record — 1 December 2026

- Independent fork: `SearScallops/Unimarket`, branch `render-staging`.
- Isolated free Render web service and PostgreSQL database; no production data used in this trial.
- Public HTTPS health/security headers and seven API smoke checks passed on the corrected baseline `4097a67`.
- A temporary, password-restricted staging-only harness at `3b5a148` permitted two synthetic accounts to receive codes through private service logs. Normal code validation remained active. Hosted access and proxy probes passed 10/10; functional acceptance was reported 15/15, including Browse/photos, posting and editing, marketplace and roommate messaging, logout and protected-route enforcement. The tests did not establish mailbox ownership or simultaneous real-time delivery.
- The harness and its diagnostic endpoint were removed by `6dd8137`, whose source tree matched `4097a67`. Restored email-mode deployment was reported successful. Temporary staging variables were removed. None of the harness changes entered the release branch.
- Permanent correction integrated at `a1f3a9f`; Node tests 392/392, syntax 134/134, zero npm audit vulnerabilities and all eight GitHub CI checks (four on push, four on pull request) passed. PR #9 remained open.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| HTTP 403: Invalid secure proxy request | Check canonical HTTPS origin, Render mode and actual ingress header semantics. Do not disable the boundary or enable global trust proxy. |
| Invalid configuration: email delivery | Production requires email mode and complete authorised provider settings. Console modes are not supported by the release source. |
| Resend HTTP 403 on the testing domain | The default testing sender only permits delivery to the account's authorised test recipient. Use an authorised sender on a verified domain for ordinary student recipients. Do not bypass code validation. |
| Verification screen does not appear after provider failure | Failed issuance must not advance to code entry. Resolve the delivery restriction; do not treat a failed issuance as an active code. |
| Upload directory validation fails | Ensure the start command creates an existing, writable directory outside the checkout and public tree. |
| Photos disappear after restart or deploy | Free service storage is ephemeral. Use approved durable storage before production rollout; database records alone cannot restore image bytes. |
| Startup migration fails | Inspect the safe stage/error identifier and migration ledger; never modify a recorded migration or rerun fresh setup on populated data. |

Second-network proxy validation, independent production email delivery, durable
photo retrieval after restart, and production-specific operational approval
remain outstanding. The acceptance evidence is developer-supplied terminal
output, manual reports and a GitHub Checks screenshot, not a formal security audit.
Keep credentials out of screenshots, logs, Git and handover documents; rotate
any exposed secrets before further use.
