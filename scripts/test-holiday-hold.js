// Holiday mode still holds what Jon would want to see first, and an email whose items were added
// but never logged isn't added twice (22 Dec 2026). Also the newsletter build's guard against
// writing over a send. Offline. Run: node scripts/test-holiday-hold.js
'use strict';
process.env.GMAIL_USER = 'team@example.org';
const assert = require('assert');
const g = require('./ingest/google');
const { holidayHold, senderKnown, decideStatus, processMessage } = require('./ingest/index');
const { testRecipient, stopIfSent } = require('./newsletter/index');

(async () => {
  const good = { confidence: 0.9 };
  assert.strictEqual(decideStatus(good, 'approve', true), 'auto');
  assert.strictEqual(holidayHold(good), '');
  assert.match(holidayHold({ confidence: 0.1 }), /unsure/);
  assert.match(holidayHold({}), /unsure/, 'no confidence given');
  assert.match(holidayHold(good, { anonymous: true }), /anonymous/);
  assert.match(holidayHold(good, { knownSender: false }), /first item/);

  const ctx = {
    trusted: new Set(['hall@x.org']),
    existing: [{ from: 'Ann <Ann@x.org>', status: 'approved' }, { from: 'bob@x.org', status: 'pending' }, { from: 'cy@x.org', status: 'rejected' }],
    otherExisting: [{ from: 'dee@x.org', status: 'auto' }],
  };
  const known = ['ann@x.org', 'bob@x.org', 'cy@x.org', 'dee@x.org', 'hall@x.org', 'new@x.org', ''].map((a) => senderKnown(a, ctx));
  assert.deepStrictEqual(known, [true, false, false, true, true, false, false]);

  // Items already in Pending: nothing read by Claude, nothing written.
  g.getMessage = async (id) => ({ id, internalDate: Date.now(), fromAddress: 'ann@x.org' });
  g.appendRows = async () => { throw new Error('must not write'); };
  const again = { existing: [{ message_id: 'm1', source: 'Submissions' }, { message_id: 'm1' }], replies: [{ message_id: 'm1' }], replyErrors: 0 };
  const r = await processMessage('m1', again);
  assert.deepStrictEqual([r.status, r.items, again.replyErrors], ['ok', 2, 0]);
  const err = console.error; console.error = () => {};
  again.replies = [];
  await processMessage('m1', again);
  console.error = err;
  assert.strictEqual(again.replyErrors, 1, 'no reply drafted either: the run says so');

  g.readTable = async () => [{ issue_id: '2026-12-24', status: 'sending' }, { issue_id: '2026-12-31', status: 'tested' }];
  await assert.rejects(stopIfSent('2026-12-24'), (e) => e.sent === true);
  await stopIfSent('2026-12-31');
  assert.throws(() => testRecipient('someone@example.org'), /not the allowed/);
  assert.throws(() => testRecipient(''), /blank/);
  console.log('test-holiday-hold: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
