const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const gallery = require('../public/photo-gallery');
const cover = '/api/listings/photo-files/12345678-1234-4234-8234-123456789abc.webp';
const listing = { id: 7, title: 'Desk', price_cents: 4500, condition: 'good', status: 'active', photo_url: cover };
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
function node(tag) {
  return { tag, children: [], attrs: {}, dataset: {}, events: {}, value: 'all',
    append(...children) { this.children.push(...children); }, appendChild(child) { this.append(child); },
    prepend(...children) { this.children.unshift(...children); },
    replaceChildren(...children) { this.children = children; }, setAttribute(k,v) { this.attrs[k] = v; },
    addEventListener(k,fn) { this.events[k] = fn; }, querySelectorAll() { return this.children.filter(c => c.dataset?.listingStatus); },
    querySelector() { return null; }, remove() { this.removed = true; }
  };
}
function fixture(file, data) {
  const nodes = new Map();
  const get = id => { if (!nodes.has(id)) nodes.set(id, node('div')); return nodes.get(id); };
  const context = vm.createContext({ document: { createElement: node, getElementById: get, querySelectorAll: () => [] },
    window: { UniMarketPhotoGallery: { photoSources: gallery.photoSources, mount() { throw Error('Gallery mounted outside item page'); } }, addEventListener() {} },
    location: { search: '' }, URLSearchParams, encodeURIComponent, console, fetch: async () => ({ ok: true, json: async () => data }) });
  let js = source(file);
  // Expose renderers without triggering unrelated initial network requests.
  if (file === 'browse.js') js = js.replace(/\nloadFilterOptions\(\);\s*\nloadListings\(\);/, '');
  if (file === 'discovery.js') js = js.slice(0, js.indexOf('  window.UniMarketDiscovery =')) + 'window.renderCards=renderCards;\n})();';
  if (file === 'academic.js') js = js.replace(/  if\(\$\('academic-page'\)\)initPage\(\);if\(\$\('academic-preferences'\)\)initSettings\(\);/, '  window.renderListings=renderListings;');
  if (file === 'my-listings.js') js = js.replace(/\nloadMyListings\(\);\s*$/, '');
  if (file === 'profile.js') js = js.replace(/\nloadProfile\(\);/, '\n');
  vm.runInContext(js, context);
  return { get, context };
}
function links(photo, title) {
  assert.equal(photo.tag, 'a'); assert.equal(title.tag, 'a');
  assert.equal(photo.href, '/item.html?id=7'); assert.equal(title.href, photo.href);
  assert.equal(photo.attrs['aria-label'], 'View listing: Desk');
}
test('browse links the first uploaded photo and title to the same listing, without gallery controls', () => {
  const f = fixture('browse.js');
  f.context.renderListings([{...listing, photo_urls: [cover, '/images/other.jpg']}]);
  const [card, heart] = f.get('listingResults').children[0].children;
  const [photo, body] = card.children;
  links(photo, body); assert.equal(photo.children.length,1); assert.equal(photo.children[0].src,cover);
  assert.equal(heart.tag,'button'); assert.equal(heart.attrs['aria-label'],'Save Desk');
});
test('browse placeholder remains a link when there are no photos', () => {
  const f = fixture('browse.js');
  f.context.renderListings([{...listing,photo_url:null,photo_urls:[]}]);
  const [photo,body] = f.get('listingResults').children[0].children[0].children;
  links(photo,body); assert.equal(photo.children[0].textContent,'No photo');
});
test('discovery thumbnails link to available listings but sold items remain non-interactive', () => {
  const f = fixture('discovery.js'); const container = node('section');
  f.context.window.renderCards(container,[listing,{...listing,status:'reserved'},{...listing,status:'sold'}],()=>{});
  for (const card of container.children.slice(0,2)) links(...card.children.slice(0,2));
  const [photo,title] = container.children[2].children;
  assert.equal(photo.tag,'div'); assert.equal(title.tag,'span'); assert.equal(photo.href,undefined);
  assert.equal(container.children[0].children.at(-1).tag,'button');
});
test('academic recommendations and matches link their thumbnail and title', () => {
  const f = fixture('academic.js'); const container = node('section');
  f.context.window.renderListings(container,[listing],'Empty'); links(...container.children[0].children.slice(0,2));
});
test('manage listings links available thumbnails and titles while preserving Edit and sold status', async () => {
  const f = fixture('my-listings.js',{listings:[listing,{...listing,status:'reserved'},{...listing,status:'sold'}]});
  await f.context.loadMyListings();
  const [active,reserved,sold] = f.get('listings').children;
  for(const row of [active,reserved]) links(row.children[0],row.children[1].children[0]);
  assert.equal(active.children[2].children[0].href,'/post.html?edit=7');
  assert.equal(sold.children[0].tag,'div'); assert.equal(sold.children[1].children[0].tag,'span');
});
test('profile cards keep the existing shared link around both photograph and title', () => {
  const f = fixture('profile.js');
  f.context.renderListings([listing]);
  const card = f.get('active-listings').children[0];
  assert.equal(card.tag,'a'); assert.equal(card.href,'/item.html?id=7');
  assert.equal(card.children[0].children[0].src,cover);
  assert.equal(card.children[1].children[1].textContent,'Desk');
});

