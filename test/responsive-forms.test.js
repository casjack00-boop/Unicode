const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const read = name => readFileSync(path.join(__dirname, '../public', name), 'utf8');

test('listing editor reserves its actual footer height and retains the existing form association', () => {
  const html = read('post.html');
  const css = read('post.css');
  assert.match(html, /class="app post-editor"/);
  assert.match(html, /type="submit" form="postForm" id="postBtn"/);
  assert.match(css, /\.post-editor\s*\{[^}]*min-height: 100dvh;[^}]*padding-bottom: 0;/);
  assert.match(css, /\.post-editor \.actions\s*\{[^}]*position: sticky;[^}]*transform: none;[^}]*safe-area-inset-bottom/);
  assert.match(css, /@media \(max-height: 500px\)\s*\{\s*\.post-editor \.bar \{ position: static; \}\s*\.post-editor \.actions \{ position: static; \}/);
});

test('compact and enlarged listing forms stack paired fields and keep accessible photo controls', () => {
  const css = read('post.css');
  assert.match(css, /@media \(max-width: 360px\)\s*\{[^}]*\}[^}]*\.post-editor \.two \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /\.post-editor \.thumb button \{ width: 44px; height: 44px;/);
  assert.match(css, /\.post-editor \.chip \{ height: auto; min-height: 44px;/);
  assert.match(read('accessibility.css'), /:root:is\(\[data-text-size="large"\], \[data-text-size="extra"\]\) \.post-editor \.two \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(read('seller-tools.css'), /\.seller-measures \{ grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 85px\), 1fr\)\);/);
});

test('roommate actions can wrap and retain 44px touch targets', () => {
  const css = read('roommates.css');
  assert.match(css, /\.post-toggle, \.chip, \.small-btn \{ height: auto; min-height: 44px;[^}]*white-space: normal;/);
  assert.match(css, /\.form-buttons, \.post-bottom \{ flex-wrap: wrap; \}/);
  assert.match(css, /@media \(max-width: 360px\) \{ \.form \.two \{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /:root:is\(\[data-text-size="large"\], \[data-text-size="extra"\]\) \.form \.two/);
});

test('account panels bound intrinsic widths while preserving side-by-side ratings', () => {
  const tx = read('transactions.css');
  assert.match(tx, /\.tx-card :is\(input:not\(\[type="checkbox"\]\):not\(\[type="radio"\]\), select\) \{ max-width: 100%; \}/);
  assert.match(tx, /\.tx-day-check \{ min-height: 44px; \}/);
  assert.match(tx, /\.tx-day-check input\[type="checkbox"\] \{ flex: none; \}/);
  const profile = read('profile.css');
  assert.match(profile, /\.profile-reputation-grid \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(profile, /\.profile-review-count \{ max-width: 100%; overflow-wrap: anywhere; \}/);
  assert.match(read('settings-layout.css'), /\.settings-disclosure-body > \*, \.settings-disclosure-body form \{ min-width: 0; \}/);
  assert.match(read('moderation-layout.css'), /\.mod-case-list > \*, #account-directory > \*, #account-actions > \* \{ min-width: 0; \}/);
});

test('browse filters retain usable targets and short enlarged conversations keep history bounded', () => {
  assert.match(read('browse.css'), /\.filter-grid :is\(input, select, button\) \{ min-height: 44px; min-width: 0; \}/);
  assert.match(read('accessibility.css'), /@media \(max-height: 500px\) \{\s*:root:is\(\[data-text-size="large"\], \[data-text-size="extra"\]\) \.chat-mode #message-history \{ max-height: 35vh; max-height: 35dvh; \}/);
});
