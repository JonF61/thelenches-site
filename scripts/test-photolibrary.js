// scripts/test-photolibrary.js
// Offline test: one photo library for both sites (lib/photolibrary.js, 22 Dec 2026). The Lenches
// gets exactly its own photos.json; Harvington gets its own copies first, then the rest of the
// library; every event photo has a file the other site's build can copy; and the event-images run
// looks at both sites' events, one-site ones included.
// Run: node scripts/test-photolibrary.js
'use strict';

const assert = require('assert');
const { libraryPhotos, eventPhotos } = require('../lib/photolibrary');
const { imageFile, loadWhatson } = require('../lib/whatson');
const { allEvents, keyOf } = require('./eventimages/index');

const lenches = require('../sites/lenches/_data/photos.json');
const harvington = require('../sites/harvington/_data/photos.json');

assert.deepStrictEqual(libraryPhotos('lenches'), lenches);
const h = libraryPhotos('harvington');
assert.deepStrictEqual(h.slice(0, harvington.length), harvington, 'its own first');
assert.strictEqual(new Set(h.map((p) => p.slug)).size, h.length, 'no photo twice');
for (const p of lenches) assert.ok(h.some((x) => x.slug === p.slug), `${p.slug} offered to Harvington`);

for (const p of eventPhotos('harvington')) {
  assert.ok(imageFile(p.src, 'harvington'), `${p.src} has a file`);
  assert.ok(imageFile(p.src.replace(/\.webp$/, '.jpg'), 'harvington'), `${p.src} has a JPEG copy`);
}

const keys = new Set(allEvents().map(keyOf));
for (const site of ['lenches', 'harvington']) for (const e of loadWhatson({ site }).events) assert.ok(keys.has(keyOf(e)), `${site}: ${e.title}`);
console.log('photo library: all checks passed');
