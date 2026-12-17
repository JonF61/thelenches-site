// Offline test for the newsletter subject line (11 Nov 2026): select.js subjectTeaser names up to two
// lead events (Lenches first, this week first, then by date); render.js builds
// "The Lenches Newsletter – 12 Nov: A, B and more"; old snapshots keep the date-only subject.
// Usage: node scripts/test-subject.js   (also prints the subject the current files give for 12 Nov)
'use strict';

const assert = require('assert');
const { select, shortName } = require('./newsletter/select');
const { render, subjectFor } = require('./newsletter/render');

let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };
const eq = (a, b, what) => { assert.strictEqual(a, b, what); checks += 1; };

eq(shortName("Liz's Quiz — Rous Lench Village Hall"), "Liz's Quiz", 'em dash');
eq(shortName('Bonfire and Fireworks Night - Bishampton'), 'Bonfire and Fireworks Night', 'hyphen');
eq(shortName('Pub night'), 'Pub night', 'no venue');
eq(shortName('Carols — Church: '), 'Carols', 'trailing');

const base = { pending: [], bins: {}, siteupdates: { entries: [] }, issues: [], settings: {}, sources: [], onthisday: { entries: {} }, jpegFor: () => '' };
const ev = (date, title, body = '') => ({ date, title, body });
const whatson = { notices: [{ title: 'Hall car park', body: 'Closed.' }], events: [
  ev('2026-11-13', 'Bingo — Norton Village Hall'),
  ev('2026-11-13', "Liz's Quiz — Rous Lench Village Hall"),
  ev('2026-11-21', 'Christmas Fayre — Church Lench Village Hall'),
  ev('2026-11-14', 'Craft with Community — St James\'s Church, Harvington'),
] };
const m = select({ ...base, whatson, issueDate: '2026-11-12' });
eq(m.subjectTeaser.join('|'), "Christmas Fayre|Liz's Quiz", 'broadest appeal first, Lenches before Harvington');
eq(render(m).subject, "The Lenches Newsletter – 12 Nov: Christmas Fayre, Liz's Quiz and more", 'subject with more');

const one = select({ ...base, whatson: { events: [ev('2026-11-13', "Liz's Quiz — Rous Lench Village Hall")], notices: [] }, issueDate: '2026-11-12' });
eq(render(one).subject, "The Lenches Newsletter – 12 Nov: Liz's Quiz", 'one item, no "and more"');

const two = select({ ...base, whatson: { events: [ev('2026-11-13', "Liz's Quiz — Rous Lench Village Hall"), ev('2026-11-21', 'Christmas Fayre — Church Lench Village Hall')], notices: [] }, issueDate: '2026-11-12' });
eq(render(two).subject, "The Lenches Newsletter – 12 Nov: Christmas Fayre and Liz's Quiz", 'two items only');

const none = select({ ...base, whatson: { events: [], notices: whatson.notices }, issueDate: '2026-11-12' });
eq(render(none).subject, 'The Lenches Newsletter – Thursday 12 November', 'no events = date only');
eq(subjectFor({ issueDate: '2026-11-05' }), 'The Lenches Newsletter – Thursday 5 November', 'old snapshot = date only');

const long = select({ ...base, whatson: { events: [ev('2026-11-13', 'A very long event name that goes on and on and on — Rous Lench'), ev('2026-11-14', 'Pub Night — Rous Lench Village Hall')], notices: [] }, issueDate: '2026-11-12' });
eq(long.subjectTeaser.join('|'), 'Pub Night', 'over-long names left out');

const dup = select({ ...base, whatson: { events: [ev('2026-11-13', 'Cash Bingo — The Lenches Club'), ev('2026-11-27', 'Cash Bingo — The Lenches Club')], notices: [] }, issueDate: '2026-11-12' });
eq(dup.subjectTeaser.join('|'), 'Cash Bingo', 'no repeats');
const andName = select({ ...base, whatson: { events: [ev('2026-11-13', "Liz's Quiz and pub night — Rous Lench Village Hall"), ev('2026-11-14', 'Bingo — Norton Village Hall')], notices: whatson.notices }, issueDate: '2026-11-12' });
eq(render(andName).subject, "The Lenches Newsletter – 12 Nov: Liz's Quiz and pub night, Bingo, and more", 'comma when a name has "and"');
const cancelled = select({ ...base, whatson: { events: [ev('2026-11-13', 'Cancelled: Christmas Fayre — The Lenches Pre-School'), ev('2026-11-14', 'Christmas Bingo — Norton Village Hall')], notices: [] }, issueDate: '2026-11-12' });
eq(cancelled.subjectTeaser.join('|'), 'Christmas Bingo', 'cancelled events never name the issue (10 Dec, Rimmer)');
eq((render(cancelled).html.match(/>Google Calendar</g) || []).length, 1, 'calendar links on the Bingo only, not the cancelled Fayre');
// Broad appeal (16 Dec, Jon): a small group's event never leads when anything broader is on.
const { subjectAppeal } = require('./newsletter/select');
ok(subjectAppeal('Tennis Get together') < 0 && subjectAppeal('Stitch and Chat') < 0 && subjectAppeal('Parish Council meeting') < 0, 'niche names score below zero');
ok(subjectAppeal('Carols with Avonbank Brass Band') > subjectAppeal('Glo-Quiz'), 'carols above a quiz');
const wk = (date, title) => ({ date, title, body: '' });
const dec = [wk('2026-12-17', 'Tennis Get together — The Lenches Club'), wk('2026-12-18', 'Home for Christmas — Rous Lench Village Hall'), wk('2026-12-19', 'Glo-Quiz — The Lenches Club'),
  wk('2026-12-20', "Candlelit Carol Service — St Peter's Church, Rous Lench"), wk('2026-12-21', 'Carols with Avonbank Brass Band — The Lenches Club'), wk('2026-12-23', 'Christmas Prize Bingo — The Lenches Club'),
  wk('2026-12-18', 'Golden Cross reopening party — Golden Cross, Harvington')];
