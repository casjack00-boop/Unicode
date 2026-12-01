# R3–R6 — Targeted interaction refinement

This batch addresses concrete issues identified after R2, rather than redesigning working pages.

- R3: Browse distinguishes loading, empty results and failed searches; a retry retains search and filters. Listing details distinguish missing listings from temporary failures and offer a reload for the latter.
- R4: Price filters follow the existing API's decimal format, $0–$10,000 range and minimum/maximum ordering. Invalid filters never issue a listing search. Seller rating submissions lock while pending, including the follow-up rating refresh; failure unlocks controls.
- R5: Search results expose `aria-busy`, invalid price fields expose `aria-invalid` and a described error, and retry restores keyboard focus to the search input. Rating feedback and star selection support keyboard users. These are targeted accessibility changes, not a WCAG conformance claim.
- R6: Superseded search requests are aborted and stale responses ignored. Browse and listing details share one page-local session lookup. A confirmed guest skips private saved-item, recent-history and personalised recommendation calls and Browse notification counts. A heart still offers a login link. Session hints are reset on restored pages, never stored persistently, and never authorise a request. Reload after a login or logout in another tab. Server authentication, ownership and consent remain authoritative. Transient session errors are not treated as proof of a guest session.

No production settings, database schemas, API contracts, application dependencies, CSP or service-worker caching rules are changed. The separate optional Python Playwright runner is described in `browser-testing.md`; synthetic API responses are not live authenticated integration tests. Physical-device acceptance and a comprehensive accessibility audit remain outstanding.
