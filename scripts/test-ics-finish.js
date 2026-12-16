// Offline test: calendar times read a finish time written apart from the start (16 Dec 2026, Rimmer).
// Run: node scripts/test-ics-finish.js
'use strict';
const assert = require('assert');
const { startTime } = require('../lib/ics');
const t = (s) => startTime(s);
assert.deepStrictEqual(t('Tickets go on sale at 7.15pm and eyes down is at 8pm, finishing at 11pm.'), { start: 19 * 60 + 15, end: 23 * 60 });
assert.deepStrictEqual(t('From 7.30pm until 10pm.'), { start: 19 * 60 + 30, end: 22 * 60 });
assert.deepStrictEqual(t('7.15 for 7.30pm, ends about 9.30pm.'), { start: 19 * 60 + 15, end: 21 * 60 + 30 });
assert.deepStrictEqual(t('Doors open from 4.30pm and DJ Bazza from 7pm.'), { start: 16 * 60 + 30, end: null }, 'no finish given');
assert.deepStrictEqual(t('From 7pm. Booking closes at 5pm.'), { start: 19 * 60, end: null }, 'a finish before the start is not one');
assert.deepStrictEqual(t('10am to noon'), { start: 600, end: 720 });
console.log('ics finish: all tests passed');
