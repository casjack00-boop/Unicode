# Automated browser checks — R7 foundation

The optional Playwright runner reduces repeated manual viewport checks. It is separate from the Node.js regression and PostgreSQL integration suites and does not start the Express application or use a database. Package S adds an independent hosted Chromium job without changing the existing security or database gates.

## Windows (PowerShell)

In the repository root, install the browser test tools in a dedicated Python environment (Python 3.12 is the hosted CI target). Refresh the existing environment when the pinned requirements change. On Windows, Python 3.15.2 with Greenlet 3.5.6 passed all 1,063 checks; Greenlet 3.5.1 caused a native access violation in that environment. The requirements select the Greenlet pin by Python version, retaining 3.5.1 for CI. Other Python versions are not certified by this result.

```powershell
py -3 -m venv .venv-browser
.\.venv-browser\Scripts\python.exe -m pip install --only-binary=:all: -r scripts/browser-requirements.txt
.\.venv-browser\Scripts\python.exe -m pip check
.\.venv-browser\Scripts\python.exe -m playwright install chromium
```

Run the offline layout sweep:

```powershell
.\.venv-browser\Scripts\python.exe scripts/browser-smoke.py --static-only
```

If the virtual environment's Python is already on PATH, `npm run test:browser` is equivalent. An optional `--browser firefox` can be used after installing that Playwright browser separately. Chromium was used for initial validation; Firefox automation is not yet validated.

## Coverage and safety

The layout sweep examines every public HTML page at eight viewport sizes, three text sizes and two themes. Application scripts are removed for this phase, local stylesheets are inlined, and external network requests are blocked. It checks document-level horizontal overflow, not pixel-perfect appearance or every interactive state. A pass does not prove accessibility conformance or physical device compatibility.

The experimental fixture-smoke phase can be run without `--static-only` (or with `npm run test:browser:flows` when Python is on PATH). It runs real client-side JavaScript against a temporary loopback HTTP server serving only public files and synthetic guest API responses. All non-GET mutations are refused, unknown API GETs return 401, service workers are blocked, and the browser is prevented from navigating to or fetching external origins. It does not access the development server, credentials, uploads, account records, or PostgreSQL. The phase covers Browse search and filters, empty results, invalid price ranges, simulated search failure and retry, guest request suppression, populated Browse layout and navigation stacking, appearance persistence and reset, and keyboard skip navigation. At the Package R checkpoint the developer reported all seven flows passing locally. Restricted browser environments may block loopback navigation; that is not a full suite pass.

The runner writes a separate timestamped JSON report and screenshots of failed checks under the ignored `browser-test-results/` directory. A non-zero exit code signals failure. Reports contain synthetic data only; do not treat a static-only pass as a pass of the experimental flows. The browser runner itself does not modify runtime files or the dependency lockfile.

## Hosted regression (Package S)

The fourth CI job, `Browser regression`, uses Ubuntu 24.04 and its explicit
Python 3.12 interpreter, a fresh virtual environment, version-pinned Playwright
and all transitive runtime packages, binary wheels, `pip check`, and the
Chromium revision selected by Playwright. The OS image, Python patch version,
pip version and OS package repository remain runner-managed; this is version
pinning, not a bit-for-bit reproducible build. The job runs both layout and
fixture flows without a database service, Node server, production secrets or
browser caches. Failed checks appear in CI logs; report files are ignored and
remain on the runner, not retained as hosted artifacts. The developer reported the initial hosted browser job passing at Package S
checkpoint `5822b69`. Re-run the complete gate for subsequent release
commits; see [release notes](release-notes.md) for the evidence scope.

Full authenticated end-to-end tests, live API integration through the browser, mobile keyboard behaviour and physical-device acceptance are outside this initial foundation. The existing database isolation rules must be retained when live browser integration is added.
