const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '../public');
const read = name => readFileSync(path.join(root, name), 'utf8');
const css = read('browse.css');
const a11y = read('accessibility.css');
const rule = (source, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp('(?:^|\\n)' + escaped + '\\s*\\{([^}]+)\\}'));
  assert.ok(match, selector);
  return match[1];
};

test('shared shell retains phone-width layout and dynamic viewport fallback', () => {
  const app = rule(css, '.app');
  assert.match(app, /max-width: 480px;/);
  assert.match(app, /min-height: 100vh;\s*min-height: 100dvh;/);
  assert.match(app, /margin: 0 auto;/);
  assert.match(app, /padding-top: var\(--app-safe-top\);/);
});

test('fixed navigation and shell reserve matching safe-area space', () => {
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    assert.ok(css.includes(`--app-safe-${edge}: env(safe-area-inset-${edge}, 0px);`));
  }
  assert.match(css, /--app-nav-height: 72px;/);
  const space = 'calc(var(--app-nav-height) + var(--app-safe-bottom))';
  assert.ok(rule(css, '.app').includes(`padding-bottom: ${space};`));
  const nav = rule(css, '.bottom-nav');
  assert.ok(nav.includes(`height: ${space};`));
  assert.match(nav, /padding-bottom: var\(--app-safe-bottom\);/);
  assert.ok(nav.includes('width: calc(100% - var(--app-safe-left) - var(--app-safe-right));'));
  assert.ok(nav.includes('left: calc((100% + var(--app-safe-left) - var(--app-safe-right)) / 2);'));
  assert.match(nav, /max-width: 480px;/);
  const body = rule(css, 'body');
  assert.match(body, /padding-left: var\(--app-safe-left\);/);
  assert.match(body, /padding-right: var\(--app-safe-right\);/);
});

test('enlarged text retains in-flow navigation without double bottom insets', () => {
  const prefix = ':root:is([data-text-size="large"], [data-text-size="extra"])';
  assert.match(a11y, /\.bottom-nav,\s*[^\n]+\.actions \{ position: static; transform: none; height: auto;/);
  assert.ok(rule(a11y, `${prefix} .app`).includes('padding-bottom: var(--app-safe-bottom, 0px);'));
  const nav = rule(a11y, `${prefix} .bottom-nav`);
  assert.match(nav, /width: 100%; padding-bottom: 0;/);
  assert.match(nav, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(read('messages.css'), /\.messaging-app\.chat-mode \{[^}]*padding-bottom: 0;/);
});

test('viewport declarations retain user zoom and browser-managed safe areas', () => {
  for (const name of readdirSync(root).filter(name => name.endsWith('.html'))) {
    const viewport = read(name).match(/<meta\s+name\s*=\s*"viewport"\s+content="([^"]+)"/i);
    assert.ok(viewport, name);
    assert.match(viewport[1], /width=device-width/);
    assert.match(viewport[1], /initial-scale=1/);
    assert.doesNotMatch(viewport[1], /viewport-fit\s*=\s*cover|user-scalable\s*=\s*(no|0)|maximum-scale/i);
  }
});

test('bottom navigation layers above listing hearts and below global overlays', () => {
  const layer = (source, selector) => {
    const match = rule(source, selector).match(/z-index:\s*(\d+)\s*;/);
    assert.ok(match, selector);
    return Number(match[1]);
  };
  const nav = layer(css, '.bottom-nav');
  assert.ok(nav > layer(css, '.listing-tile .wishlist-heart'));
  assert.ok(nav < layer(a11y, '.a11y-skip'));
  assert.ok(nav < layer(read('messages.css'), '.message-actions'));
  assert.ok(nav < layer(read('messages.css'), '.copy-toast'));
});
