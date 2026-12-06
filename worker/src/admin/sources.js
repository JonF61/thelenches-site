// worker/src/admin/sources.js
// Site visitors → "Where visitors come from" (6 Dec 2026, Jon): referrers, devices and countries
// over the last 7 or 30 days, live from Cloudflare Web Analytics (no cookies; same secrets and
// GraphQL API as visitors.js). Read-only, totals only: nobody can be identified.
// 6 Dec (Jon, same day): plus landing pages, browsers, operating systems, page speed (its own
// request, so a refusal there leaves the rest) and newsletter link clicks to this site (the
// Worker's own counts in Analytics Engine, track.js), taken out of Direct.

import { DATASET, siteTag } from '../track.js';

import { API, hostFor, notCounted } from './visitors.js';

export const PERIODS = [7, 30];
const LIMIT = 50;

// Values go straight into the query: the account is checked as 32 hex characters, the dates
// are ISO stamps made here and the host comes from sites.js.
export function sourcesQuery(account, filter) {
  const f = `{ datetime_geq: "${filter.datetime_geq}", datetime_lt: "${filter.datetime_lt}", requestHost: "${filter.requestHost}" }`;
  const g = (name, dim) => `${name}: rumPageloadEventsAdaptiveGroups(limit: ${LIMIT}, filter: ${f}, orderBy: [count_DESC]) { count sum { visits } dimensions { ${dim} } }`;
  return `{
  viewer {
    accounts(filter: { accountTag: "${account}" }) {
      total: rumPageloadEventsAdaptiveGroups(limit: 1, filter: ${f}) { count sum { visits } }
      ${g('referrers', 'refererHost')}
      ${g('devices', 'deviceType')}
      ${g('countries', 'countryName')}
      ${g('landing', 'requestPath')}
      ${g('browsers', 'userAgentBrowser')}
      ${g('systems', 'userAgentOS')}
    }
  }
}`;
}

// Page speed: how long pages take to load for real visitors (microseconds; negative = not known).
export function speedQuery(account, filter) {
  const f = `{ datetime_geq: "${filter.datetime_geq}", datetime_lt: "${filter.datetime_lt}", requestHost: "${filter.requestHost}" }`;
  return `{
  viewer {
    accounts(filter: { accountTag: "${account}" }) {
      all: rumPerformanceEventsAdaptiveGroups(limit: 1, filter: ${f}) { count quantiles { pageLoadTimeP50 pageLoadTimeP75 } }
      pages: rumPerformanceEventsAdaptiveGroups(limit: ${LIMIT}, filter: ${f}, orderBy: [count_DESC]) { count quantiles { pageLoadTimeP50 pageLoadTimeP75 } dimensions { requestPath } }
    }
  }
}`;
}

const secs = (us) => (Number(us) > 0 ? Math.round(Number(us) / 100000) / 10 : null);
export const MIN_LOADS = 5; // a page's speed is shown only once it has this many loads

// -> { median, p75, loads, slowest: [{ path, median, p75, loads }] } (seconds, one decimal).
export function parseSpeed(j) {
  if (j && Array.isArray(j.errors) && j.errors.length) throw new Error(String(j.errors[0].message || 'GraphQL error'));
  const acc = j && j.data && j.data.viewer && j.data.viewer.accounts && j.data.viewer.accounts[0];
  if (!acc) throw new Error('no data for this account');
  const a = (acc.all || [])[0] || {};
  const q = (r) => r.quantiles || {};
  const slowest = (acc.pages || [])
    .map((r) => ({ path: String((r.dimensions && r.dimensions.requestPath) || '/'), loads: Number(r.count) || 0, median: secs(q(r).pageLoadTimeP50), p75: secs(q(r).pageLoadTimeP75) }))
    .filter((r) => r.loads >= MIN_LOADS && r.p75 !== null)
    .sort((x, y) => y.p75 - x.p75 || x.path.localeCompare(y.path))
    .slice(0, 5);
  return { loads: Number(a.count) || 0, median: secs(q(a).pageLoadTimeP50), p75: secs(q(a).pageLoadTimeP75), slowest };
}

