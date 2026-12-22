// Offline test: unsubscribing goes on Do Not Send, Holly emails Jon, and the tidy job deletes the row (14 Nov, 22 Dec).
// node scripts/test-unsubscribe-tidy.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const g = require('./ingest/google');
const { tellJon, applyListRequest, doNotSendRow, unsubscribedEmail, planTidy } = require('./ingest/subscriptions');
const { tidyEmail } = require('./newsletter/tidy-subscribers');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); pass++; console.log(`ok - ${m}`); };

(async () => {
  process.env.GMAIL_USER = 'team@example.org';
  const sent = [];
  const fake = {
    readSettings: async () => ({ settings: {} }),
    fromNameFor: () => 'The Lenches Website and Newsletter Team',
    sendMail: async (m) => { sent.push(m); return 'id'; },
  };

  await tellJon('GONE@example.com', 'link', 2, { g: fake });
  ok(sent.length === 1 && sent[0].to === 'team@example.org', 'one email to Jon');
  ok(/^Unsubscribed: gone@example\.com$/.test(sent[0].subject), 'subject names the address');
  ok(/unsubscribe link in the newsletter/.test(sent[0].text) && /rows \(2\)/.test(sent[0].text), 'says how and how many rows');
  ok(/Best wishes,\nHolly\nLenches website assistant/.test(sent[0].text), 'signed by Holly');

  const none = unsubscribedEmail('x@example.com', 'email', 0);
  ok(/by emailing website@/.test(none.text) && /no row in the Subscribers tab/.test(none.text), 'no-row wording');

  // Do Not Send gets its own date columns (blank until 22 Dec), and no row is deleted by number
  // outside the tidy job.
  const rec = doNotSendRow('a@x.com', { reason: 'r' }, '2026-12-22 09:05', [{ subscribed_date: '2026-10-01 10:00:00' }]);
  ok(rec.unsubscribed_date === '2026-12-22 09:05:00' && rec.subscribed_date === '2026-10-01 10:00:00', 'both dates kept');
  const appended = []; const deleted = [];
  g.readTable = async (tab) => (tab === 'Subscribers' ? [{ _row: 2, email: 'a@x.com', status: 'active' }] : []);
  g.appendRows = async (tab, rows) => { appended.push([tab, rows[0]]); };
  g.deleteRows = async (...a) => { deleted.push(a); return 1; };
  Object.assign(g, { readSettings: fake.readSettings, sendMail: fake.sendMail });
  const out = path.join(os.tmpdir(), `tidy-${process.pid}`);
  fs.writeFileSync(out, '');
  process.env.GITHUB_OUTPUT = out;
  const r = await applyListRequest('unsubscribe', 'A@x.com', '2026-12-22 09:05');
  ok(r.done === 'unsubscribed' && appended[0][0] === 'Do Not Send' && appended[0][1].unsubscribed_date, 'emailed unsubscribe: on Do Not Send, dated');
  ok(!deleted.length && fs.readFileSync(out, 'utf8') === 'tidy=true\n', 'the row is left for the tidy job, which is asked for');
  fs.rmSync(out);
  delete process.env.GITHUB_OUTPUT;
  for (const f of ['unsubscribe.yml', 'ingest.yml']) {
    const y = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', f), 'utf8');
    ok(/group: subscribers-tidy-/.test(y) && /outputs\.tidy == 'true'/.test(y), `${f}: tidy job in the shared queue`);
  }

  const plan = planTidy(
    [{ _row: 2, email: 'keep@example.com' }, { _row: 3, email: 'Off@example.com' }],
    [{ email: 'off@example.com' }, { email: '' }],
  );
  ok(plan.length === 1 && plan[0]._row === 3, 'tidy picks only rows on Do Not Send');

  const t = tidyEmail(['a@x.com', 'b@x.com']);
  ok(/deleted 2 rows/.test(t.text) && /- a@x\.com\n- b@x\.com/.test(t.text) && /2 unsubscribed people/.test(t.subject), 'tidy email lists them');

  console.log(`\n${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
