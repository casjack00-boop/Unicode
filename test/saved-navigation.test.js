const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
const origin = 'http://localhost:3001';
function setup(referrer, length = 2, hasHeader = true) {
  let calls = 0;
  const listeners = {};
  const back = { href: '/browse.html', title: 'Back to browse', label: 'Back to browse',
    setAttribute(name, value) { assert.equal(name, 'aria-label'); this.label = value; },
    addEventListener(name, handler) { listeners[name] = handler; } };
  const window = { addEventListener() {} };
  vm.runInNewContext(source('discovery.js'), {
    document: { referrer, getElementById: id => id === 'saved-back' && hasHeader ? back : null },
    window, location: { origin }, URL, history: { length, back() { calls++; } }
  });
  function click(overrides = {}) {
    const event = { button: 0, preventDefault() { this.defaultPrevented = true; }, ...overrides };
    listeners.click?.(event);
    return Boolean(event.defaultPrevented);
  }
  return { back, click, calls: () => calls, window };
}
test('Saved items uses the secondary header and retains the Profile shortcut and library controls', () => {
  const html = source('saved.html');
  assert.match(html, /<header class="top settings-header">[\s\S]*?id="saved-back" href="\/browse\.html"[\s\S]*?<h1>Saved items<\/h1>[\s\S]*?href="\/profile\.html" aria-label="Profile"[\s\S]*?<\/header>/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.doesNotMatch(html, /class="brand"|Your saved items|class="discovery-links"/);
  for (const id of ['library-status', 'saved-heading', 'saved-empty', 'saved-list', 'recent-heading', 'clear-recent', 'recent-empty', 'recent-list']) assert.ok(html.includes(`id="${id}"`), id);
});
test('Saved items returns to recognised same-origin entry pages with their query and fragment', () => {
  for (const route of ['/browse.html', '/profile.html?id=4', '/settings.html#personalisation', '/notifications.html']) {
    const f = setup(origin + route);
    assert.equal(f.back.href, route);
    assert.equal(f.back.label, 'Back to previous page');
    assert.equal(f.click(), true);
    assert.equal(f.calls(), 1);
  }
});
test('Saved items falls back to Browse for direct, external, self and non-page entry', () => {
  for (const referrer of ['', 'invalid', 'https://example.com/browse.html', origin + '/api/health', origin + '/saved.html', origin + '//example.com/browse.html', origin + '/offline.html']) {
    const f = setup(referrer);
    assert.equal(f.back.href, '/browse.html');
    assert.equal(f.click(), false);
    assert.equal(f.calls(), 0);
  }
});
test('Saved items preserves normal link behaviour in new tabs and modified clicks, without affecting other pages', () => {
  const single = setup(origin + '/settings.html', 1);
  assert.equal(single.back.href, '/settings.html');
  assert.equal(single.click(), false);
  assert.equal(single.calls(), 0);
  const f = setup(origin + '/browse.html');
  for (const modifiers of [{ctrlKey:true}, {metaKey:true}, {shiftKey:true}, {altKey:true}, {button:1}]) assert.equal(f.click(modifiers), false);
  assert.equal(f.calls(), 0);
  const other = setup(origin + '/browse.html', 2, false);
  assert.equal(other.click(), false);
  assert.equal(typeof other.window.UniMarketDiscovery.initBrowse, 'function');
});
