// Offline test for send.js retries and "sent with a warning" (10 Dec 2026).
// Mocks the Sheets client and Gmail: no network, no real sends.
'use strict';
const assert = require('assert');

process.env.APPROVAL_SIGNING_KEY = 'test-key';
process.env.WORKER_URL = 'https://example.invalid';
process.env.GOOGLE_SA_KEY = JSON.stringify({ client_email: 'x@example.invalid', private_key: 'k' });
process.env.SHEET_ID = 'test';

// In-memory Sends tab.
const HEADERS = ['issue_id', 'email', 'status', 'started_at', 'sent_at', 'gmail_id', 'run_id', 'notes'];
let table = [];
const { google } = require('googleapis');
google.auth.JWT = function JWT() {};
google.sheets = () => ({
  spreadsheets: {
    values: {
      get: async () => ({ data: { values: [HEADERS] } }),
      batchUpdate: async ({ requestBody }) => {
        for (const d of requestBody.data) {
          const m = d.range.match(/!([A-Z]+)(\d+)$/);
          const col = HEADERS[m[1].charCodeAt(0) - 65];
          const row = table.find((r) => r._row === Number(m[2]));
          row[col] = d.values[0][0];
        }
      },
    },
  },
});
const g = require('./ingest/google');
g.spreadsheetId = () => 'test';
g.readTable = async () => table.map((r) => ({ ...r }));
g.appendRows = async (tab, rows) => {
  for (const r of rows) table.push({ ...Object.fromEntries(HEADERS.map((h) => [h, ''])), ...r, _row: table.length + 2 });
};
g.getMessage = async () => ({ fromAddress: 'website@thelenches.org.uk' });

const { sendAll, isTemporary, warnOnly } = require('./newsletter/send');

const httpErr = (status, message) => Object.assign(new Error(message), { response: { status } });
const issue = { subject: 'Test', html: '<p>hi</p>', text: 'hi' };

async function run(targets, behaviour) {
  table = [];
  const attempts = {};
  g.sendMail = async ({ to }) => {
    attempts[to] = (attempts[to] || 0) + 1;
    const fail = behaviour(to, attempts[to]);
    if (fail) throw fail;
    return `id-${to}-${attempts[to]}`;
  };
  const res = await sendAll({ key: '2026-12-10', targets, issue, fromName: 'T', runId: 'r1', startedMs: Date.now(), waits: [1, 1], gapMs: 0 });
  return { res, attempts, rows: table };
}

(async () => {
  // Classification.
  assert.strictEqual(isTemporary(httpErr(503, 'backend')), true);
  assert.strictEqual(isTemporary(httpErr(500, 'x')), true);
  assert.strictEqual(isTemporary(httpErr(400, 'Invalid To header')), false);
  assert.strictEqual(warnOnly({ failed: 1, stuck: 0 }, 458), true);
  assert.strictEqual(warnOnly({ failed: 6, stuck: 0 }, 458), false, 'more than 5 fails the run');
  assert.strictEqual(warnOnly({ failed: 2, stuck: 0 }, 20), false, 'more than 2% of a small list fails the run');
  assert.strictEqual(warnOnly({ failed: 0, stuck: 0 }, 458), false);

  const list = ['a@x.uk', 'b@x.uk', 'c@x.uk', 'd@x.uk'];

  // A temporary failure succeeds on the first retry; others are sent once only.
  let t = await run(list, (to, n) => (to === 'b@x.uk' && n === 1 ? httpErr(503, 'backend error') : null));
  assert.deepStrictEqual([t.res.sent, t.res.failed, t.res.retried], [4, 0, 1]);
  assert.deepStrictEqual(t.attempts, { 'a@x.uk': 1, 'b@x.uk': 2, 'c@x.uk': 1, 'd@x.uk': 1 });
  assert.match(t.rows.find((r) => r.email === 'b@x.uk').notes, /retry 1/);

  // A permanent refusal is never retried.
  t = await run(list, (to) => (to === 'c@x.uk' ? httpErr(400, 'Invalid To header') : null));
  assert.deepStrictEqual([t.res.sent, t.res.failed, t.res.retried], [3, 1, 0]);
  assert.strictEqual(t.attempts['c@x.uk'], 1);
  assert.match(t.rows.find((r) => r.email === 'c@x.uk').notes, /^permanent: /);

  // A temporary failure that persists is tried three times in all, then left failed.
  t = await run(list, (to) => (to === 'd@x.uk' ? httpErr(500, 'backend error') : null));
  assert.deepStrictEqual([t.res.sent, t.res.failed, t.res.retried], [3, 1, 2]);
  assert.strictEqual(t.attempts['d@x.uk'], 3);
  assert.strictEqual(t.attempts['a@x.uk'], 1, 'delivered addresses are never resent');

  // No answer from Gmail (may have sent): stuck, never retried.
  t = await run(list, (to) => (to === 'd@x.uk' ? new Error('socket hang up') : null));
  assert.deepStrictEqual([t.res.sent, t.res.stuck, t.res.retried], [3, 1, 0]);
  assert.strictEqual(t.attempts['d@x.uk'], 1);

  console.log('test-newsletter-retry: all passed');
})().catch((err) => { console.error(err); process.exit(1); });
