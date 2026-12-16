// Offline test for the newsletter's "forward this" band (24 Nov 2026; dropped from both sites 16 Dec): select.js
// puts site.json forwardBand in the model as `forward`; render.js shows it just above Coming up (HTML
// and text); a site without it, and an older snapshot without `forward`, render exactly as before.
// Usage: node scripts/test-forward-band.js   and   SITE=harvington node scripts/test-forward-band.js
'use strict';

const assert = require('assert');
const { SITE, siteConfig } = require('../lib/site');
const { select, forwardBandFor } = require('./newsletter/select');
const { render } = require('./newsletter/render');

const base = { pending: [], bins: {}, siteupdates: { entries: [] }, issues: [], settings: {}, sources: [], onthisday: { entries: {} }, jpegFor: () => '' };
const whatson = { notices: [], events: [{ date: '2026-11-27', title: 'Quiz — Village Hall', body: 'From 7pm.' }] };
const m = select({ ...base, whatson, issueDate: '2026-11-26' });
const band = siteConfig().forwardBand;

assert.strictEqual(forwardBandFor({}), null);
assert.strictEqual(forwardBandFor({ forwardBand: { heading: 'x' } }), null, 'needs a body');

const host = SITE === 'harvington' ? 'harvingtonvillage\\.org\\.uk' : 'thelenches\\.org\\.uk';
const plainHost = SITE === 'harvington' ? 'harvingtonvillage.org.uk' : 'thelenches.org.uk';
// Both sites dropped the band from the 17 Dec 2026 issue (Jon, 16 Dec): no forwardBand, no `forward`.
{
  assert.strictEqual(band, undefined, `${SITE} has no forwardBand`);
  assert.ok(!('forward' in m), 'no forward in the model');
  assert.ok(!render(m).html.includes('Help us reach more'), 'no band in the email');
}
// A band, when configured, still renders above Coming up (older snapshots keep theirs).
{
  const f = { heading: 'Help us reach more of the Lenches', body: 'Please forward this.', line: 'Forwarded? Just [click here] to get your own copy.', url: '/newsletter/' };
  const out = render({ ...m, forward: f });
  const at = out.html.indexOf(f.heading);
  assert.ok(at > 0 && at < out.html.indexOf('Coming up'), 'band above Coming up');
  assert.ok(new RegExp('href="https://' + host + '/newsletter/" style="[^"]*font-weight:bold;text-decoration:underline;">click here</a> to get your own copy\\.').test(out.html), 'click here: bold, underlined link');
  assert.ok(out.text.includes(`Just click here to get your own copy.\nhttps://${plainHost}/newsletter/`), 'text version link');
}
// An older snapshot (no `forward`) renders the same as before the band existed.
const old = { ...m }; delete old.forward;
const withBand = render({ ...old, forward: { heading: 'H', body: 'B', button: 'Go', url: '/newsletter/' } });
assert.notStrictEqual(render(old).html, withBand.html);
assert.ok(!render(old).html.includes('>H</div>'));
console.log(`test-forward-band (${SITE}): all passed`);
