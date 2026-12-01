# Responsive layout — Package R2

## R2.0 baseline

Firefox Responsive Design Mode acceptance reported 25 of 25 checks passing on the
b478f8d baseline. No functional defects were recorded. In particular, the message
composer remained reachable in compact portrait and landscape viewports. Physical
mobile keyboard and safe-area acceptance are still outstanding.

## R2.1 shared shell

The existing 480px phone-width application shell is retained. The 15 pages using
`browse.css` share a dynamic viewport minimum height with a 100vh fallback.
The three pages with main bottom navigation (Browse, Messages and Profile) use
one 72px navigation height token plus any browser-reported bottom safe-area inset.
The shell and fixed navigation align within asymmetric horizontal safe areas.
Enlarged text retains in-flow navigation and reserves the bottom inset only once.
Conversation mode retains its existing composer layout and hides main navigation.

No viewport-fit=cover opt-in is introduced: browsers continue managing the safe
viewport by default. The inset handling is defensive for environments exposing
non-zero safe-area values, not a claim of full edge-to-edge or physical-device
support. Item details, listing editor and gallery-specific changes remain in
later R2 packages. Landing, login and offline layouts are unchanged.

## R2.1 navigation stacking correction (UX-008)

Firefox acceptance reported all 13 checklist checks passing, but identified
listing hearts painting above the fixed bottom navigation during scrolling.
The navigation now has an explicit stacking level above listing controls and
below accessibility and messaging overlays. Heart interactions remain available
when the card is not covered by navigation. Physical-device testing is pending.

## Acceptance

- Run `node --test test/responsive-shell.test.js`, `npm test`, and
  `npm run check:syntax`.
- In Firefox Responsive Design Mode, check Browse, Messages inbox and Profile at
  320x568, 390x844, 768x1024, 1280x800 and 844x390.
- Check default and enlarged text, light and dark themes, and the last visible
  content above navigation. Check that conversation mode still hides navigation.
- On a physical device, check browser chrome transitions, landscape and installed
  app safe areas where supported. Emulation does not validate actual screen
  cut-outs, system gesture areas or mobile software keyboards.

No API, database, security policy, service worker or dependency changes are
required for this patch.

## R2.2 marketplace grids and discovery

The local R2.0 baseline reported no failures in marketplace or discovery
controls. On the cumulative R2.1 source, headless Chromium layout checks used
Browse, Saved items and academic discovery HTML/CSS with synthetic populated
cards, long titles, prices, expanded Browse filters and mixed photo states.
Eight viewports, three text sizes and two themes produced 144 layout cases;
none showed document-level horizontal overflow or the measured child bounds
violations. Application scripts, live APIs, external fonts and physical-device
interactions were not exercised in this simulation.

Retain the existing two-column Browse grid at default text size and its
single-column enlarged-text mode. Discovery retains its existing single-column
breakpoint at 340px and enlarged-text reflow. Category chips intentionally
scroll horizontally within their own container. No runtime layout changes are
justified by the measured results. Add source-level regression contracts in
`test/responsive-marketplace.test.js`; these do not substitute for browser tests.

Targeted Firefox acceptance: verify the existing Browse cards, horizontal
category scrolling, Saved items and academic discovery at compact and enlarged
text sizes. Use existing records without posting, deleting or clearing data.
Physical-device acceptance remains pending.

## R2.3 listing details and photographs

R2.2 local Firefox acceptance reported 5/5 passing and all 355 automated tests
passed. R2.3 local acceptance reported 14/14 passing and 359 automated tests.
The experimental 50% and 75% appearance modes and compact density styling
were withdrawn at the user's request. Retain 100%, 125% and 150%; previously
stored compact sizes fall back to 100% without resetting other preferences.
Browser zoom remains available.

Item details reserve the actual fixed action bar height, including its border and
bottom safe-area inset. Align the fixed bar with the inset content shell and
layer it above scrolling listing content. Enlarged text keeps the bar in flow.
Keep the 300px portrait photo preview; use a bounded viewport-relative preview
height in short landscape viewports. The full-image dialog accommodates side
insets as well as top/bottom insets and retains a 44px close control. Gallery
logic, image URLs, gestures, and database/API behaviour are unchanged.

Physical-device pinch, rotation, browser chrome and actual safe-area behaviour
remain unverified. Verify the three remaining appearance options and fallback
from a retired preference before closing the rollback.

## R2.4–R2.8 consolidated responsive changes

R2.3 rollback browser acceptance reported 3/3 passing. No further appearance
sizes are added. The remaining responsive work is grouped into one patch;
R3–R7 remain separate release milestones.

- R2.4: short conversation windows use document flow and a bounded scrollable
  message history. Context menus fit the visible viewport (Visual Viewport API
  when present, layout viewport fallback), scroll internally when needed, and
  dismiss when the viewport changes. Existing reply, copy, selection and report
  logic is unchanged. No forced scrolling or assumed keyboard height is added.
- R2.5: the listing editor uses an in-flow sticky submission footer at ordinary
  heights, with static header/footer at short heights and static footer at
  enlarged text sizes. Multiline status feedback occupies its actual document
  height. Narrow and enlarged paired form fields stack. Photo removal targets
  are 44px; form associations, draft behaviour and server validation are unchanged.
- R2.6: roommate form/action rows wrap; native transaction date/time fields and
  nested account panels are bounded. Profile ratings retain two columns. No
  changes to permissions, account actions or availability data are made.
- R2.7: improve selected undersized controls in roommate forms, marketplace
  filters and availability; retain the existing gallery and navigation fixes.
  This is targeted touch-target hardening, not a claim of universal 44px targets
  or complete WCAG conformance.
- R2.8: regression contracts cover menu bounds, form layout, touch dimensions
  and account panel containment. Local Firefox and physical-device acceptance
  are separate from assistant-side simulations.

Assistant-side headless Chromium checks used source HTML/CSS, fallback fonts,
synthetic content and the extracted menu positioning helpers, not a live API:
528 static cases (22 pages, eight viewports, three text sizes, light theme),
60 short/normal conversation cases (five viewports, three text sizes, two
styles and two sender positions), and 336 populated form/account cases (seven
pages, eight viewports, three sizes, two themes). All passed their respective
measured overflow, menu bounds, composer reachability, footer clearance and/or
rating-column checks. These are not full end-to-end tests. Physical keyboard,
actual safe-area and installed PWA device behaviour remain unverified.

### Consolidated acceptance

Run the responsive test files plus related existing tests, then `npm test`,
`npm run check:syntax`, and Git whitespace validation. In Firefox Responsive
Design Mode, check 320x568, 375x667, 390x844, 430x932, 768x1024, 1024x768,
1280x800 and 844x390. Use existing records; do not submit new offers, edit
stored availability, remove photos or listings, discard drafts or perform
moderation actions merely for testing. Use N/A for unavailable records or roles.
Verify short-screen conversations, message menus, listing form clearance,
paired fields, roommate actions, account panels and preserved gallery/navigation
behaviour. For actual software keyboard behaviour use physical Android/iOS
hardware if available; record untested device checks explicitly. No backend,
database, dependency, CSP, service-worker or API changes are included.
