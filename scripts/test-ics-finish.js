// Offline test: calendar times read a finish time written apart from the start (16 Dec 2026, Rimmer).
// Run: node scripts/test-ics-finish.js
'use strict';
const assert = require('assert');
const { startTime, eventIcs, googleCalendarUrl } = require('../lib/ics');
const t = (s) => startTime(s);
assert.deepStrictEqual(t('Tickets go on sale at 7.15pm and eyes down is at 8pm, finishing at 11pm.'), { start: 19 * 60 + 15, end: 23 * 60 });
assert.deepStrictEqual(t('From 7.30pm until 10pm.'), { start: 19 * 60 + 30, end: 22 * 60 });
assert.deepStrictEqual(t('7.15 for 7.30pm, ends about 9.30pm.'), { start: 19 * 60 + 15, end: 21 * 60 + 30 });
assert.deepStrictEqual(t('Doors open from 4.30pm and DJ Bazza from 7pm.'), { start: 16 * 60 + 30, end: null }, 'no finish given');
assert.deepStrictEqual(t('From 7pm. Booking closes at 5pm.'), { start: 19 * 60, end: null }, 'a finish before the start is not one');
assert.deepStrictEqual(t('10am to noon'), { start: 600, end: 720 });
// "until midnight" (20 Dec 2026, Rimmer): ends at 00:00 the next day.
assert.deepStrictEqual(t('a DJ plays from 7.30pm until midnight'), { start: 19 * 60 + 30, end: 24 * 60 });
assert.deepStrictEqual(t('8pm to midnight'), { start: 20 * 60, end: 24 * 60 });
assert.deepStrictEqual(t('From 7pm until late.'), { start: 19 * 60, end: null });
const nye = { date: '2026-12-31', title: 'Party — Club', body: 'A DJ plays from 7.30pm until midnight.' };
const ics = eventIcs(nye, { id: 'x', url: 'https://example.org/' });
assert.ok(ics.includes('DTSTART:20261231T193000') && ics.includes('DTEND:20270101T000000'), ics);
assert.ok(googleCalendarUrl(nye, { url: 'https://example.org/' }).includes('dates=20261231T193000%2F20270101T000000'));
// No finish given (28 Dec 2026, Jon): the start time only, never a made-up hour.
const party = { date: '2027-01-23', title: 'Party — Club', body: 'Saturday 23 January, 7pm.' };
const only = eventIcs(party, { id: 'y', url: 'https://example.org/' });
assert.ok(only.includes('DTSTART:20270123T190000') && !only.includes('DTEND'), only);
assert.ok(googleCalendarUrl(party, { url: 'https://example.org/' }).includes('dates=20270123T190000%2F20270123T190000'));
console.log('ics finish: all tests passed');
