const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
const origin = 'http://localhost:3001';
function setup(referrer, length = 2, search = '') {
  let calls = 0;
  const listeners = {};
  const back = { href: '/browse.html', title: 'Back to browse', label: 'Back to browse',
    setAttribute(name, value) { assert.equal(name, 'aria-label'); this.label = value; },
    addEventListener(name, handler) { listeners[name] = handler; } };
  const nodes = new Map();
  const requests = [];
  const document = { referrer, getElementById(id) {
    if (id === 'tx-back') return back;
    if (!nodes.has(id)) nodes.set(id, { addEventListener() {} });
    return nodes.get(id);
  } };
  vm.runInNewContext(source('transactions.js'), {
    document, location: { origin, search }, URL, URLSearchParams,
    history: { length, back() { calls++; } },
    fetch(url, options) { requests.push({url, options}); return new Promise(() => {}); }
  });
  function click(overrides = {}) {
    const event = { button: 0, preventDefault() { this.defaultPrevented = true; }, ...overrides };
    listeners.click?.(event);
    return Boolean(event.defaultPrevented);
  }
  return { back, click, calls: () => calls, nodes, requests };
}
test('Transactions uses the secondary header and preserves transaction controls and shortcuts', () => {
  const html = source('transactions.html');
  assert.match(html, /<header class="top settings-header">[\s\S]*?id="tx-back" href="\/browse\.html"[\s\S]*?<h1>Offers &amp; transactions<\/h1>[\s\S]*?href="\/profile\.html" aria-label="Profile"[\s\S]*?<\/header>/);
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.doesNotMatch(html, /class="brand"|Back to marketplace/);
  assert.match(html, /href="\/browse\.html">Marketplace<\/a>/);
  assert.match(html, /href="\/messages\.html">Messages<\/a>/);
  for (const id of ['tx-status','tx-login','tx-new','tx-item','tx-offer','tx-price','tx-availability','tx-availability-form','tx-availability-days','tx-availability-status','tx-controls','tx-filter','tx-refresh','tx-list']) assert.ok(html.includes(`id="${id}"`), id);
  assert.match(html, /Payments take place outside UniMarket\. No deposits or payment guarantees\./);
});
test('Transactions returns to recognised same-origin entry pages with query and fragment intact', () => {
  for (const route of ['/browse.html','/profile.html?id=4','/item.html?id=7#offer','/messages.html?conversation=2','/notifications.html','/saved.html']) {
    const f = setup(origin + route);
    assert.equal(f.back.href, route);
    assert.equal(f.back.label, 'Back to previous page');
    assert.equal(f.click(), true);
    assert.equal(f.calls(), 1);
  }
});
test('Transactions falls back to Browse for direct, external, self and non-page entry', () => {
  for (const referrer of ['', 'invalid', 'https://example.com/browse.html', origin + '/api/health', origin + '/transactions.html?deal=5', origin + '//example.com/browse.html', origin + '/offline.html']) {
    const f = setup(referrer);
    assert.equal(f.back.href, '/browse.html');
    assert.equal(f.click(), false);
    assert.equal(f.calls(), 0);
  }
});
test('Transactions preserves modified clicks, single-entry navigation and deal deep links', () => {
  const single = setup(origin + '/item.html?id=4', 1);
  assert.equal(single.back.href, '/item.html?id=4');
  assert.equal(single.click(), false);
  const f = setup(origin + '/notifications.html', 2, '?deal=8');
  for (const modifiers of [{ctrlKey:true}, {metaKey:true}, {shiftKey:true}, {altKey:true}, {button:1}, {defaultPrevented:true}]) {
    const event = {...modifiers};
    assert.equal(f.click(event), Boolean(event.defaultPrevented));
  }
  assert.equal(f.calls(), 0);
  assert.equal(f.nodes.get('tx-filter').value, 'all');
  assert.equal(f.requests[0].url, '/api/transactions');
  assert.equal(f.requests[0].options.method, 'GET');
});
