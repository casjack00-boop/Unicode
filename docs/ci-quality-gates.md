# Continuous integration quality gates

The `UniMarket CI` workflow defines four independent jobs. All run on pushes,
all pull requests targeting `main`, and manual runs (once the workflow is on
the default branch). No job deploys the application or merges code.

| Required check name | Job ID | Failure conditions |
| --- | --- | --- |
| Node.js regression | `node-regression` | Whitespace, locked installation, syntax or regression test failure |
| PostgreSQL integration | `postgres-integration` | Provisioning, schema, SQL, API, fixture cleanup or shutdown failure |
| Dependency security | `dependency-security` | Moderate or higher npm vulnerability, registry/audit error or timeout |
| Browser regression | `browser-regression` | Python/browser installation, layout or synthetic interaction failure |

## Dependency security

Run `npm run audit:security` from the repository root in Terminal B
(Development). This audits the locked dependency tree, including production,
development, optional and peer dependencies, using the public npm registry.
It does not install packages or run dependency lifecycle scripts. The regression
and integration jobs still use `npm ci` to verify the actual locked installation.
No npm token, database credentials or email credentials are needed.

Low-severity findings are reported but do not by themselves fail the job.
Moderate, high and critical findings fail the job. An unsuccessful advisory
lookup must not be treated as a clean audit. Investigate findings and review
any dependency updates separately; do not use `npm audit fix --force` as a
routine response. The audit is a known-advisory check, not an independent
security assessment or an exhaustive supply-chain scan. The registry receives
dependency names and versions, not application records or credentials.

## Repository owner configuration (not applied automatically)

After the first successful hosted run and an agreed rollout, an administrator
should review the existing rules for `main` in GitHub Settings > Rules > Rulesets
(or Settings > Branches for classic branch protection). Subject to repository
plan and permissions, configure a rule targeting `main`:

- Require a pull request before merging, with at least one independent approval.
- Require all four status checks listed above; select the GitHub Actions source
  where available. Use the exact contexts shown by GitHub after the first run.
- Require branches to be up to date before merging; dismiss stale approvals on
  new changes and restrict bypasses as appropriate for the team.
- Disallow force pushes and deletion of `main`.

Preserve existing stronger protections. Keep job names unique across workflows.
Do not enable required checks before the workflow is available to the relevant
pull requests and its check contexts are confirmed. Do not enable a merge queue
with this workflow as written: it does not yet handle `merge_group` events.
The workflow has no job-level skip conditions or path filters for pull requests.
Do not add `continue-on-error` or suppress command failures for required gates.
A workflow file alone does not enforce merge restrictions; administrator
configuration is a separate step. Review changes to the workflow itself as
carefully as application code, since branch code can change its own checks.

## Hosted acceptance and subsequent releases

Package S checkpoint `5822b69` has developer-reported success for all four
hosted jobs. The run URL and raw logs were not supplied. For each subsequent
release candidate:

1. Push the reviewed commit to the agreed development branch only.
2. In GitHub Actions, open its `UniMarket CI` run and confirm all four jobs
   finish successfully for that commit. Record the run URL and commit SHA.
3. Inspect the audit output, SQL rollback and live fixture cleanup evidence.
4. Confirm the repository owner has configured the exact required contexts
   before relying on them as merge protection. Verify enforcement using a
   separately authorised test pull request; do not open one during this batch.

References: [npm audit](https://docs.npmjs.com/cli/audit/),
[GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).
