// worker/test/sources.test.mjs
// Offline tests for admin/sources.js (Site visitors → Where visitors come from): secrets
// missing, the GraphQL request, and grouping Cloudflare's answer (mocked).
// Run: node --test worker/test/sources.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { visitorSources, parseSources, sourceName, parseSpeed, withNewsletter } from '../src/admin/sources.js';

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
    landing: [row(400, 150, { requestPath: '/' }), row(300, 0, { requestPath: '/bins/' }), row(80, 60, { requestPath: '/events/' })],
    browsers: [row(500, 150, { userAgentBrowser: 'Safari' }), row(400, 150, { userAgentBrowser: 'Chrome' })],
    systems: [row(500, 150, { userAgentOS: 'iOS' }), row(400, 150, { userAgentOS: '' })],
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
  assert.deepEqual(s.landing.map((x) => [x.name, x.visits]), [['/', 150], ['/events/', 60]]);
  assert.deepEqual(s.browsers.map((x) => x.name), ['Safari', 'Chrome']);
  assert.deepEqual(s.systems.map((x) => x.name), ['iOS', 'Unknown']);
});

const speedAnswer = { data: { viewer: { accounts: [{
  all: [{ count: 900, quantiles: { pageLoadTimeP50: 1234000, pageLoadTimeP75: 2650000 } }],
  pages: [
    { count: 300, quantiles: { pageLoadTimeP50: 1000000, pageLoadTimeP75: 1500000 }, dimensions: { requestPath: '/' } },
    { count: 20, quantiles: { pageLoadTimeP50: 3000000, pageLoadTimeP75: 4560000 }, dimensions: { requestPath: '/events/' } },
    { count: 3, quantiles: { pageLoadTimeP50: 9000000, pageLoadTimeP75: 9900000 }, dimensions: { requestPath: '/rare/' } },
    { count: 50, quantiles: { pageLoadTimeP50: -1, pageLoadTimeP75: -1 }, dimensions: { requestPath: '/unknown/' } },
  ],
}] } } };

test('page speed in seconds, slowest pages with enough loads', () => {
  const sp = parseSpeed(speedAnswer);
  assert.equal(sp.median, 1.2);
  assert.equal(sp.p75, 2.7);
  assert.equal(sp.loads, 900);
  assert.deepEqual(sp.slowest.map((x) => [x.path, x.p75]), [['/events/', 4.6], ['/', 1.5]]);
});

test('newsletter clicks become a referrer row, out of Direct', () => {
  const r = withNewsletter([{ name: 'Direct', views: 200, visits: 120 }, { name: 'Facebook', views: 130, visits: 100 }], 40);
  assert.deepEqual(r.map((x) => [x.name, x.visits]), [['Facebook', 100], ['Direct', 80], ['Newsletter', 40]]);
  assert.deepEqual(withNewsletter([{ name: 'Direct', views: 5, visits: 5 }], 9).map((x) => x.name), ['Newsletter']);
  assert.equal(withNewsletter([], 0).length, 0);
});

test('GraphQL errors are thrown', () => {
  assert.throws(() => parseSources({ errors: [{ message: 'bad' }] }, 7, 'x'), /bad/);
});

test('off until both secrets are set; asks for the chosen period and this host', async () => {
  assert.deepEqual(await visitorSources({ CF_ANALYTICS_TOKEN: 't' }), { off: true });
  const real = globalThis.fetch;
  let sent;
  let sql = '';
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('analytics_engine')) { sql = init.body; return new Response(JSON.stringify({ data: [{ n: 30 }] }), { status: 200 }); }
    const q = JSON.parse(init.body).query;
    if (q.includes('rumPerformance')) return new Response(JSON.stringify({ errors: [{ message: 'unknown field' }] }), { status: 200 });
    sent = q;
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  try {
    const now = Date.parse('2026-12-06T12:00:00Z');
    const s = await visitorSources({ CF_ANALYTICS_TOKEN: 'tok', CF_ACCOUNT_ID: 'a'.repeat(32) }, 30, now);
    assert.equal(s.days, 30);
    assert.match(sent, /datetime_geq: "2026-11-06T12:00:00.000Z"/);
    assert.match(sent, /requestHost: "thelenches.org.uk"/);
    assert.match(sent, /refererHost/);
    assert.match(sent, /deviceType/);
    assert.match(sent, /countryName/);
    assert.match(sent, /userAgentBrowser/);
    assert.match(sent, /userAgentOS/);
    assert.deepEqual(s.speed, { error: 'unknown field' }, 'a speed refusal leaves the rest');
    assert.equal(s.newsletter, 30);
    assert.match(sql, /blob1 = 'click' AND blob4 = '' AND blob3 LIKE '%:\/\/thelenches.org.uk%' AND timestamp > NOW\(\) - INTERVAL '30' DAY/);
    assert.deepEqual(s.referrers.map((x) => [x.name, x.visits]), [['Facebook', 100], ['Direct', 90], ['Google', 40], ['Newsletter', 30], ['worcestershire.gov.uk', 3]]);
    const odd = await visitorSources({ CF_ANALYTICS_TOKEN: 'tok', CF_ACCOUNT_ID: 'a'.repeat(32) }, 99, now);
    assert.equal(odd.days, 7);
  } finally {
    globalThis.fetch = real;
  }
});
