// Offline test for the one-off newsletter feature (24 Dec 2026, Jon: the Christmas map): select.js
// featureFor and render.js featureTop / featureBottom. Usage: SITE=<site> node scripts/test-newsletter-feature.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
// SITE from the environment, else the first site that has a feature file.
const has = (s) => fs.existsSync(path.join(__dirname, '..', 'sites', s, '_data/newsletterfeature.json'));
process.env.SITE = has(process.env.SITE || '') ? process.env.SITE : ['lenches', 'harvington'].find(has);
const { siteConfig } = require('../lib/site');
const SITE_URL = siteConfig().url;
const { select } = require('./newsletter/select');
const { render } = require('./newsletter/render');

const DIR = path.join(__dirname, '..', 'sites', process.env.SITE);
const features = JSON.parse(fs.readFileSync(path.join(DIR, '_data/newsletterfeature.json'), 'utf8'));
for (const [k, e] of Object.entries(features.entries)) {
  assert(/^\d{4}-\d{2}-\d{2}$/.test(k), `date ${k}`);
  for (const f of [e.bottom.image, e.bottom.url]) assert(fs.existsSync(path.join(DIR, f)), `${f} is in the repo`);
}
const D = '2026-12-24';
const base = { issueDate: D, pending: [], whatson: { events: [], notices: [], regulars: [] }, bins: {}, issues: [], settings: {}, sources: [], jpegFor: (p) => `${SITE_URL}${p}` };
const plain = select(base);
assert(!('feature' in plain), 'no file: no field');
assert(!('feature' in select({ ...base, issueDate: '2026-12-31', features })), 'other issue: no field');
assert(!('feature' in select({ ...base, features, jpegFor: () => '' })), 'picture missing: no field');
const bad = JSON.parse(JSON.stringify(features));
bad.entries[D].bottom.url = 'https://evil.example/x.pdf';
assert(!('feature' in select({ ...base, features: bad })), 'outside link refused');

const model = select({ ...base, features });
const { top, bottom } = model.feature;
const a = render(model);
const pdf = `${SITE_URL}${bottom.url}`;
const at = (s) => { const i = a.html.indexOf(s); assert(i > 0, `html has ${s}`); return i; };
assert(at(top.heading) < at('BINS THIS WEEK') && at('BINS THIS WEEK') < at(bottom.src) && at(bottom.src) < at('Got news for next week?'), 'top first, picture last');
assert.strictEqual(a.html.split(`href="${pdf}"`).length, 3, 'button and picture both open the PDF');
assert(a.html.includes('OpenStreetMap contributors'), 'map credit shown');
assert(a.text.includes(top.text) && a.text.includes(`${bottom.button}: ${pdf}`), 'text version');
// A snapshot without the field renders exactly as one that never had it.
const { feature, ...older } = model;
assert.strictEqual(render(older).html, render(plain).html, 'older snapshot unchanged');
assert.strictEqual(render(older).hash, render(plain).hash, 'older hash unchanged');
console.log('test-newsletter-feature: all checks passed');
