# Database backup and recovery drill

This is an offline, local development recovery procedure for `unimarket_stabilisation`.
It is not a production backup service. Never restore an archive obtained from an
untrusted source: PostgreSQL archives may execute SQL as the restoring role.

## Prerequisites

- Run from the repository root, with the existing development `.env` configured.
- Install PostgreSQL client utilities (`psql`, `pg_dump`, `pg_restore`) and put
  their `bin` directory on PATH. Use tools matching the server major version.
- The local database role needs read privileges for a full dump, visibility of
  other sessions, and permission to create a fresh database for the drill.
- Stop UniMarket gracefully, including every other instance and worker using this
  database. Close pgAdmin and other database clients connected to it. Prevent any
  other process from modifying database records or the upload directory until
  the backup completes. The script checks connections and compares record counts
  and photo references before and after; these checks are not a global write lock.
- For a meaningful photo recovery exercise, keep at least one non-sensitive test
  photograph uploaded through the app before stopping it.

## Backup (PowerShell)

```powershell
Get-Command psql, pg_dump, pg_restore
node scripts/recovery.js backup --offline
```

The script prints the backup directory under `$HOME\UniMarket-backups`. It contains:

- `database.dump`: PostgreSQL custom-format logical database archive.
- `uploads/`: only generated, referenced uploaded photographs, using the same
  `UNIMARKET_UPLOAD_DIR` configuration as the application (default `uploads/`).
- `manifest.json`: SHA-256 hashes, source database identity, creation timestamp,
  selected table counts, and distinct listing photo references.

Missing/corrupt files, unrecognised photo URLs, active database clients, or
changed counts/references prevent publication of the backup. The source data is
not changed. Orphaned uploads are not included. Static `/images/` assets are
provided by the matching application checkout; keep the source revision and
uncommitted patches separately. The manifest is an integrity check, not a digital
signature. Store a trusted copy separately; do not accept modified manifests
or unknown archives. The script does not encrypt backups. Keep them private,
use encrypted storage and an independent off-device copy, and never commit or
upload them to a public repository. They can contain personal data, session
hashes and private messages. Keep secrets and environment configuration in a
separate secure password/secret store, not alongside the dump.

## Isolated restore (PowerShell)

```powershell
node scripts/recovery.js drill "C:\Users\YOURNAME\UniMarket-backups\backup-REPLACE-WITH-ACTUAL-NAME"
```

Use the exact directory printed by backup. The script verifies archive and image
hashes before attempting restoration, creates a randomly named new database
`unimarket_restore_<16 hexadecimal characters>` using `template0`, and restores
without owner or ACL restoration, `--clean`, or `--create`. It never accepts an
existing target database as a restore destination. It copies recovered photos
into a separate `drill-.../uploads` directory and compares their hashes, selected
table counts and photo references. It never changes `.env`, the live upload
directory or the original database. A failed drill can leave a partial isolated
folder or database; inspect it and remove only the identified drill resources.
Do not start an application against a restored database containing old sessions.
The drill tests data recovery, not full application operation. Counts and hashes
are not a full semantic audit of every database row.

Restart the original application only with the existing development `.env` after
the backup. The drill itself can run with the original server stopped or running.
Record the created database name and recovery directory; remove the isolated
resources deliberately after inspection, never using a wildcard or the original
database name. Preserve the backup according to your retention policy.

## Production considerations (before deployment)

Plan a consistent database and object/file-store snapshot during a maintenance
window or use coordinated backup infrastructure. Record compatible application
revision, PostgreSQL version, extensions, roles/ACLs and deployment configuration
separately (this logical dump intentionally does not back up cluster-wide roles
or restore ACLs). For actual recovery, restore into an isolated environment,
revoke all restored login sessions and invalidate restored verification codes
before opening traffic, check security settings, and test the restored app with
its isolated image directory. Reconcile deletion requests with restored data.
Establish encrypted off-site retention, access controls, deletion procedures,
backup schedule, recovery time and recovery point objectives, and regular drills.
This local script does not establish any of those production guarantees.

For the production release backup, staging restore and rollback sequence, see
[deployment and rollback runbook](deployment-runbook.md).
