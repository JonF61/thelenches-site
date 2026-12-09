// scripts/test-changereq.js: offline test of change requests in one step (scripts/ingest/changereq.js,
// 9 Dec 2026): finding the entry an email is about, Holly's proposed change checked (details from
// the sender's own email allowed, invented ones refused, one field once, remove alone), applying
// it to a repo file or a Pending row (stale-checked, safe to retry), and the Replies-row helpers.
// Sheet and Claude mocked; files in a temporary folder. Run: node scripts/test-changereq.js
'use strict';

const { SITE_REL } = require('../lib/site.js');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fix = require('./rimmer/fix');
const cr = require('./ingest/changereq');
const replies = require('./ingest/replies');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'changereq-'));
const put = (rel, obj, raw) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), raw || `${JSON.stringify(obj, null, 2)}\n`); };
const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
put(`${SITE_REL}/items/regulars.json`, {
  regulars: [
    { day: 'Tuesday', time: '6.30pm', what: 'Circuit class', where: 'Sports Field Pavilion' },
    { day: 'Wednesday', time: '10am', what: 'Knit and natter', where: 'Village Hall' },
  ],
});
put(`${SITE_REL}/items/events/2026-12-20-carols.json`, { date: '2026-12-20', title: 'Carols — Village Green', body: 'Carols round the tree from 6pm.' });
put(`${SITE_REL}/items/notices/council-note.json`, { title: 'Council note', body: 'The council meets on Monday.', official: true });
put(`${SITE_REL}/_data/eat.json`, { places: [] });
put(`${SITE_REL}/_data/trades.json`, { trades: [] });
put(`${SITE_REL}/_data/pipeline.json`, { events: [], notices: [{ id: 'p9', title: 'Lost cat' }] });
const pending = [{ _row: 4, id: 'p9', title: 'Lost cat', summary: 'Grey cat missing near the church.', category: 'notice', link_text: '', link_url: '' }];

const subject = 'Regular activities: Circuit class';
const said = 'Please add\n"Open to all. Membership not required"\nContact: 07700 900123, circuits@example.org\nCost: £6\nThanks\nSam';
const all = fix.sources({ root, pending });
const today = '2026-12-09';

// The entry the email is about comes first; site updates, the bin line and others' kinds are left out.
const cands = cr.candidatesFor({ subject, said }, all);
assert.equal(cands[0].key, 'r:0');
assert.ok(cands.every((c) => cr.KINDS.includes(c.kind)));

// Several fields of one entry, details from their email: allowed.
const good = {
  source: 'r:0',
  changes: [
    { field: 'forWho', new_value: 'Open to all. Membership not required' },
    { field: 'phone', new_value: '07700 900123' },
    { field: 'email', new_value: 'circuits@example.org' },
    { field: 'cost', new_value: '£6' },
  ],
  summary: "The Circuit class entry now says it's open to all, with the cost and how to get in touch.",
};
const ok = cr.checkChanges(good, cands, { subject, said, today });
assert.equal(ok.ok, true, ok.reason);
assert.equal(ok.changes.length, 4);
assert.deepEqual(ok.changes[1], { field: 'phone', old: '', new: '07700 900123' });

// A detail not in their email or the entry is refused.
const invented = cr.checkChanges({ ...good, changes: [{ field: 'phone', new_value: '01386 000000' }] }, cands, { subject, said, today });
assert.equal(invented.ok, false);
assert.match(invented.reason, /nobody gave her/);
// One field twice, remove with others, nothing to change, a "cannot".
assert.equal(cr.checkChanges({ ...good, changes: [{ field: 'cost', new_value: '£6' }, { field: 'cost', new_value: '£6' }] }, cands, { subject, said, today }).ok, false);
assert.equal(cr.checkChanges({ ...good, changes: [{ field: 'remove' }, { field: 'cost', new_value: '£6' }] }, cands, { subject, said, today }).ok, false);
assert.equal(cr.checkChanges({ cannot: 'They are asking a question.' }, cands, { subject, said, today }).reason, 'They are asking a question.');
// An official statement's words stay.
const off = fix.sources({ root, pending }).filter((s) => s.key === 'h:notices/council-note.json');
assert.equal(cr.checkChanges({ source: 'h:notices/council-note.json', changes: [{ field: 'body', new_value: 'The council will not meet this month after all, we are told.' }] }, off, { subject: '', said: 'not meeting', today }).ok, false);

