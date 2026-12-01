'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const listing = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.js'], {
  cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024
});
if (listing.error || listing.status !== 0) {
  console.error('Unable to enumerate JavaScript files:', listing.error?.message || listing.stderr);
  process.exit(1);
}

const files = [...new Set(listing.stdout.split('\0').filter(Boolean))].sort();
if (files.length === 0) {
  console.error('No JavaScript files found.');
  process.exit(1);
}

let failures = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, file)], { cwd: root, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    console.error(`Syntax check failed: ${file}${result.error ? ` (${result.error.message})` : ''}`);
    failures++;
  }
}
console.log(`JavaScript syntax: ${files.length - failures}/${files.length} passed.`);
process.exitCode = failures ? 1 : 0;
