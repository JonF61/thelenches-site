// Offline test for lib/newsletterwindow.js (31 Dec 2026, Jon): Coming up runs 14 days, or to the date
// newsletterwindow.json gives an issue; roadworks keep 14 days; Holly's issue dates agree.
'use strict';
const assert = require('assert');
const { eventsEnd } = require('../lib/newsletterwindow');
const { select } = require('./newsletter/select');
const nl = require('./ingest/nlissues');

assert.strictEqual(eventsEnd('2026-12-31'), '2027-01-31');
assert.strictEqual(eventsEnd('2027-01-07'), '2027-01-20', 'later issues: the usual 14 days');
assert.strictEqual(eventsEnd('2026-12-31', {}), '2027-01-13');
assert.strictEqual(eventsEnd('2026-12-31', { '2026-12-31': '2027-01-05' }), '2027-01-13', 'never shorter');
assert.strictEqual(eventsEnd('2026-12-31', { '2026-12-31': 'soon' }), '2027-01-13', 'a bad date is ignored');

const ev = (date, title, more = {}) => ({ date, title, body: 'Text.', ...more });
const row = (id, date, more = {}) => ({ id, status: 'approved', title: id, category: 'event', event_date: date, rewrite: 'Text.', received: '2026-11-01 10:00', decided_at: '2026-11-01 11:00', from: 'a@b.c', ...more });
const pick = (issueDate) => select({
  issueDate, bins: {}, siteupdates: { entries: [] }, issues: [], settings: {}, sources: [], onthisday: { entries: {} }, jpegFor: () => '',
  whatson: { notices: [], events: [ev('2027-01-13', 'In'), ev('2027-01-31', 'Last day'), ev('2027-02-01', 'Too late'), ev('2027-02-12', 'Saved', { saveTheDate: '2026-12-31' })] },
  pending: [row('Emailed', '2027-01-23'), row('Works', '2027-01-23', { category: 'notice', from: 'one.network' })],
});
const titles = (m) => m.events.map((e) => e.title).join('|');
const long = pick('2026-12-31');
assert.strictEqual(titles(long), 'In|Emailed|Last day|Saved');
assert.strictEqual(long.roads.length, 0, 'roadworks keep the 14-day window');
assert.strictEqual(titles(pick('2027-01-07')), 'In', 'the next issue is back to 14 days');

const at = Date.parse('2026-12-30T10:00:00Z');
assert.deepStrictEqual(nl.plan({ kind: 'event', date: '2027-01-30' }, at).issues, ['2026-12-31', '2027-01-21', '2027-01-28']);
console.log('test-newsletterwindow: all passed');