// proposeChange with Claude mocked: the column object, with the page link.
(async () => {
  const client = { messages: { create: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: cr.TOOL.name, input: good }], usage: {} }) } };
  const { change } = await cr.proposeChange({ subject, said, all, pending, client, today });
  assert.equal(change.source, 'r:0');
  assert.equal(change.label, 'Regular activity: Circuit class (Tuesday)');
  assert.match(change.page, /\/regulars\/$/);
  assert.equal(change.changes.length, 4);
  assert.match(cr.describe(change), /phone: \(empty\) -> 07700 900123/);
  // Claude says no: a "cannot" object.
  const no = { messages: { create: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', name: cr.TOOL.name, input: { cannot: 'Page text.' } }] }) } };
  assert.deepEqual((await cr.proposeChange({ subject, said, all, pending, client: no, today })).change, { cannot: 'Page text.' });
  // Claude fails: still a "cannot", never a throw.
  const bad = { messages: { create: async () => { throw new Error('overloaded'); } } };
  assert.match((await cr.proposeChange({ subject, said, all, pending, client: bad, today })).change.cannot, /could not look/);
  assert.match(cr.describe({ cannot: 'Page text.' }), /make it by hand/i);

  // Apply to the repo file: every field written, the other entry untouched.
  const rel = `${SITE_REL}/items/regulars.json`;
  let r = await cr.applyChange(change, { root });
  assert.deepEqual(r, { ok: true, commit: true, worker: false });
  const after = read(rel).regulars;
  assert.equal(after[0].cost, '£6');
  assert.equal(after[0].forWho, 'Open to all. Membership not required');
  assert.equal(after[0].email, 'circuits@example.org');
  assert.deepEqual(after[1], { day: 'Wednesday', time: '10am', what: 'Knit and natter', where: 'Village Hall' });
  // A retry (the reply failed to send) finds it already made: nothing written, still ok.
  r = await cr.applyChange(change, { root });
  assert.deepEqual(r, { ok: true, commit: false, worker: false });
  // Changed by someone else in between: refused, nothing written.
  const before = fs.readFileSync(path.join(root, rel), 'utf8');
  const stale = { ...change, changes: [{ field: 'cost', old: '£5', new: '£7' }, { field: 'time', old: '6.30pm', new: '7pm' }] };
  r = await cr.applyChange(stale, { root });
  assert.equal(r.ok, false);
  assert.match(r.reason, /cost has changed/);
  assert.equal(fs.readFileSync(path.join(root, rel), 'utf8'), before);

  // An event's date and body together: the body first, then the date (which renames the file).
  const ev = { source: 'h:events/2026-12-20-carols.json', label: 'Event', changes: [{ field: 'date', old: '2026-12-20', new: '2026-12-21' }, { field: 'body', old: 'Carols round the tree from 6pm.', new: 'Carols round the tree from 6.30pm.' }] };
  r = await cr.applyChange(ev, { root });
  assert.equal(r.ok, true, r.reason);
  assert.equal(read(`${SITE_REL}/items/events/2026-12-21-carols.json`).body, 'Carols round the tree from 6.30pm.');
  assert.ok(!fs.existsSync(path.join(root, `${SITE_REL}/items/events/2026-12-20-carols.json`)));

  // A published submission: its Pending cells, then Publish.
  const writes = [];
  const g = { readTable: async () => pending.map((x) => ({ ...x })), updateRow: async (tab, row, cells) => { writes.push({ tab, row, cells }); } };
  const pc = { source: 'p:p9', label: 'Submission', changes: [{ field: 'body', old: 'Grey cat missing near the church.', new: 'Grey cat found, thank you all.' }, { field: 'link', old: '', new: JSON.stringify({ text: 'Call Sam', url: 'tel:07700900123' }) }] };
  r = await cr.applyChange(pc, { g });
  assert.deepEqual(r, { ok: true, publish: true });
  assert.deepEqual(writes, [{ tab: 'Pending', row: 4, cells: { summary: 'Grey cat found, thank you all.', link_text: 'Call Sam', link_url: 'tel:07700900123' } }]);
  assert.match(cr.pageFor({ kind: 'pending', key: 'p:p9' }, pending), /\/notices\/$/);

  // Replies rows: a change not yet made blocks the send; made, or nothing to change, doesn't.
  const row = { type: 'change', change: JSON.stringify(change), change_status: 'proposed' };
  assert.equal(replies.changeWaiting(row), true);
  assert.equal(replies.changeWaiting({ ...row, change_status: 'applying' }), true);
  assert.equal(replies.changeWaiting({ ...row, change_status: 'applied' }), false);
  assert.equal(replies.changeWaiting({ type: 'change', change: JSON.stringify({ cannot: 'x' }), change_status: '' }), false);
  assert.equal(replies.changeWaiting({ type: 'answer' }), false);
  // What Holly is told: the change without its key, or by_hand.
  assert.deepEqual(Object.keys(replies.changeForHolly(change)), ['entry', 'page', 'summary', 'changes']);
  assert.deepEqual(replies.changeForHolly({ cannot: 'x' }, { request: 'add the cost' }), { by_hand: true, request: 'add the cost' });
  assert.match(replies.CHANGE_RULES, /Never say we'll look into it/);

  fs.rmSync(root, { recursive: true, force: true });
  console.log('Change request tests passed.');
})().catch((e) => { console.error(e); process.exit(1); });