const d17 = select({ ...base, whatson: { events: dec, notices: [] }, issueDate: '2026-12-17' });
eq(d17.subjectTeaser.join('|'), 'Carols with Avonbank Brass Band|Candlelit Carol Service', '17 Dec: carols, not tennis, and Lenches before a Harvington pub');
const hl = select({ ...base, whatson: { events: [...dec, { ...wk('2027-01-28', 'Neighbourhood Plan referendum — Lenches'), highlight: 'Vote', promoteFrom: '2026-12-10' }], notices: [] }, issueDate: '2026-12-17' });
eq(hl.subjectTeaser[0], 'Neighbourhood Plan referendum', 'a highlighted event leads');
const small = select({ ...base, whatson: { events: [wk('2026-12-17', 'Tennis Get together — The Lenches Club')], notices: [] }, issueDate: '2026-12-17' });
eq(small.subjectTeaser.join('|'), 'Tennis Get together', 'still named when it is the only event');
// Jon's own words (16 Dec, the panel's Subject line card): Settings newsletter_subject for this issue only.
const { subjectOptions, subjectStart } = require('./newsletter/render');
const own = select({ ...base, settings: { newsletter_subject: '2026-12-17|Carols, a quiz and a reopening party' }, whatson: { events: dec, notices: [] }, issueDate: '2026-12-17' });
eq(render(own).subject, 'The Lenches Newsletter – 17 Dec: Carols, a quiz and a reopening party', 'own words after the date');
const other = select({ ...base, settings: { newsletter_subject: '2026-12-10|Old words' }, whatson: { events: dec, notices: [] }, issueDate: '2026-12-17' });
eq(render(other).subject, render(d17).subject, "another issue's words are ignored");
ok(render(own).hash !== render(d17).hash, 'own words change the hash');
eq(subjectStart('2026-12-17'), 'The Lenches Newsletter – 17 Dec: ', 'fixed start');
const opts = subjectOptions(d17);
ok(opts.length === 3 && opts.every((o) => / and more$/.test(o)) && !opts.includes('Carols with Avonbank Brass Band, Candlelit Carol Service and more'), 'three other options, not the automatic one');
eq(opts[0], 'Carols with Avonbank Brass Band, Golden Cross reopening party and more', 'first option: top name with the third');
eq(subjectOptions(small).length, 0, 'no options with one event');
// A feed's road closure goes under Roads with its text; other feed stories stay under Elsewhere (10 Dec, Jon).
const feed = (id, title) => ({ id, title, status: 'approved', category: 'notice', body: 'Text.', received: '2026-11-10', decided_at: '2026-11-10', event_date: '2027-01-13', link_text: 'Read more', link_url: 'https://example.org/x', from: 'Harvington PC' });
const rssm = select({ ...base, pending: [feed('rss-a-1', 'Leys Road closure for tree work — Harvington'), feed('rss-b-1', 'Parish council meeting — Harvington')], whatson: { events: [], notices: [] }, issueDate: '2026-11-12' });
eq(rssm.roads.map((r) => r.title).join('|'), 'Leys Road closure for tree work — Harvington', 'feed road closure under Roads');
eq(rssm.elsewhere.map((r) => r.title).join('|'), 'Parish council meeting — Harvington', 'other feed stories under Elsewhere');
ok(render(m).hash !== render(none).hash, 'subject is in the hash');

// What the current files would give for 12 Nov (hand-written items only; Pending rows not included).
const { loadWhatson } = require('../lib/whatson');
const real = select({ ...base, whatson: loadWhatson(), issueDate: '2026-11-12' });
console.log(`12 Nov (hand-written items only): ${render(real).subject}`);
console.log(`test-subject: ${checks} checks passed`);
