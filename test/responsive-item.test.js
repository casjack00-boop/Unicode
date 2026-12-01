const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => readFileSync(path.join(__dirname, '../public', name), 'utf8');
const appearance = read('accessibility.css');
const item = read('item.css');
const gallery = read('photo-gallery.css');

test('three text sizes are offered and retired sizes fall back without changing other preferences', () => {
  const html = read('settings.html');
  for (const [size, percent] of Object.entries({ default: 100, large: 125, extra: 150 })) {
    assert.match(html, new RegExp(`<option value="${size}">[^<]*\\(${percent}%\\)</option>`));
    if (size !== 'default') assert.ok(appearance.includes(`:root[data-text-size="${size}"] { font-size: ${percent}%; }`));
  }
  assert.doesNotMatch(html, /<option value="(?:tiny|small)">/);
  assert.doesNotMatch(appearance, /data-text-size="(?:tiny|small)"/);
  for (const size of ['tiny', 'small', 'default', 'large', 'extra', 'invalid']) {
    const dataset = {};
    vm.runInNewContext(read('accessibility.js'), {
      document: { documentElement: { dataset }, addEventListener() {} },
      localStorage: { getItem: () => JSON.stringify({ size, theme: 'dark', contrast: true, motion: true }) },
      matchMedia: () => ({ matches: false, addEventListener() {} }), window: { addEventListener() {} }
    });
    assert.deepEqual(dataset, { textSize: ['default', 'large', 'extra'].includes(size) ? size : 'default', theme: 'dark', contrast: 'high', reduceMotion: 'true' });
  }
});

test('only enlarged preferences activate enlarged reflow and appearance controls retain their minimum height', () => {
  const large = ':root:is([data-text-size="large"], [data-text-size="extra"])';
  for (const file of ['accessibility.css', 'discovery.css', 'messages.css', 'seller-tools.css']) {
    const css = read(file);
    assert.ok(css.includes(large), file);
    assert.doesNotMatch(css, /:root:not\(\[data-text-size="default"\]\)/, file);
  }
  assert.match(appearance, /\.a11y-options select, \.a11y-options button \{ min-height: 44px/);
});

test('listing actions use shared clearance tokens, safe areas and explicit stacking', () => {
  assert.match(item, /--item-action-control: 52px;/);
  assert.match(item, /\.item \{ padding-bottom: calc\(var\(--item-action-control\) \+ var\(--item-action-top\) \+ var\(--item-action-bottom\) \+ 1px \+ var\(--item-safe-bottom\)\)/);
  assert.match(item, /\.actions \{[^}]*z-index: 10;[^}]*padding: var\(--item-action-top\) 16px calc\(var\(--item-action-bottom\) \+ var\(--item-safe-bottom\)\)/);
  assert.match(item, /\.actions \{[^}]*width: calc\(100% - var\(--item-safe-left\) - var\(--item-safe-right\)\)/);
  assert.match(appearance, /\.item \.actions \{ width: 100%; \}/);
});

test('short landscape preview adapts and modal preserves safe space and close target', () => {
  assert.match(item, /\.photo \{[^}]*height: 300px;/);
  assert.match(item, /@media \(orientation: landscape\) and \(max-height: 500px\) \{\s*\.photo \{ height: clamp\(160px, 55vh, 300px\); height: clamp\(160px, 55dvh, 300px\);/);
  assert.match(gallery, /\.gallery-dialog \{[^}]*padding-inline: var\(--item-safe-left, 0px\) var\(--item-safe-right, 0px\)/);
  assert.match(gallery, /\.gallery-close \{[^}]*width: 44px; height: 44px;/);
  assert.match(gallery, /\.gallery-dialog\[open\] \{ display: grid; grid-template-rows: auto minmax\(0,1fr\) auto;/);
});
