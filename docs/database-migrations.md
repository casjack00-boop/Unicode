# Startup migration management

A fresh database still requires `psql -X -v ON_ERROR_STOP=1 -f db/setup.sql`.
Do not run setup against an existing installation. Startup does not install the
full application schema. The legacy setup scripts have their own transaction
boundaries; the full fresh installation is not yet one atomic operation.

Startup records the reviewed incremental migrations `roommate-messaging.sql` and
`sample-data-fixes.sql` in `public.unimarket_schema_migrations`. Their repeat-safe SQL is executed once
when the ledger is adopted, including for databases already upgraded manually.
The migration and ledger insertion share a transaction on one connection, with
a transaction-scoped advisory lock to serialise concurrent startup processes.
The ledger checksum uses SHA-256 with CRLF normalised to LF. Never edit recorded
migration files or delete ledger rows to bypass a checksum mismatch. Add a new
transaction-compatible file and register it in the ordered startup list instead.
The older SQL files with explicit BEGIN/COMMIT must not be registered as-is.

Migration lock timeout is 30 seconds; statement timeout is 120 seconds. A failed
migration prevents the HTTP listener from starting. Investigate failure before
retrying. The database role needs permissions to create the ledger and apply the
registered migrations. Back up the database before deploying schema updates.

The pool allows ten connections per process and waits up to five seconds for
connection acquisition. Idle connections time out after 30 seconds. A database
health check failure returns HTTP 503 without exposing raw database details.
For production release checks and compatible rollback, see the
[deployment runbook](deployment-runbook.md). The read-only preflight never
applies migrations or changes ledger rows.

For local verification, start the server and run `node scripts/migration-check.js`
against the isolated `unimarket_stabilisation` database. The check confirms a
recorded migration and unchanged records after concurrent repeated calls. It does
not test concurrent first-time DDL against a new database.
