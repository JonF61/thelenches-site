// Offline test for highlighted events (15 Dec 2026, Jon: the Neighbourhood Plan referendum):
// an event's "promoteFrom" puts it in every newsletter issue from that date to its own (past the
// 14-day window and the 3-issue limit), first in Coming up; "highlight" labels and outlines its card
// in the email, the text version and the site's events lists (event-card.njk).
// Usage: node scripts/test-highlight.js
'use strict';

const assert = require('assert');
const { select, whatsonKey } = require('./newsletter/select');
const { render } = require('./newsletter/render');

let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };

const base = { pending: [], bins: {}, siteupdates: { entries: [] }, settings: {}, sources: [], onthisday: { entries: {} }, jpegFor: () => '' };
const vote = { date: '2027-01-28', title: 'Referendum — The Lenches Club', body: 'Polling 7am to 10pm.', highlight: 'Important: please vote', promoteFrom: '2026-12-31' };
const quiz = { date: '2027-01-02', title: 'Quiz — Rous Lench Village Hall', body: 'From 7.30pm.' };
const whatson = { notices: [], events: [quiz, vote] };
const key = whatsonKey('events', vote);
const issuesSent = (n) => Array.from({ length: n }, (_, i) => ({ status: 'sent', issue_date: `2026-12-0${i + 1}`, item_keys: key }));

const before = select({ ...base, whatson, issues: [], issueDate: '2026-12-24' });
ok(!before.events.some((e) => e.highlight), 'not before promoteFrom');

const first = select({ ...base, whatson, issues: [], issueDate: '2026-12-31' });
ok(first.events[0].title === vote.title, 'promoted, and first in Coming up');
ok(first.events[0].highlight === 'Important: please vote', 'label carried');
ok(first.events[1].title === quiz.title, 'others follow');

const late = select({ ...base, whatson, issues: issuesSent(4), issueDate: '2027-01-28' });
ok(late.events.some((e) => e.title === vote.title), 'past the 3-issue limit');

const after = select({ ...base, whatson, issues: [], issueDate: '2027-02-04' });
ok(!after.events.some((e) => e.title === vote.title), 'gone after the day');

const plain = select({ ...base, whatson: { notices: [], events: [{ ...vote, highlight: undefined, promoteFrom: undefined }] }, issues: [], issueDate: '2026-12-31' });
ok(!plain.events.length, 'without promoteFrom it waits for the window');

const out = render(first);
ok(out.html.includes('IMPORTANT: PLEASE VOTE') || out.html.includes('Important: please vote'), 'label in the email');
ok(/border:2px solid/.test(out.html), 'outlined card');
ok(out.text.includes('*** IMPORTANT: PLEASE VOTE ***'), 'label in the text version');

console.log(`test-highlight: ${checks} checks passed`);
