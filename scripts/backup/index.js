// scripts/backup/index.js
// Daily copy of this site's pipeline Sheet (22 Dec 2026, from the repo review: Harvington's Sheet
// had no backup, and nothing checked the Lenches' own nightly copy, an Apps Script). Run by
// diagnostic.yml for every site, just before the checks, which then report a missing copy
// (backupProblem). Seven spreadsheets per site, one per UK weekday (lib/backups.json), so a week
// of copies is kept and nothing needs tidying.
//   Each tab is copied whole (values, formats, hidden columns) into today's spreadsheet; the
//   copies' row counts are checked against the live Sheet; only then, in one all-or-nothing step,
//   last week's tabs are deleted, the new ones take their names and the title gets the time made.
//   A run that fails half way leaves last week's copy as it was, plus unused "Copy of" tabs the
//   next run clears.
// To restore: open the day's copy in the Drive folder and copy the rows or tab back by hand.
// The live Sheet is only ever read. Logs print counts only (public).
// Env: SITE, GOOGLE_SA_KEY.
'use strict';

const { SITE, SITES, siteConfigFor } = require('../../lib/site');
const g = require('../ingest/google');
const BACKUPS = require('../../lib/backups.json');

const TZ = 'Europe/London';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MAX_AGE_HOURS = 26;
const PACE_MS = Number(process.env.BACKUP_PACE_MS || 1100); // Google allows 60 writes a minute
const RETRY_MS = Number(process.env.BACKUP_RETRY_MS || 20000);
const TRIES = 5;

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const quoted = (title) => `'${title.replace(/'/g, "''")}'`;
const weekday = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(ms).slice(0, 3);
const stamp = (ms) => new Date(ms).toLocaleString('sv-SE', { timeZone: TZ }).slice(0, 16);

// google.js retries reads only; a repeated copy just leaves a spare tab, so copies can retry too.
async function retry(fn) {
  for (let n = 1; ; n += 1) {
    try { return await fn(); } catch (err) {
      const code = Number((err.response && err.response.status) || err.code);
      if (n >= TRIES || !(code === 429 || code >= 500)) throw err;
      await sleep(RETRY_MS * n);
    }
  }
}

const tabsOf = async (api, id) => {
  const { data } = await api.get({ spreadsheetId: id, fields: 'properties.title,sheets.properties(sheetId,title,index)' });
  return { title: data.properties.title, tabs: (data.sheets || []).map((s) => s.properties) };
};
// Rows with anything in them, per tab, in the order asked for.
const rowCounts = async (api, id, titles) => {
  const { data } = await api.values.batchGet({ spreadsheetId: id, ranges: titles.map(quoted) });
  return (data.valueRanges || []).map((v) => (v.values || []).length);
};

async function backUp({ site = SITE, now = Date.now(), api = g.sheetsApi().spreadsheets } = {}) {
  const cfg = BACKUPS[site];
  const from = String(siteConfigFor(site).sheetId || '').trim();
  const to = cfg[weekday(now)];
  if (!from || !to || SITES.some((s) => siteConfigFor(s).sheetId === to)) throw new Error(`No backup spreadsheet for ${site}`);
  const source = await tabsOf(api, from);
  const old = await tabsOf(api, to);
  if (!old.title.startsWith(cfg.prefix)) throw new Error('The backup spreadsheet has an unexpected title; nothing written');

  const before = await rowCounts(api, from, source.tabs.map((t) => t.title));
  const made = [];
  for (const t of source.tabs) {
    const { data } = await retry(() => api.sheets.copyTo({
      spreadsheetId: from, sheetId: t.sheetId, requestBody: { destinationSpreadsheetId: to },
    }));
    made.push(data);
    await sleep(PACE_MS);
  }
  const after = await rowCounts(api, to, made.map((m) => m.title));
  const short = source.tabs.filter((t, i) => !(after[i] >= before[i]));
  if (short.length) throw new Error(`${short.length} tab(s) copied with rows missing (${short.map((t) => t.title).join(', ')}); last week's copy kept`);

  const keep = new Set(made.map((m) => m.sheetId));
  const stale = (await tabsOf(api, to)).tabs.filter((t) => !keep.has(t.sheetId));
  await retry(() => api.batchUpdate({
    spreadsheetId: to,
    requestBody: {
      requests: [
        ...stale.map((t) => ({ deleteSheet: { sheetId: t.sheetId } })),
        ...made.map((m, i) => ({
          updateSheetProperties: { properties: { sheetId: m.sheetId, title: source.tabs[i].title, index: i }, fields: 'title,index' },
        })),
        { updateSpreadsheetProperties: { properties: { title: `${cfg.prefix} ${weekday(now)}, made ${stamp(now)}` }, fields: 'title' } },
      ],
    },
  }));
  const rows = after.reduce((a, n) => a + n, 0);
  console.log(`${site}: ${made.length} tabs, ${rows} rows backed up to the ${weekday(now)} copy.`);
  return { tabs: made.length, rows };
}

// Is there a copy from the last MAX_AGE_HOURS? '' or the problem, for the daily diagnostic.
async function backupProblem({ site = SITE, now = Date.now(), api = g.sheetsApi().spreadsheets } = {}) {
  const titles = await Promise.all(DAYS.map((d) => api.get({ spreadsheetId: BACKUPS[site][d], fields: 'properties.title' }).then((r) => r.data.properties.title)));
  const newest = titles.map((t) => (/, made (\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/.exec(t) || [])[1]).filter(Boolean).sort().pop();
  // UK wall-clock stamps, so they compare as text.
  if (newest && newest >= stamp(now - MAX_AGE_HOURS * 3600000)) return '';
  return `Backup: no copy of the Sheet in the last ${MAX_AGE_HOURS} hours`;
}

if (require.main === module) {
  backUp().catch((err) => {
    console.error('Backup failed:', (err && err.message) || err);
    process.exit(1);
  });
}

module.exports = { backUp, backupProblem, weekday, stamp };
