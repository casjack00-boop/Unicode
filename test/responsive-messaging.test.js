const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => readFileSync(path.join(__dirname, '../public', name), 'utf8');
const js = read('messages.js');
const css = read('messages.css');
const helpers = js.slice(js.indexOf('function messageMenuViewport('), js.indexOf('function openActions('));
const { messageMenuViewport, messageMenuPosition } = vm.runInNewContext(helpers + '\n({messageMenuViewport, messageMenuPosition})');

test('message menu uses the visual viewport or falls back to the layout viewport', () => {
  assert.deepEqual({ ...messageMenuViewport(null, 390, 844) }, { left: 0, top: 0, width: 390, height: 844 });
  assert.deepEqual({ ...messageMenuViewport({ width: 0, height: 0 }, 390, 844) }, { left: 0, top: 0, width: 390, height: 844 });
  assert.deepEqual({ ...messageMenuViewport({ offsetLeft: 12, offsetTop: 80, width: 310, height: 220 }, 390, 844) }, { left: 12, top: 80, width: 310, height: 220 });
});

test('message menu placement respects visible viewport edges for either sender', () => {
  for (const viewport of [{ left: 0, top: 0, width: 320, height: 180 }, { left: 50, top: 100, width: 220, height: 180 }]) {
    for (const mine of [false, true]) {
      for (const rect of [{ left: -30, right: 10, top: -30, bottom: 0 }, { left: 400, right: 500, top: 500, bottom: 600 }, { left: 150, right: 220, top: 130, bottom: 155 }]) {
        const width = 150, height = 164;
        const { left, top } = messageMenuPosition(rect, width, height, viewport, mine);
        assert.ok(left >= viewport.left + 8 && left + width <= viewport.left + viewport.width - 8);
        assert.ok(top >= viewport.top + 8 && top + height <= viewport.top + viewport.height - 8);
      }
    }
  }
});

test('message menus bound their dimensions before positioning and close on viewport changes', () => {
  const open = js.slice(js.indexOf('function openActions('), js.indexOf('function hasMessageSelection('));
  assert.ok(open.indexOf('actionMenu.style.maxHeight =') < open.indexOf('messageMenuPosition(rect, actionMenu.offsetWidth'));
  assert.match(open, /actionMenu\.style\.minWidth = Math\.min\(150, availableWidth\)/);
  assert.match(css, /\.message-actions \{[^}]*overflow-y:auto;[^}]*max-height:calc\(100dvh - 16px\)/);
  for (const event of ['resize', 'scroll']) assert.ok(js.includes(`window.visualViewport?.addEventListener('${event}', () => closeActions());`));
});

test('short conversation viewports use document flow and bounded history without hiding the composer', () => {
  assert.match(css, /@media \(max-height: 500px\) \{\s*\.messaging-app\.chat-mode \{ height: auto; min-height: 100vh; min-height: 100dvh; \}/);
  assert.match(css, /\.chat-mode #message-history \{ max-height: 35vh; max-height: 35dvh; \}/);
  assert.match(css, /\.chat-mode \.compose textarea \{ max-height: max\(70px, 30dvh\); \}/);
  assert.match(css, /#message-history \{ min-height: 80px; flex: 1; overflow-y: auto;/);
});
