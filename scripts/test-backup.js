// Daily copies of the pipeline Sheets (scripts/backup). Offline: a fake Sheets API.
// Run: node scripts/test-backup.js
'use strict';
process.env.BACKUP_PACE_MS = '0';
process.env.BACKUP_RETRY_MS = '0';
const assert = require('assert');
const { backUp, backupProblem } = require('./backup');
const BACKUPS = require('../lib/backups.json');
const { SITES, siteConfigFor } = require('../lib/site');

const NOW = Date.parse('2026-12-22T05:17:00Z'); // a Tuesday
const live = siteConfigFor('harvington').sheetId;
const tue = BACKUPS.harvington.Tue;

function fake({ lose = false, busy = 0, title = BACKUPS.harvington.prefix } = {}) {
  let next = 100;
  const files = {
    [live]: { title: 'Harvington Pipeline', tabs: [{ sheetId: 0, title: 'Pending', rows: 3 }, { sheetId: 5, title: "Jon's tab", rows: 2 }] },
  };
  for (const d of Object.keys(BACKUPS.harvington)) if (d !== 'prefix') files[BACKUPS.harvington[d]] = { title: `${title} ${d}`, tabs: [{ sheetId: 0, title: 'Pending', rows: 1 }] };
  const writes = [];
  const api = {
    get: async ({ spreadsheetId }) => ({ data: { properties: { title: files[spreadsheetId].title }, sheets: files[spreadsheetId].tabs.map((t) => ({ properties: { ...t } })) } }),
    values: {
      batchGet: async ({ spreadsheetId, ranges }) => ({ data: { valueRanges: ranges.map((r) => {
        const t = files[spreadsheetId].tabs.find((x) => `'${x.title.replace(/'/g, "''")}'` === r);
        assert.ok(t, `known tab ${r}`);
        return { values: Array(t.rows).fill(['x']) };
      }) } }),
    },
    sheets: {
      copyTo: async ({ spreadsheetId, sheetId, requestBody }) => {
        if (busy) { busy -= 1; throw Object.assign(new Error('quota'), { code: 429 }); }
        const dest = requestBody.destinationSpreadsheetId;
        writes.push(dest);
        const t = files[spreadsheetId].tabs.find((x) => x.sheetId === sheetId);
        const made = { sheetId: next++, title: `Copy of ${t.title}`, rows: lose ? 0 : t.rows };
        files[dest].tabs.push(made);
        return { data: { ...made } };
      },
    },
    batchUpdate: async ({ spreadsheetId, requestBody }) => {
      writes.push(spreadsheetId);
      const f = files[spreadsheetId];
      for (const r of requestBody.requests) {
        if (r.deleteSheet) f.tabs = f.tabs.filter((t) => t.sheetId !== r.deleteSheet.sheetId);
        if (r.updateSheetProperties) f.tabs.find((t) => t.sheetId === r.updateSheetProperties.properties.sheetId).title = r.updateSheetProperties.properties.title;
        if (r.updateSpreadsheetProperties) f.title = r.updateSpreadsheetProperties.properties.title;
      }
    },
  };
  return { files, api, writes };
}

(async () => {
  const log = console.log; console.log = () => {};
  const ids = SITES.flatMap((s) => Object.entries(BACKUPS[s]).filter(([k]) => k !== 'prefix').map(([, v]) => v));
  assert.strictEqual(new Set(ids).size, 14, 'seven different spreadsheets per site');
  assert.ok(!ids.some((id) => SITES.some((s) => siteConfigFor(s).sheetId === id)), 'never a live Sheet');

  const a = fake({ busy: 2 });
  const opts = { site: 'harvington', now: NOW };
  assert.match(await backupProblem({ ...opts, api: a.api }), /no copy/, 'no copy yet');
  assert.deepStrictEqual(await backUp({ ...opts, api: a.api }), { tabs: 2, rows: 5 });
  assert.deepStrictEqual(a.files[tue].tabs.map((t) => [t.title, t.rows]), [['Pending', 3], ["Jon's tab", 2]], "last week's tabs replaced");
  assert.ok(a.writes.every((id) => id === tue), "only today's copy is written");
  assert.strictEqual(await backupProblem({ ...opts, api: a.api }), '');
  assert.strictEqual(await backupProblem({ ...opts, now: NOW + 25 * 3600000, api: a.api }), '', 'still fresh next morning');
  assert.match(await backupProblem({ ...opts, now: NOW + 27 * 3600000, api: a.api }), /26 hours/, 'a missed day shows');

  const b = fake({ lose: true });
  await assert.rejects(backUp({ ...opts, api: b.api }), /rows missing/);
  assert.ok(b.files[tue].tabs.some((t) => t.title === 'Pending' && t.rows === 1), "a bad copy leaves last week's");

  const c = fake({ title: 'Something else' });
  await assert.rejects(backUp({ ...opts, api: c.api }), /unexpected title/);
  assert.strictEqual(c.writes.length, 0);
  console.log = log;
  console.log('test-backup: all passed');
})().catch((err) => { console.error(err); process.exit(1); });
