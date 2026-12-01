const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
const origin = 'http://localhost:3001';
function setup(referrer, length = 2, hasHeader = true) {
  const listeners = {};
  let calls = 0;
  const back = { href: '/browse.html', title: 'Back to browse', label: 'Back to browse',
    setAttribute(name, value) { assert.equal(name, 'aria-label'); this.label = value; },
    addEventListener(name, handler) { listeners[name] = handler; } };
  vm.runInNewContext(source('notifications.js'), {
    document: { referrer, getElementById: id => id === 'notice-back' && hasHeader ? back : null, querySelectorAll: () => [] },
    location: { origin }, URL, history: { length, back() { calls++; } }
  });
  function click(overrides = {}) {
    const event = { button: 0, preventDefault() { this.defaultPrevented = true; }, ...overrides };
    listeners.click?.(event);
    return !!event.defaultPrevented;
  }
  return { back, click, calls: () => calls };
}
test('Notifications uses the shared secondary header and a single page heading', () => {
  const html = source('notifications.html');
  assert.match(html, /<header class="top settings-header">[\s\S]*?id="notice-back" href="\/browse\.html" aria-label="Back to browse"[\s\S]*?<path d="m15 18-6-6 6-6"\/>[\s\S]*?<h1>Notifications<\/h1>\s*<\/header>/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.doesNotMatch(html, /Back to profile|class="brand"/);
});
test('same-origin entry pages retain their URL and ordinary clicks restore browser history', () => {
  for (const route of ['/browse.html', '/profile.html?id=4', '/item.html?id=7#details']) {
    const f = setup(origin + route);
    assert.equal(f.back.href, route);
    assert.equal(f.back.label, 'Back to previous page');
    assert.equal(f.click(), true);
    assert.equal(f.calls(), 1);
  }
});
test('direct, external, non-page and self referrers fall back to Browse without history navigation', () => {
  for (const referrer of ['', 'invalid', 'https://example.com/browse.html', origin + '/api/health', origin + '/notifications.html', origin + '//example.com/browse.html', origin + '/offline.html']) {
    const f = setup(referrer);
    assert.equal(f.back.href, '/browse.html');
    assert.equal(f.click(), false);
    assert.equal(f.calls(), 0);
  }
});
test('new tabs and modified clicks retain ordinary link navigation; other pages are unaffected', () => {
  const f = setup(origin + '/profile.html?id=4', 1);
  assert.equal(f.back.href, '/profile.html?id=4');
  assert.equal(f.click(), false);
  const g = setup(origin + '/browse.html');
  for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'defaultPrevented']) {
    g.click({ [modifier]: true });
  }
  g.click({ button: 1 });
  assert.equal(g.calls(), 0);
  assert.doesNotThrow(() => setup('', 2, false));
});
