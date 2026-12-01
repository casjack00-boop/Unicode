const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const read = name => readFileSync(path.join(__dirname, '../public', name), 'utf8');
const browse = read('browse.css');
const discovery = read('discovery.css');
const a11y = read('accessibility.css');

// Source-level layout contracts; actual geometry is checked in browser acceptance.
test('marketplace grids preserve bounded columns and enlarged-text reflow', () => {
  assert.match(browse, /\.grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(browse, /\.listing-tile\s*\{[^}]*min-width:\s*0/);
  assert.match(browse, /\.filter-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(a11y, /:root:is\(\[data-text-size="large"\], \[data-text-size="extra"\]\) \.grid,\s*:root:is\(\[data-text-size="large"\], \[data-text-size="extra"\]\) \.filter-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(a11y, /body\s*\{[^}]*overflow-wrap:\s*anywhere/);
});

test('category chips scroll locally and marketplace controls can wrap', () => {
  assert.match(browse, /\.chips\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(browse, /\.chip\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(browse, /\.toolbar\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(discovery, /\.discovery-links\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(discovery, /\.discovery-link,\s*\.discovery-button\s*\{[^}]*min-height:\s*44px/);
});

test('discovery cards retain compact and enlarged-text layouts and photo sizing', () => {
  assert.match(discovery, /\.discovery-list\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(discovery, /@media\s*\(max-width:\s*340px\)\s*\{\s*\.discovery-list\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(discovery, /:root:is\(\[data-text-size="large"\], \[data-text-size="extra"\]\) \.discovery-list\s*\{[^}]*grid-template-columns:\s*1fr/);
  assert.match(discovery, /\.discovery-card\s*\{[^}]*min-width:\s*0/);
  assert.match(discovery, /\.discovery-photo\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/);
  assert.match(discovery, /\.discovery-card img\s*\{[^}]*object-fit:\s*cover/);
});
