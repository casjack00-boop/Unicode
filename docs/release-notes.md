# UniMarket — Capstone release candidate

## Scope and provenance

Accepted functional baseline: `5822b690a6e8feaa988f64b6a834254b1547b1e2`
(Package S, 29 November 2026, Central Time). Development branch:
`feature/post-merge-stabilisation`. This record summarises the accumulated
capstone release, not a production launch or a new version tag. Package T is
an intended documentation-only handover; its final commit requires separate
acceptance. The repository still uses package version 1.0.0.

## Release highlights

- Verified UT Tyler email accounts; marketplace browsing, category and price
  filters, textbook ISBN lookup and barcode scanning, saved listings, seller
  tools and owner-scoped listing/photo editing.
- Private listing and roommate conversations, replies and contextual controls;
  offers, reservations, weekly availability, meetup confirmation and expiry;
  separate buyer/seller reputation and review histories.
- Academic discovery, textbook requests, saved searches, price alerts,
  notification preferences and optional account-scoped recommendations.
- Reporting, blocking, disputes, support tickets, moderator review and
  suspension; no payment processing or escrow.
- Mobile-first 480 px shell, 100%, 125% and 150% text preferences, themes,
  keyboard/viewport refinements, installation and generic offline fallback.
- Hardened authentication and throttling, private responses, validated upload
  decoding, origin/CSP controls, transactional startup migrations, bounded
  workers, graceful shutdown and production configuration validation.
- Four hosted CI jobs, isolated PostgreSQL fixtures, browser regression and
  deployment preflight, HTTPS health probe, backup and rollback procedures.

## Accepted evidence (Package S)

| Check | Result | Evidence |
| --- | --- | --- |
| Node.js regression | 387/387 | Developer-supplied Windows terminal output |
| JavaScript syntax | 134/134 | Developer-supplied Windows terminal output |
| npm locked dependency audit | Zero vulnerabilities | Developer-supplied audit output at acceptance |
| Browser layout | 1,056/1,056 | Developer-supplied Chromium runner output |
| Browser synthetic interactions | 7/7 | Complete runner total 1,063/1,063 |
| Browser dependency correction | Passed | Python 3.15.2, Greenlet 3.5.6; rerun passed |
| Development health | OK, database connected, two students | Developer-supplied response after restart |
| Package S local acceptance | 12/12 | Developer acceptance report |
| Staging and publication | Passed | 17 files, 535 insertions, 27 deletions; 0 ahead/behind |
| Hosted CI | 4/4 jobs reported passed | Developer acceptance report for 5822b69 |

Local runtime: Windows, Node.js 26.13.1, npm 11.20.0, PostgreSQL client 18.6;
manual browser Firefox and automated Chromium. Hosted CI defines Ubuntu 24.04,
Node 26.x, PostgreSQL 17 and Python 3.12 (separate jobs). Hosted run URL, raw
job logs, physical browser version and independent review are not supplied.
The results are historical evidence for the named revision, not a fresh run
of this document or a guarantee of future success. The npm audit covers
known advisories at the time, not all vulnerabilities or Python packages.

Earlier Package R manual acceptance was reported as 25/25 for R2 and 3/3
for R3–R7. Do not count those checks as new Package T testing. The Package S
Greenlet downgrade initially crashed the Windows Python process; the
version-specific pin restored the complete suite. See [browser testing](browser-testing.md).

## Known limitations and remaining release decisions

| Area | Limitation or outstanding action |
| --- | --- |
| Production | No authorised deployment, host/domain, proxy/TLS, email delivery or infrastructure-specific verification yet. |
| Recovery | Local recovery drill is not production recovery; establish backup retention, encryption, restore drills and operator ownership. |
| Security | No formal penetration test or certification; process-local throttles and upload concurrency are not distributed. No multi-instance approval. |
| Accessibility | No formal accessibility conformance certification or physical mobile-device testing. |
| Browser automation | Layout checks and seven synthetic guest interactions, not comprehensive authenticated end-to-end coverage. Firefox automation, camera/barcode/photo behaviour and PWA offline acceptance still require targeted testing. |
| Browser console | An intermittent earlier Firefox CSP warning was not conclusively identified; investigate with exact console/network evidence rather than relaxing CSP. |
| PWA | Generic offline fallback only; no offline transactions, native-store release or background sync. Install QR is a placeholder until hosting. |
| Data and marketplace | Recommendations are heuristic, legacy reviews may lack listing snapshots, file/database writes are not one atomic transaction, and uploads are not malware scanned. No payment processing, escrow or official university affiliation. |
| CI governance | Workflow jobs are defined and reported passing; required-check enforcement and independent approval remain repository-owner responsibilities. |

## Release gate

Re-run syntax, Node regression, locked npm audit and the complete browser suite
on the Package T candidate. Review tracked/staged changes and excluded local
files, confirm development health without altering existing records, commit
only after acceptance and verify all four hosted jobs on the final commit.
Export the final tracked source and record its SHA-256. Obtain explicit
approval before creating a pull request or merging; rerun required checks
on the proposed merge candidate if the base has changed. Production deployment
requires a separate authorised staging and infrastructure acceptance process.

See [maintenance handover](maintenance-handover.md), [deployment runbook](deployment-runbook.md)
and [CI quality gates](ci-quality-gates.md). Historical package documents remain
useful design evidence, not permission to run old setup commands on live data.

## Package U — Render compatibility (1 December 2026)

Accepted implementation: `a1f3a9fcbd62720408b81d446de2e066ccaba045`.
Upstream main was integrated into the feature branch; the startup orchestration
was preserved, the sample-data fix registered with startup migrations, and
Render binding, proxy validation and external upload configuration implemented.
The multi-hop ingress correction was integrated without the temporary staging
harness. See [Render staging](render-staging.md) for setup and troubleshooting.

| Check | Result |
| --- | --- |
| Final Node regression | 392/392 |
| JavaScript syntax | 134/134 |
| npm locked dependency audit | Zero known vulnerabilities at acceptance |
| GitHub CI on push and pull request | 8/8 checks green for a1f3a9f |
| Hosted HTTPS readiness and security headers | Passed on 4097a67 |
| Hosted API smoke | 7/7 on corrected baseline |
| Restricted staging security | 10/10 on 3b5a148 |
| Hosted manual functional acceptance | 15/15 reported on 3b5a148 |
| Harness removal and restored staging deployment | 6dd8137, reported successful |

The earlier Package S results above remain historical. Package U evidence is
from developer terminal output, manual acceptance reports and the GitHub Checks
screenshot. The restricted staging test did not verify actual email receipt.
Resend testing-domain restrictions and ephemeral file storage remain blockers
for a public production release. PR #9 remains unmerged at acceptance; merge
requires maintainer approval after the 2 December submission deadline.
