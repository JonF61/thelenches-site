// worker/test/sources.test.mjs
// Offline tests for admin/sources.js (Site visitors → Where visitors come from): secrets
// missing, the GraphQL request, and grouping Cloudflare's answer (mocked).
// Run: node --test worker/test/sources.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { visitorSources, parseSources, sourceName } from '../src/admin/sources.js';

const row = (count, visits, dims) => ({ count, sum: { visits }, dimensions: dims });
const answer = {
  data: { viewer: { accounts: [{
    total: [{ count: 900, sum: { visits: 300 } }],
    referrers: [
      row(500, 0, { refererHost: 'thelenches.org.uk' }),
      row(200, 120, { refererHost: '' }),
      row(90, 70, { refererHost: 'l.facebook.com' }),
      row(40, 30, { refererHost: 'm.facebook.com' }),
      row(50, 40, { refererHost: 'www.google.com' }),
      row(10, 0, { refererHost: 'example.org' }),
      row(5, 3, { refererHost: 'www.worcestershire.gov.uk' }),
    ],
    devices: [row(600, 200, { deviceType: 'mobile' }), row(250, 80, { deviceType: 'desktop' }), row(50, 20, { deviceType: 'tablet' })],
    countries: [row(850, 280, { countryName: 'GB' }), row(50, 20, { countryName: '' })],
  }] } },
};

test('source names', () => {
  assert.equal(sourceName('', 'thelenches.org.uk'), 'Direct');
  assert.equal(sourceName('www.thelenches.org.uk', 'thelenches.org.uk'), '');
  assert.equal(sourceName('lm.facebook.com'), 'Facebook');
  assert.equal(sourceName('www.google.co.uk'), 'Google');
  assert.equal(sourceName('www.bing.com'), 'Bing');
  assert.equal(sourceName('www.Evesham-Journal.co.uk'), 'evesham-journal.co.uk');
});

test('groups referrers by visits, merges hosts, names devices', () => {
  const s = parseSources(answer, 7, 'thelenches.org.uk');
  assert.equal(s.views, 900);
  assert.equal(s.visits, 300);
  assert.deepEqual(s.referrers.map((x) => [x.name, x.visits]), [
    ['Direct', 120], ['Facebook', 100], ['Google', 40], ['worcestershire.gov.uk', 3]]);
  assert.deepEqual(s.devices.map((x) => [x.name, x.visits, x.views]), [['Phone', 200, 600], ['Computer', 80, 250], ['Tablet', 20, 50]]);
  assert.deepEqual(s.countries.map((x) => x.name), ['GB', 'Unknown']);
});

test('GraphQL errors are thrown', () => {
  assert.throws(() => parseSources({ errors: [{ message: 'bad' }] }, 7, 'x'), /bad/);
});

test('off until both secrets are set; asks for the chosen period and this host', async () => {
  assert.deepEqual(await visitorSources({ CF_ANALYTICS_TOKEN: 't' }), { off: true });
  const real = globalThis.fetch;
  let sent;
  globalThis.fetch = async (url, init) => { sent = JSON.parse(init.body).query; return new Response(JSON.stringify(answer), { status: 200 }); };
  try {
    const now = Date.parse('2026-12-06T12:00:00Z');
    const s = await visitorSources({ CF_ANALYTICS_TOKEN: 'tok', CF_ACCOUNT_ID: 'a'.repeat(32) }, 30, now);
    assert.equal(s.days, 30);
    assert.match(sent, /datetime_geq: "2026-11-06T12:00:00.000Z"/);
    assert.match(sent, /requestHost: "thelenches.org.uk"/);
    assert.match(sent, /refererHost/);
    assert.match(sent, /deviceType/);
    assert.match(sent, /countryName/);
    const odd = await visitorSources({ CF_ANALYTICS_TOKEN: 'tok', CF_ACCOUNT_ID: 'a'.repeat(32) }, 99, now);
    assert.equal(odd.days, 7);
  } finally {
    globalThis.fetch = real;
  }
});
