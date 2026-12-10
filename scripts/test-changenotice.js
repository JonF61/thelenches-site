// scripts/test-changenotice.js: telling the sender when their published submission changes
// (scripts/publish/changenotice.js, 10 Dec 2026). Offline.
'use strict';

const assert = require('assert');
const cn = require('../scripts/publish/changenotice');
const replies = require('../scripts/ingest/replies');
const live = require('../scripts/livenotice');

const ev = (id, extra = {}) => ({ id, title: 'Carol service — St Peter\'s', date: '2026-12-20', body: 'Carols from 6pm.', link: { text: 'More', url: 'https://a.example/x' }, ...extra });
const old = { events: [ev('p1'), ev('p2', { title: 'Quiz night — Hall' }), ev('p3', { title: 'Feed item' })], notices: [] };
const pendingRow = (id, m) => ({ id, message_id: m });
const ack = (m, extra = {}) => ({ type: 'ack', status: 'sent', message_id: m, thread_id: `t-${m}`, to: 'sue@example.org', subject: 'Re: Carols', body: 'Hi Sue,\n\nThanks…', ...extra });

// changesOf: plain words per field.
assert.deepEqual(cn.changesOf(ev('a'), ev('a')), []);
assert.deepEqual(cn.changesOf(ev('a'), ev('a', { body: 'Carols from 6.30pm.' })), ['the description now reads "Carols from 6.30pm."']);
assert.deepEqual(cn.changesOf(ev('a'), ev('a', { date: '2026-12-21' })), ['the date is now Monday 21 December']);
assert.deepEqual(cn.changesOf(ev('a'), ev('a', { link: undefined })), ["we've taken the link off"]);
assert.deepEqual(cn.changesOf(ev('a'), ev('a', { link2: { url: 'https://b.example/' } })), ['the second link now goes to https://b.example/']);
assert.ok(cn.changesOf(ev('a'), ev('a', { body: 'x '.repeat(400) }))[0].endsWith('…"'));
// Image or expiry changes alone are not reported.
assert.deepEqual(cn.changesOf(ev('a'), ev('a', { image: { url: '/x.webp' }, expires: '2027-01-01' })), []);

// owed: which notes, and which are left out.
const own = [
  { row: pendingRow('p1', 'm1'), item: ev('p1', { body: 'Carols from 6.30pm.' }), kind: 'event', road: false },
  { row: pendingRow('p2', 'm2'), item: ev('p2', { title: 'Quiz night — Village Hall' }), kind: 'event', road: false },
  { row: pendingRow('p3', 'rss:x'), item: ev('p3', { title: 'Feed item!' }), kind: 'event', road: false },
  { row: pendingRow('p4', 'm4'), item: ev('p4'), kind: 'event', road: false }, // new: not in old
];
const repliesRows = [
  ack('m1'),
  ack('m2'),
  // m2's sender asked for that change themselves.
  { type: 'change', change_status: 'applied', created_at: '2026-12-09 10:00', change: JSON.stringify({ source: 'p:p2' }) },
];
const r = cn.owed({ own, old, repliesRows, since: '2026-12-03 00:00' });
assert.equal(r.changed, 3);
assert.deepEqual(r.notes.map((n) => n.messageId), ['m1']);
assert.deepEqual(r.skipped, { 'sender asked for it': 1, 'not from an email': 1 });
// No acknowledgement sent: no thread, no note.
assert.deepEqual(cn.owed({ own: own.slice(0, 1), old, repliesRows: [], since: '' }).skipped, { 'no acknowledgement to reply to': 1 });

// The body: greeting from the ack, Jon-approved wording, link, signature.
const body = cn.bodyFor(r.notes[0], { fill: replies.fill, greetingFrom: live.greetingFrom, linkFor: () => 'https://thelenches.org.uk/events/#carol' });
assert.match(body, /^Hi Sue,\n\nWe've made a small change to "Carol service — St Peter's" on the website: the description now reads "Carols from 6\.30pm\."\. You can see it here: https:\/\/thelenches\.org\.uk\/events\/#carol\nIf anything isn't right, just reply to this email\.\n\nBest wishes,\nHolly/);

(async () => {
  // run: queues one awaiting row; a second run with that row present queues nothing.
  const appended = [];
  const g = {
    readSettings: async () => ({ settings: { replies_mode: 'live' } }),
    readTable: async () => [...repliesRows, ...appended],
    appendRows: async (tab, rows) => { assert.equal(tab, 'Replies'); appended.push(...rows); },
  };
  const args = { g, own, old, replies, greetingFrom: live.greetingFrom, linkFor: () => 'https://x/#a', londonDateTime: live.londonDateTimeForTest, now: Date.parse('2026-12-10T21:00:00Z') };
  assert.equal(await cn.run(args), 1);
  assert.equal(appended.length, 1);
  assert.equal(appended[0].status, 'awaiting');
  assert.equal(appended[0].type, 'changed');
  assert.equal(appended[0].thread_id, 't-m1');
  assert.equal(await cn.run(args), 0);
  assert.equal(appended.length, 1);
  // Replies not live: nothing.
  const off = { ...args, g: { ...g, readSettings: async () => ({ settings: { replies_mode: 'shadow' } }) } };
  assert.equal(await cn.run(off), 0);
  // Too many at once (a code change): nothing queued.
  const many = Array.from({ length: cn.MAX_CHANGED + 1 }, (_, i) => ({ row: pendingRow(`q${i}`, `n${i}`), item: ev(`q${i}`, { body: 'new' }), kind: 'event', road: false }));
  const oldMany = { events: many.map((m) => ev(m.item.id)), notices: [] };
  const appended2 = [];
  const g2 = { ...g, readTable: async () => many.map((m) => ack(m.row.message_id)), appendRows: async (t, rows) => appended2.push(...rows) };
  assert.equal(await cn.run({ ...args, g: g2, own: many, old: oldMany }), 0);
  assert.equal(appended2.length, 0);
  // A failure never throws (publishing goes on).
  assert.equal(await cn.run({ ...args, g: { readSettings: async () => { throw new Error('boom'); } } }), 0);
  console.log('changenotice: all tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
