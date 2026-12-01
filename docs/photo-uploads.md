# Marketplace photo upload security

Only verified listing owners may upload. Existing 3-photo and 5 MiB per-file limits remain. Each new upload must declare JPEG, PNG or WebP and match its actual file signature. The server uses Sharp to decode, validate and re-encode images as WebP (quality 85; longest side at most 2560 pixels, no upscaling). Input dimensions must not exceed 8192 pixels on either side or 25 megapixels in total. Reported multi-page images are rejected. The output is capped at 5 MiB. Camera orientation is applied; embedded metadata is not retained. This does not anonymise information visibly present in a photo.

The process handles at most two simultaneous upload batches (one image decoded at a time per batch). Additional requests receive HTTP 429 and Retry-After. Only generated UUID filenames and re-encoded images are written to the upload directory. If normalisation or database persistence fails, the new batch files are removed on a best-effort basis. Database ownership and capacity checks still run inside the existing transaction.

Previously uploaded photos are served without re-encoding. Existing files, listing removal and retention policy, interrupted processes, disk quotas, and multi-instance upload capacity require separate operational planning. Back up persistent upload storage and do not place it under a publicly served directory. Native Sharp dependencies must be included on the deployment platform; run npm ci with optional dependencies enabled. Run npm test to exercise both policy-level tests and real decoder tests.

For persistent storage provisioning, coordinated database/photo backups and
rollback, see the [deployment runbook](deployment-runbook.md).
