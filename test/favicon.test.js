const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

test('root favicon provides valid PNG-backed ICO entries at standard browser sizes', () => {
  const icon = readFileSync(path.join(__dirname, '..', 'public', 'favicon.ico'));
  assert.equal(icon.readUInt16LE(0), 0);
  assert.equal(icon.readUInt16LE(2), 1);
  const count = icon.readUInt16LE(4);
  assert.equal(count, 3);
  const sizes = [];
  for (let i = 0; i < count; i++) {
    const entry = 6 + i * 16;
    const width = icon[entry];
    const height = icon[entry + 1];
    const length = icon.readUInt32LE(entry + 8);
    const offset = icon.readUInt32LE(entry + 12);
    assert.equal(width, height);
    assert.ok(offset >= 6 + count * 16 && length >= 33 && offset + length <= icon.length);
    assert.equal(icon.subarray(offset, offset + 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(icon.toString('ascii', offset + 12, offset + 16), 'IHDR');
    assert.equal(icon.readUInt32BE(offset + 16), width);
    assert.equal(icon.readUInt32BE(offset + 20), height);
    sizes.push(width);
  }
  assert.deepEqual(sizes.sort((a, b) => a - b), [16, 32, 48]);
});
