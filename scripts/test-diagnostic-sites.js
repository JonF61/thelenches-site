// The Lenches' daily diagnostic carries Harvington's problems (22 Dec 2026).
// Offline: Google is mocked. Run: node scripts/test-diagnostic-sites.js
'use strict';
process.env.SITE = 'lenches';
const assert = require('assert');
const g = require('./ingest/google');
const { checkOtherSites, problems, notes } = require('./diagnostic');

const stamp = (ms) => new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/London' }).slice(0, 16);
const go = async (read) => {
  problems.length = 0; notes.length = 0;
  g.readOtherTable = async (site, tab) => { assert.deepStrictEqual([site, tab], ['harvington', 'Health']); return read(); };
  await checkOtherSites();
  return [...problems];
};

(async () => {
  const now = Date.now();
  assert.deepStrictEqual(await go(() => [{ date: stamp(now), status: 'OK', problems: '', fixes: '' }]), []);
  assert.deepStrictEqual(
    await go(() => [{ date: stamp(now - 86400000), problems: 'old' }, { date: stamp(now), problems: 'A | B', fixes: 'requeued m1' }]),
    ['Harvington: A', 'Harvington: B'], 'the newest row only, each problem named',
  );
  assert.ok(notes.some((n) => /requeued m1/.test(n)), 'fixes noted');
  const missing = ['Harvington: its daily checks did not finish'];
  assert.deepStrictEqual(await go(() => []), missing, 'no row at all');
  assert.deepStrictEqual(await go(() => [{ date: stamp(now - 86400000), problems: '' }]), missing, "yesterday's row is not today's check");
  assert.deepStrictEqual(await go(() => { throw new Error('403'); }), ['Harvington: Google Sheet unreadable']);
  console.log('test-diagnostic-sites: all passed');
})().catch((err) => { console.error(err); process.exit(1); });
