// The watchdog covers every site (22 Dec 2026): ingestion, website and Thursday newsletter build.
// Also: a site whose Settings can't be read still gets its scheduled newsletter run.
// Run: node worker/test/watchdog.test.mjs
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import worker from '../src/index.js';

const env = { REPO: 'x/y', DISPATCH_TOKEN: 'x', SCHEDULE: 'on', SITE_URL: 'https://thelenches.org.uk/', SHEET_ID: 'sheet',
  GOOGLE_SA_KEY: JSON.stringify({ client_email: 'sa@example.org', private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) }) };
const realNow = Date.now;
let runs = {};
let down = '';
let holiday = ''; // Settings holiday_mode on both Sheets; '' = Settings can't be read
let sent = [];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('oauth2')) return json({ access_token: 't', expires_in: 3600 });
  if (u.includes('sheets.googleapis.com')) return holiday ? json({ values: [['key', 'value'], ['holiday_mode', holiday], ['newsletter_mode', 'live']] }) : json({}, 403);
  if (u.endsWith('/dispatches')) { sent.push(JSON.parse(opts.body)); return new Response(null, { status: 204 }); }
  const m = /workflows\/([a-z-]+\.yml)\/runs(?:\?event=(\w+))?/.exec(u);
  if (m) return json({ workflow_runs: (runs[m[1]] || []).filter((r) => !m[2] || m[2] === 'per_page' || r.event === m[2]) });
  if (/issues\?state=open/.test(u)) return json([]);
  if (/api\.github\.com/.test(u)) return json({});
  return new Response('', { status: down && u.includes(down) ? 503 : 200 });
};
console.log = () => {}; console.error = () => {};

async function fire(cron, iso) {
  sent = [];
  Date.now = () => Date.parse(iso);
  const waits = [];
  await worker.scheduled({ cron, scheduledTime: Date.parse(iso) }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.allSettled(waits);
  Date.now = realNow;
  return sent;
}
const WATCH = '23 */3 * * *';
const problems = async (iso) => (await fire(WATCH, iso)).filter((b) => b.event_type === 'watchdog-alert').flatMap((b) => b.client_payload.problems);
const run = (site, at, event = 'repository_dispatch') => ({ display_title: site ? `X (${site})` : 'X', created_at: at, event });

const TUE = '2026-12-22T12:23:00Z';
const good = () => ({
  'ingest.yml': [run('lenches', '2026-12-22T12:17:00Z'), run('harvington', '2026-12-22T12:17:00Z')],
  'diagnostic.yml': [run('', '2026-12-22T05:17:00Z')],
});
runs = good();
assert.deepEqual(await problems(TUE), [], 'all well');

runs['ingest.yml'].pop();
assert.deepEqual(await problems(TUE), ['No automatic ingestion run for Harvington found at all'], 'the Lenches runs no longer hide a quiet Harvington');
runs['ingest.yml'] = [run('', '2026-12-22T12:17:00Z')];
assert.deepEqual(await problems(TUE), [], 'runs from before the site was in the name count for both');

runs = good(); down = 'harvingtonvillage.org.uk';
assert.deepEqual(await problems(TUE), ['Website for Harvington returned HTTP 503']);
down = '';

const THU = '2026-12-24T09:23:00Z';
holiday = 'FALSE';
runs = { 'ingest.yml': [run('', '2026-12-24T08:17:00Z')], 'diagnostic.yml': [run('', '2026-12-24T05:17:00Z')], 'newsletter.yml': [run('lenches', '2026-12-24T06:30:00Z')] };
assert.deepEqual(await problems(THU), [], 'holiday mode off: Jon builds it himself, so no alert');
holiday = 'TRUE';
const thu = await problems(THU);
assert.ok(thu.length === 1 && /No newsletter build for Harvington has started today/.test(thu[0]) && /site harvington/.test(thu[0]), String(thu));

holiday = 'FALSE';
assert.deepEqual((await fire('0,30 * * * WED,THU', '2026-12-24T06:30:00Z')).filter((b) => b.event_type === 'newsletter'), [], 'holiday mode off: nothing built at 06:30');
// Settings that can't be read: the build is still started.
holiday = '';
const builds = (await fire('0,30 * * * WED,THU', '2026-12-24T06:30:00Z')).filter((b) => b.event_type === 'newsletter');
assert.deepEqual(builds.map((b) => b.client_payload.site || 'lenches'), ['lenches', 'harvington']);
process.stdout.write('watchdog: all passed\n');
