const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { swipeDirection, boundedView, pinchView } = require('../public/photo-gallery');
const image = { width: 300, height: 200 }, stage = { width: 300, height: 400 };
test('horizontal swipes navigate in both directions; vertical scroll and taps do not', () => {
  assert.equal(swipeDirection(-80, 8), 1); assert.equal(swipeDirection(80, 8), -1);
  assert.equal(swipeDirection(25, 0), 0); assert.equal(swipeDirection(60, 70), 0);
});
test('zoom is bounded between fit and four times fit', () => {
  assert.deepEqual(boundedView({ scale: .5, x: 100, y: 100 }, image, stage), { scale: 1, x: 0, y: 0 });
  assert.equal(boundedView({ scale: 12, x: 0, y: 0 }, image, stage).scale, 4);
});
test('panning cannot move a zoomed image past its edges', () => {
  assert.deepEqual(boundedView({ scale: 3, x: 999, y: -999 }, image, stage), { scale: 3, x: 300, y: -100 });
  assert.deepEqual(boundedView({ scale: 1.5, x: 999, y: -999 }, image, stage), { scale: 1.5, x: 75, y: 0 });
});
test('pinching preserves the image position under the moving gesture midpoint', () => {
  assert.deepEqual(pinchView({ scale: 1, x: 0, y: 0 }, { x: 200, y: 200 }, { x: 220, y: 210 }, 2, { x: 150, y: 200 }), { scale: 2, x: -30, y: 10 });
});
test('pinch back to fit and maximum zoom use the clamped ratio', () => {
  assert.equal(pinchView({ scale: 3, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, .1, { x: 0, y: 0 }).scale, 1);
  assert.equal(pinchView({ scale: 3, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 2, { x: 0, y: 0 }).scale, 4);
});
test('item page loads the gallery before item script, without a separate expand button', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/item.html'), 'utf8');
  assert.ok(html.indexOf('/photo-gallery.js') >= 0 && html.indexOf('/photo-gallery.js') < html.indexOf('/item.js'));
  assert.match(html, /\/photo-gallery\.css/);
  assert.doesNotMatch(html, /id="(?:expand|expand-photo)"/);
});
test('only local listing image URLs are accepted and legacy cover images are supported', () => {
  const { photoSources } = require('../public/photo-gallery');
  assert.deepEqual(photoSources([{url:'/uploads/one.webp'}, '/images/listings/two.jpg', 'https://example.com/bad.jpg', '/uploads/../private', '/uploads/three.png', '/uploads/four.png']), [{url:'/uploads/one.webp'}, {url:'/images/listings/two.jpg'}, {url:'/uploads/three.png'}]);
  assert.deepEqual(photoSources([], '/images/listings/calculus.jpg'), [{url:'/images/listings/calculus.jpg'}]);
  assert.deepEqual(photoSources([], '//example.com/a.jpg'), []);
});
test('only item details mounts the gallery; browse retains ordered photo URLs for its cover', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  for (const file of fs.readdirSync(path.join(__dirname, '../public')).filter(f => f.endsWith('.js') && f !== 'item.js')) {
    assert.doesNotMatch(read('public/' + file), /UniMarketPhotoGallery\.mount\(/, file);
  }
  assert.match(read('public/item.js'), /UniMarketPhotoGallery\.mount\(/);
  assert.doesNotMatch(read('public/browse.html'), /photo-gallery\.css/);
  assert.match(read('server/routes/listings.js'), /ORDER BY lp\.position LIMIT 3\) AS photo_urls/);
});

test('actual uploaded photo route works for browse arrays, cover fallback and item photo objects', () => {
  const { photoSources } = require('../public/photo-gallery');
  const prefix = '/api/listings/photo-files/';
  const jpeg = prefix + '12345678-1234-4234-8234-123456789abc.jpg';
  const png = prefix + '12345678-1234-4234-8234-123456789abd.png';
  const webp = prefix + '12345678-1234-4234-8234-123456789abe.webp';
  const expected = [jpeg, png, webp].map(url => ({ url }));
  assert.deepEqual(photoSources([jpeg, png, webp]), expected);
  assert.deepEqual(photoSources(expected), expected);
  assert.deepEqual(photoSources([], webp), [{ url: webp }]);
  assert.deepEqual(photoSources([prefix + '../private.jpg', prefix + 'not-a-uuid.webp', prefix + '12345678-1234-4234-8234-123456789abc.svg', webp + '?bad=1', 'https://example.com' + jpeg, '/api/auth/me']), []);
});

test('modal proximity detects the corresponding edge and never the centre', () => {
  const {edgeZone} = require('../public/photo-gallery');
  assert.equal(edgeZone(50,1000),'left'); assert.equal(edgeZone(950,1000),'right');
  assert.equal(edgeZone(500,1000),''); assert.equal(edgeZone(200,1000),'');
  assert.equal(edgeZone(10,320),'left'); assert.equal(edgeZone(310,320),'right');
  assert.equal(edgeZone(-1,320),'');
});
test('modal arrows are hidden and do not intercept touch; edge movement and keyboard reveal them', () => {
  const css=fs.readFileSync(path.join(__dirname,'../public/photo-gallery.css'),'utf8');
  const js=fs.readFileSync(path.join(__dirname,'../public/photo-gallery.js'),'utf8');
  assert.match(css,/\.gallery-dialog \.gallery-arrow \{ pointer-events: none; \}/);
  assert.match(css,/\.gallery-dialog \.gallery-arrow \.gallery-glyph \{ opacity: 0; \}/);
  assert.match(css,/\[data-edge="left"\] \.gallery-arrow-left/);
  assert.match(css,/\[data-edge="right"\] \.gallery-arrow-right/);
  assert.match(css,/\.gallery-arrow:focus-visible \.gallery-glyph/);
  assert.match(js,/e\.pointerType === 'mouse' \? edgeZone/);
  assert.match(js,/!hadPinch && prior\?\.kind === 'swipe'/);
});
