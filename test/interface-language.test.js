const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const publicDir = path.join(__dirname, '..', 'public');
const read = name => fs.readFileSync(path.join(publicDir, name), 'utf8');

test('every application HTML page declares British English', () => {
  const pages = fs.readdirSync(publicDir).filter(name => name.endsWith('.html'));
  assert.ok(pages.length > 0);
  for (const name of pages) assert.match(read(name), /<html\b[^>]*\blang=["']en-GB["']/i, name);
});

test('guest discovery and help use consistent log in terminology', () => {
  assert.match(read('academic.js'), /Log in to access student discovery\./);
  assert.match(read('academic.js'), /el\('a','Log in','discovery-link'\)/);
  assert.match(read('discovery.js'), /Log in to use this feature\./);
  assert.match(read('help.html'), /cannot log in to submit tickets\./);
});

test('British English does not replace established US campus terminology', () => {
  assert.match(read('post.html'), /University Center entrance/);
  assert.match(read('post.html'), /Herrington Patriot Center lobby/);
  assert.match(read('post.html'), /Ornelas Student Center/);
  assert.match(read('browse.html'), /Find a roommate/);
  assert.match(read('browse.html'), />Dorm</);
});