// Newsletter link clicks to this site's pages over the period (Analytics Engine SQL, track.js).
export async function newsletterClicks(env, days, host) {
  const tag = siteTag(env.SITE);
  if (tag === null) return 0;
  const like = String(host).replace(/[^a-z0-9.-]/gi, '');
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
    body: `SELECT SUM(_sample_interval) AS n FROM ${DATASET} WHERE blob1 = 'click' AND blob4 = '${tag}' `
      + `AND blob3 LIKE '%://${like}%' AND timestamp > NOW() - INTERVAL '${Number(days)}' DAY`,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Analytics Engine: HTTP ${r.status}`);
  const row = ((JSON.parse(text) || {}).data || [])[0] || {};
  return Number(row.n) || 0;
}

// Newsletter clicks as a referrer row; they arrive with no referrer, so they come out of Direct.
export function withNewsletter(referrers, clicks) {
  if (!(clicks > 0)) return referrers;
  const out = referrers.map((x) => (x.name === 'Direct' ? { ...x, visits: Math.max(0, x.visits - clicks) } : x))
    .filter((x) => x.name !== 'Direct' || x.visits > 0);
  out.push({ name: 'Newsletter', views: clicks, visits: clicks });
  return out.sort((a, b) => b.visits - a.visits || b.views - a.views || a.name.localeCompare(b.name));
}

// A referring host as Jon would know it: www. dropped, Facebook's and Google's many hosts merged.
export function sourceName(host, own) {
  let h = String(host || '').trim().toLowerCase().replace(/^www\./, '');
  if (!h) return 'Direct';
  if (own && (h === own || h.endsWith('.' + own))) return '';
  if (/(^|\.)facebook\.com$|^fb\.me$/.test(h)) return 'Facebook';
  if (/(^|\.)instagram\.com$/.test(h)) return 'Instagram';
  if (/^google\.[a-z.]+$|(^|\.)googleusercontent\.com$/.test(h)) return 'Google';
  if (/(^|\.)bing\.com$/.test(h)) return 'Bing';
  if (/(^|\.)duckduckgo\.com$/.test(h)) return 'DuckDuckGo';
  if (/(^|\.)yahoo\.com$/.test(h)) return 'Yahoo';
  if (/(^|\.)(t\.co|x\.com|twitter\.com)$/.test(h)) return 'X (Twitter)';
  if (/(^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|mail\.yahoo\.com)$/.test(h)) return 'Webmail';
  return h;
}

const DEVICE = { desktop: 'Computer', mobile: 'Phone', smartphone: 'Phone', tablet: 'Tablet' };
const tidy = (m) => [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.visits - a.visits || b.views - a.views || a.name.localeCompare(b.name));
function add(m, name, row) {
  if (!name) return;
  const v = m.get(name) || { views: 0, visits: 0 };
  v.views += Number(row.count) || 0;
  v.visits += Number(row.sum && row.sum.visits) || 0;
  m.set(name, v);
}

// The answer -> { days, views, visits, referrers, devices, countries: [{ name, views, visits }] }.
// Referrers count visits only (a visit starts from another site or none; clicks between our own
// pages are not visits), so our own host and rows with no visits are left out.
export function parseSources(j, days, own) {
  if (j && Array.isArray(j.errors) && j.errors.length) throw new Error(String(j.errors[0].message || 'GraphQL error'));
  const acc = j && j.data && j.data.viewer && j.data.viewer.accounts && j.data.viewer.accounts[0];
  if (!acc) throw new Error('no data for this account (check CF_ACCOUNT_ID)');
  const t = (acc.total || [])[0] || {};
  const dim = (r, k) => String((r.dimensions && r.dimensions[k]) || '');
  const refs = new Map();
  for (const r of acc.referrers || []) if (Number(r.sum && r.sum.visits) > 0) add(refs, sourceName(dim(r, 'refererHost'), own), r);
  const devs = new Map();
  for (const r of acc.devices || []) add(devs, DEVICE[dim(r, 'deviceType').toLowerCase()] || dim(r, 'deviceType') || 'Unknown', r);
  const land = new Map();
  for (const r of acc.landing || []) if (Number(r.sum && r.sum.visits) > 0) add(land, dim(r, 'requestPath') || '/', r);
  const brow = new Map();
  for (const r of acc.browsers || []) add(brow, dim(r, 'userAgentBrowser') || 'Unknown', r);
  const sys = new Map();
  for (const r of acc.systems || []) add(sys, dim(r, 'userAgentOS') || 'Unknown', r);
  const ctry = new Map();
  for (const r of acc.countries || []) add(ctry, dim(r, 'countryName') || 'Unknown', r);
  return {
    days,
    views: Number(t.count) || 0,
    visits: Number(t.sum && t.sum.visits) || 0,
    referrers: tidy(refs).slice(0, 15),
    devices: tidy(devs),
    countries: tidy(ctry).slice(0, 10),
    landing: tidy(land).slice(0, 10),
    browsers: tidy(brow).slice(0, 8),
    systems: tidy(sys).slice(0, 8),
  };
}

// { off } until both secrets are set; throws if Cloudflare refuses (the route shows the error).
export async function visitorSources(env, days = 7, now = Date.now()) {
  const token = String(env.CF_ANALYTICS_TOKEN || '').trim();
  const account = String(env.CF_ACCOUNT_ID || '').trim();
  if (!token || !account) return { off: true };
  if (notCounted(env)) return { off: true, notLive: true };
  if (!/^[0-9a-f]{32}$/i.test(account)) return { error: 'CF_ACCOUNT_ID is not a 32-character account ID' };
  const n = PERIODS.includes(Number(days)) ? Number(days) : 7;
  const host = hostFor(env);
  const filter = { datetime_geq: new Date(now - n * 86400000).toISOString(), datetime_lt: new Date(now).toISOString(), requestHost: host };
  const r = await fetch(API, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: sourcesQuery(account, filter) }),
  });
  if (!r.ok) throw new Error(`Cloudflare analytics: HTTP ${r.status}`);
  const out = parseSources(await r.json(), n, host.replace(/^www\./, ''));
  const [speed, clicks] = await Promise.all([
    fetch(API, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: speedQuery(account, filter) }),
    }).then(async (x) => {
      if (!x.ok) throw new Error(`Cloudflare analytics: HTTP ${x.status}`);
      return parseSpeed(await x.json());
    }).catch((e) => ({ error: e.message })),
    newsletterClicks(env, n, host.replace(/^www\./, '')).then((c) => ({ clicks: c })).catch((e) => ({ error: e.message })),
  ]);
  out.speed = speed;
  if (clicks.error) out.newsletterError = clicks.error;
  else {
    out.newsletter = clicks.clicks;
    out.referrers = withNewsletter(out.referrers, clicks.clicks);
  }
  return out;
}