test('discovery keeps equal photo slots for missing or broken images and normalises condition labels', () => {
  const f = fixture('discovery.js'); const container = node('section');
  f.context.window.renderCards(container,[{...listing, photo_url:null, condition:'like_new'}, listing, {...listing, photo_url:null,status:'sold'}]);
  const [missing, broken, sold] = container.children.map(card=>card.children[0]);
  assert.equal(missing.tag,'a'); assert.equal(missing.children[0].textContent,'No photo');
  assert.equal(container.children[0].children[3].textContent,'Like new');
  broken.children[0].events.error(); assert.equal(broken.children[0].textContent,'No photo');
  assert.equal(broken.href,missing.href); assert.equal(sold.tag,'div'); assert.equal(sold.children[0].textContent,'No photo');
});
test('academic and Browse preserve linked placeholders when photographs fail or are absent', () => {
  const a = fixture('academic.js'), container = node('section');
  a.context.window.renderListings(container,[{...listing,photo_url:null}, listing],'Empty');
  const [missing, broken] = container.children.map(card=>card.children[0]);
  assert.equal(missing.children[0].textContent,'No photo');
  broken.children[0].onerror(); assert.equal(broken.children[0].textContent,'No photo');
  assert.equal(broken.href,missing.href);
  const b=fixture('browse.js'); b.context.renderListings([listing]);
  const photo=b.get('listingResults').children[0].children[0].children[0];
  photo.children[0].events.error(); assert.equal(photo.children[0].textContent,'No photo');
  assert.equal(photo.href,'/item.html?id=7');
});
test('seller thumbnails retain their links and fallback for missing and broken images', async () => {
  const f=fixture('my-listings.js',{listings:[{...listing,photo_url:null},listing,{...listing,photo_url:null,status:'sold'}]});
  await f.context.loadMyListings();
  const [missing,broken,sold]=f.get('listings').children.map(row=>row.children[0]);
  assert.equal(missing.children[0].textContent,'No photo');
  broken.children[0].events.error(); assert.equal(broken.children[0].textContent,'No photo');
  assert.equal(broken.href,missing.href); assert.equal(sold.tag,'div');
});
test('listing layout preserves shared sizing, centred editor headers and card separation', () => {
  assert.match(source('discovery.css'),/\.discovery-photo\s*\{[^}]*aspect-ratio: 4 \/ 3/);
  assert.match(source('post.css'),/\.bar\s*\{[^}]*grid-template-columns: minmax\(44px, 1fr\) minmax\(0, 2fr\) minmax\(44px, 1fr\)/);
  assert.match(source('post.css'),/\.bar h1\s*\{[^}]*text-align: center/);
  assert.match(source('seller-tools.css'),/#listings\s*\{[^}]*gap: 12px/);
});
