# Production configuration (P6.1)

The original supported production topology is one Node process behind a TLS
reverse proxy on the same trusted host. This is an explicit deployment contract,
not a claim that the application is already deployed. Container or managed
platform proxies that connect over other interfaces require a separately
reviewed trust boundary. Do not bind the Node listener publicly or expose it
through an untrusted local process. Development behaviour remains unchanged.

## Required production environment

Set these values in the deployment secret/environment manager, not in Git.
Never copy the development database URL or console mail settings into production.

| Setting | Requirement |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | Valid TCP port, e.g. `3000` |
| `DATABASE_URL` | Explicit PostgreSQL connection URI with username and database name; use a dedicated application role and verified TLS if remote |
| `UNIMARKET_PUBLIC_ORIGIN` | Canonical HTTPS origin, e.g. `https://market.example` (no trailing slash, path, credentials or query) |
| `UNIMARKET_CODE_SECRET` | 32 random bytes encoded as 64 hex characters; keep stable across restarts |
| `UNIMARKET_MAIL_MODE` | `email` recommended; console is forbidden in production |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Both required if using Gmail |
| `RESEND_API_KEY`, `UNIMARKET_MAIL_FROM` | Both required if using Resend instead of Gmail |
| `UNIMARKET_PROXY_MODE` | `local`; `render` is a public-only staging candidate (see [Render staging](render-staging.md)) |
| `UNIMARKET_UPLOAD_DIR` | Absolute path to an existing writable persistent directory outside the checkout (not an ancestor of the checkout) |

Generate the secret locally using `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
Store the output privately. Configuration checks detect obvious placeholders but
cannot prove randomness, storage persistence, mail deliverability, or remote DB TLS.
Provision storage owned by the application account with access restricted to
that account; do not place it under any web server's static document root.
Do not add production secrets or backup data to Git. Use the provider's supported
certificate verification settings for PostgreSQL; do not disable verification.

## Reverse proxy contract

In `local` proxy mode, the Node server binds to `127.0.0.1`. The proxy must terminate
HTTPS, redirect public HTTP to HTTPS, validate the public host, and overwrite
(not append) inbound forwarding headers. For example, within the correct
HTTPS virtual host of a same-host Nginx deployment:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host market.example;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    client_max_body_size 16m;
}
```

Replace the example host and port. Configure the TLS certificate and HTTP
redirect separately. Reject unknown virtual hosts. This example assumes Nginx
receives connections directly, not via a CDN or another proxy. Never use
`$proxy_add_x_forwarded_for` for this contract. Local processes capable of
connecting to the Node port are within the trust boundary; isolate untrusted
workloads. Express's global `trust proxy` remains disabled. The application
checks the immediate peer, public Host, exact HTTPS marker and single valid IP,
then uses that IP for authentication throttling. Rate limits are per process;
multiple workers or replicas require distributed throttling and a revised
storage design. The proxy also needs its own resource and timeout limits.

## Validation

Follow the [deployment and rollback runbook](deployment-runbook.md) for explicit
production preflight, consistent backups, staging, HTTPS readiness and rollback.
The production health endpoint returns status and database connectivity only;
the development and CI response retains its student count.

- Development: run the existing test suite and HTTP smoke tests unchanged.
- Production: confirm invalid configuration stops startup before database
  migrations/listening, with only the setting name in the error.
- In isolated staging (never switch the working development `.env`): verify TLS,
  secure session cookies, real email delivery, client IP header replacement,
  rejection of direct external Node connections, and durable photo storage.
- Confirm public HTTP redirects to HTTPS and spoofed forwarding headers are
  overwritten by the proxy. Exercise authentication with multiple client IPs.

Production verification must occur on the chosen host; unit tests do not
establish actual proxy behaviour or delivery of verification emails. This patch
does not alter the schema or provision infrastructure.

For the separate Render staging candidate, follow [Render staging](render-staging.md). The local contract remains unchanged.
