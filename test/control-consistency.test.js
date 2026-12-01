const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');

test('listing details uses one heart save control and keeps share and message actions', () => {
  const html = source('item.html');
  assert.equal((html.match(/aria-label="Save item"/g) || []).length, 1);
  assert.match(html, /id="save-btn"[^>]*aria-pressed="false"/);
  assert.doesNotMatch(html, /bookmark-btn/);
  assert.match(html, /id="share-listing"/);
  assert.match(html, /id="message-btn"/);
});

test('single save control loads current state, saves, removes and recovers from failed requests', async () => {
  const attrs = {}, events = {}, requests = [];
  const heart = { setAttribute(k,v) { attrs[k] = v; }, addEventListener(k,fn) { events[k] = fn; } };
  const status = {};
  let saved = false, fail = false;
  const window = { addEventListener() {} };
  const context = { window, document: { getElementById(id) { return id === 'save-btn' ? heart : id === 'discovery-item-status' ? status : null; } },
    fetch: async (url,opts) => {
      requests.push([url,opts.method]);
      if (url.endsWith('/saved/7')) {
        if (fail) return {ok:false,status:500,json:async()=>({error:'Try again'})};
        if (opts.method === 'PUT') saved = true;
        if (opts.method === 'DELETE') saved = false;
      }
      return {ok:true,json:async()=>({saved})};
    } };
  const js = source('discovery.js').replace('  window.UniMarketDiscovery =', '  window.testInitItem = initItem;\n  window.UniMarketDiscovery =');
  vm.runInNewContext(js,context);
  await window.testInitItem({id:7,title:'Desk'});
  assert.equal(attrs['aria-pressed'],'false');
  await events.click();
  assert.equal(attrs['aria-pressed'],'true');
  assert.match(attrs['aria-label'],/Remove from saved items/);
  fail = true; await events.click();
  assert.equal(attrs['aria-pressed'],'true'); assert.equal(heart.disabled,false);
  assert.equal(status.textContent,'Try again');
  fail = false; await events.click();
  assert.equal(attrs['aria-pressed'],'false');
  assert.deepEqual(requests.filter(r=>r[0].endsWith('/saved/7')).map(r=>r[1]),['GET','PUT','DELETE','DELETE']);
});

test('Browse groups all three discovery shortcuts and keeps their existing targets', () => {
  const html = source('browse.html');
  const group = html.match(/<div class="discovery-links" role="group" aria-label="Marketplace shortcuts">([\s\S]*?)<\/div>/)[1];
  assert.match(group,/id="save-search-alert"/);
  assert.match(group,/href="\/saved.html"/);
  assert.match(group,/href="\/academic.html"/);
  assert.match(source('discovery.css'),/\.discovery-links\s*\{[^}]*flex-wrap: wrap;[^}]*gap: 8px;/);
});

test('seller controls share dimensions and destructive styling without replacing existing actions', () => {
  const css = source('seller-tools.css');
  assert.match(css,/#listings \.row-actions \.small-btn\s*\{[^}]*min-height: 44px;[^}]*padding: 8px 12px;[^}]*font: inherit;/);
  assert.match(css,/\.seller-button\.danger\s*\{ color: var\(--error\); \}/);
  assert.match(source('post.html'),/id="discard-draft" class="seller-button danger" disabled/);
  assert.match(source('my-listings.js'),/removeBtn\.dataset\.sure !== 'yes'/);
  assert.match(source('seller-tools.js'),/discard\.addEventListener\('click'/);
});
