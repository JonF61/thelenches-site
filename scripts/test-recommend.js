// scripts/test-recommend.js
// Offline tests for the Recommend workflow script (scripts/recommend): send (confirmation,
// "already counted", unlisted entry), confirm (counted, repeat, late, replays), the 30-day
// wipe of unconfirmed addresses, addresses wiped once counted, the counts file, and that
// nothing logged contains an address. Google and Gmail are faked. Run: node scripts/test-recommend.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.APPROVAL_SIGNING_KEY = 'test-key';
process.env.WORKER_URL = 'https://approvals.example.workers.dev';

const rec = require('./recommend');
const { signToken } = require('./ingest/links');

const MS = Date.UTC(2026, 10, 3, 10, 0);
const ID = 'rc-20261103-abc123';
const KEY = rec.emailKey('reader@example.org');

function world(rows) {
  const tabs = { Recommendations: rows };
  const sent = [];
  const g = {
    ensureTab: async () => false,
    readTable: async (tab) => tabs[tab].map((r, i) => ({ _row: i + 2, ...r })),
    readSettings: async () => ({ settings: { from_name: 'The Lenches Website and Newsletter Team' } }),
    fromNameFor: (s) => s.from_name,
    sendMail: async (m) => { sent.push(m); return 'msg1'; },
    updateRow: async (tab, row, fields) => { Object.assign(tabs[tab][row - 2], fields); },
  };
  return { tabs, sent, deps: { g, signToken } };
}

const logs = [];
const realLog = console.log;
console.log = (...a) => { logs.push(a.join(' ')); };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
  const countsFile = path.join(tmp, 'recommends.json');

  // send: confirmation email with a signed /r link naming the entry
  let w = world([{ id: ID, requested: '2026-11-03 09:55', kind: 'trades', entry: 'b-tomes-son', email: 'reader@example.org', key: KEY, status: 'new' }]);
  assert.equal(await rec.run({ action: 'send', id: ID, ms: MS }, w.deps), 'sent');
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].to, 'reader@example.org');
  assert.equal(w.sent[0].from, 'website@thelenches.org.uk');
  assert.equal(w.sent[0].subject, 'Please confirm your recommendation: The Lenches website');
  assert.match(w.sent[0].text, /asked to recommend B Tomes & Son on the Local trades page/);
  const url = w.sent[0].text.match(/https:\/\/approvals\.example\.workers\.dev\/r\?t=\S+/)[0];
  const payload = JSON.parse(Buffer.from(url.split('t=')[1].split('.')[0], 'base64url'));
  assert.deepEqual({ a: payload.a, i: payload.i, k: payload.k, n: payload.n }, { a: 'rec', i: ID, k: 'trades', n: 'b-tomes-son' });
  assert.equal(w.tabs.Recommendations[0].status, 'sent');
  assert.equal(await rec.run({ action: 'send', id: ID, ms: MS }, w.deps), 'skipped', 'a replay sends nothing');
  assert.equal(w.sent.length, 1);

  // confirm: counted, address wiped, key kept
  assert.equal(await rec.run({ action: 'confirm', id: ID, ms: MS + 3600e3 }, w.deps), 'counted');
  assert.equal(w.tabs.Recommendations[0].status, 'counted');
  assert.equal(w.tabs.Recommendations[0].email, '');
  assert.equal(w.tabs.Recommendations[0].key, KEY);
  assert.equal(await rec.run({ action: 'confirm', id: ID, ms: MS + 3600e3 }, w.deps), 'skipped');

  // the same address again for the same entry: "already counted" email, never counted twice
  const ID2 = 'rc-20261104-def456';
  w.tabs.Recommendations.push({ id: ID2, requested: '2026-11-04 09:00', kind: 'trades', entry: 'b-tomes-son', email: 'reader@example.org', key: KEY, status: 'new' });
  assert.equal(await rec.run({ action: 'send', id: ID2, ms: MS + 86400e3 }, w.deps), 'already');
  assert.equal(w.sent[1].subject, 'Already counted: The Lenches website');
  assert.match(w.sent[1].text, /already recommended this one/);
  assert.equal(w.tabs.Recommendations[1].email, '');

  // two links confirmed in either order: only the first counts
  const ID3 = 'rc-20261104-ghi789';
  w.tabs.Recommendations.push({ id: ID3, requested: '2026-11-04 09:00', kind: 'trades', entry: 'b-tomes-son', email: '', key: KEY, status: 'sent', sent_at: '2026-11-04 09:01' });
  assert.equal(await rec.run({ action: 'confirm', id: ID3, ms: MS + 86400e3 }, w.deps), 'already');

  // late confirm and unlisted entry
  w = world([{ id: ID, requested: '2026-10-20 09:00', kind: 'eat', entry: 'the-anchor-inn', email: 'a@example.org', key: 'k1', status: 'sent', sent_at: '2026-10-20 09:01' }]);
  assert.equal(await rec.run({ action: 'confirm', id: ID, ms: MS }, w.deps), 'late');
  w = world([{ id: ID, requested: '2026-11-03 09:00', kind: 'eat', entry: 'gone-place', email: 'a@example.org', key: 'k1', status: 'new' }]);
  assert.equal(await rec.run({ action: 'send', id: ID, ms: MS }, w.deps), 'skipped');
  assert.equal(w.sent.length, 0);
  assert.equal(w.tabs.Recommendations[0].email, '');

  // 30-day wipe of unconfirmed rows only
  w = world([
    { id: 'rc-20260901-aaaaaa', requested: '2026-09-01 10:00', kind: 'eat', entry: 'boot-inn', email: 'old@example.org', key: 'k2', status: 'sent' },
    { id: 'rc-20261101-bbbbbb', requested: '2026-11-01 10:00', kind: 'eat', entry: 'boot-inn', email: 'new@example.org', key: 'k3', status: 'sent' },
    { id: ID, requested: '2026-11-03 09:55', kind: 'eat', entry: 'boot-inn', email: 'x@example.org', key: 'k4', status: 'new' },
  ]);
  await rec.run({ action: 'send', id: ID, ms: MS }, w.deps);
  assert.deepEqual([w.tabs.Recommendations[0].email, w.tabs.Recommendations[0].status], ['', 'expired']);
  assert.equal(w.tabs.Recommendations[1].email, 'new@example.org');

  // counts: one per address per entry, counted rows only
  const counts = rec.countsFrom([
    { kind: 'trades', entry: 'b-tomes-son', key: 'k1', status: 'counted' },
    { kind: 'trades', entry: 'b-tomes-son', key: 'k1', status: 'counted' },
    { kind: 'trades', entry: 'b-tomes-son', key: 'k2', status: 'counted' },
    { kind: 'eat', entry: 'boot-inn', key: 'k1', status: 'counted' },
    { kind: 'eat', entry: 'boot-inn', key: 'k3', status: 'sent' },
    { kind: 'eat', entry: 'boot-inn', key: 'k4', status: 'already' },
    { kind: 'nope', entry: 'x', key: 'k1', status: 'counted' },
  ]);
  assert.deepEqual(counts, { trades: { 'b-tomes-son': 2 }, eat: { 'boot-inn': 1 } });
  w = world([{ kind: 'eat', entry: 'boot-inn', key: 'k1', status: 'counted' }]);
  assert.equal(await rec.run({ action: 'counts', countsFiles: { lenches: countsFile } }, w.deps), 'changed');
  assert.equal(await rec.run({ action: 'counts', countsFiles: { lenches: countsFile } }, w.deps), 'unchanged');
  assert.deepEqual(JSON.parse(fs.readFileSync(countsFile, 'utf8')), { trades: {}, eat: { 'boot-inn': 1 } });

  // Jon's Edit page +1 / -1: added and removed rows, in tab order, never below 0
  assert.deepEqual(rec.countsFrom([
    { kind: 'eat', entry: 'boot-inn', key: 'jon-a', status: 'removed' }, // at 0: no effect
    { kind: 'eat', entry: 'boot-inn', key: 'k1', status: 'counted' },
    { kind: 'eat', entry: 'boot-inn', key: 'jon-b', status: 'added' },
    { kind: 'eat', entry: 'boot-inn', key: 'jon-c', status: 'added' },
    { kind: 'trades', entry: 'b-tomes-son', key: 'jon-d', status: 'added' },
    { kind: 'trades', entry: 'b-tomes-son', key: 'jon-e', status: 'removed' },
  ]), { trades: {}, eat: { 'boot-inn': 3 } });
  const AID = 'rc-20261201-xyz789';
  w = world([{ kind: 'eat', entry: 'boot-inn', key: 'k1', status: 'counted' }]);
  w.deps.g.appendRows = async (tab, objs) => { w.tabs[tab].push(...objs); };
  assert.equal(await rec.run({ action: 'adjust', id: AID, kind: 'eat', entry: 'boot-inn', delta: '+1', ms: MS }, w.deps), 'added');
  const added = w.tabs.Recommendations[1];
  assert.deepEqual([added.id, added.status, added.email, added.key], [AID, 'added', '', `jon-${AID}`]);
  assert.equal(await rec.run({ action: 'adjust', id: AID, kind: 'eat', entry: 'boot-inn', delta: '+1', ms: MS }, w.deps), 'skipped', 'same id twice');
  assert.equal(await rec.run({ action: 'adjust', id: 'rc-20261201-xyz780', kind: 'eat', entry: 'boot-inn', delta: '-1', ms: MS }, w.deps), 'removed');
  assert.equal(await rec.run({ action: 'adjust', id: 'rc-20261201-xyz781', kind: 'eat', entry: 'no-such-place', delta: '+1', ms: MS }, w.deps), 'skipped');
  await assert.rejects(rec.run({ action: 'adjust', id: 'rc-20261201-xyz782', kind: 'eat', entry: 'boot-inn', delta: '+5', ms: MS }, w.deps), /DELTA/);
  assert.equal(w.tabs.Recommendations.length, 3);
  assert.equal(await rec.run({ action: 'counts', countsFiles: { lenches: countsFile } }, w.deps), 'unchanged', '+1 then -1 leaves 1');

  // Both sites (1 Dec): the other Sheet's rows count too, in time order; one address on both
  // sites counts once; every site's file gets the same counts.
  w = world([
    { requested: '2026-11-20 10:00:00', kind: 'eat', entry: 'boot-inn', key: 'k1', status: 'counted' },
    { requested: '2026-11-22 10:00:00', kind: 'eat', entry: 'boot-inn', key: 'jon-x', status: 'removed' },
  ]);
  const otherRows = [
    { requested: '2026-11-21 10:00:00', kind: 'eat', entry: 'boot-inn', key: 'k9', status: 'counted' },
    { requested: '2026-11-21 11:00:00', kind: 'eat', entry: 'boot-inn', key: 'k1', status: 'counted' },
    { requested: '2026-11-23 10:00:00', kind: 'trades', entry: 'b-tomes-son', key: 'k5', status: 'counted' },
  ];
  w.deps.g.readOtherTable = async (site, tab) => { assert.equal(tab, 'Recommendations'); return otherRows.map((r) => ({ ...r, _site: site })); };
  const otherFile = path.join(tmp, 'other-recommends.json');
  assert.equal(await rec.run({ action: 'counts', countsFiles: { lenches: countsFile, harvington: otherFile } }, w.deps), 'changed');
  const both = { trades: { 'b-tomes-son': 1 }, eat: { 'boot-inn': 1 } }; // k1 + k9 = 2, then Jon's -1
  assert.deepEqual(JSON.parse(fs.readFileSync(countsFile, 'utf8')), both);
  assert.deepEqual(JSON.parse(fs.readFileSync(otherFile, 'utf8')), both);
  w.deps.g.readOtherTable = async () => { throw new Error('no access'); };
  await assert.rejects(rec.run({ action: 'counts', countsFiles: { lenches: countsFile } }, w.deps), /Could not read/);

  // the default files are each site's real recommends.json
  for (const [site, f] of Object.entries(rec.allCountsFiles())) {
    assert.equal(path.relative(path.join(__dirname, '..'), f), path.join('sites', site, '_data', 'recommends.json'));
    assert.ok(fs.existsSync(f), f);
  }

  // every listed entry has a unique, well-formed id
  for (const [file, list] of [['trades.json', 'trades'], ['eat.json', 'places']]) {
    const ids = require(`../sites/lenches/_data/${file}`)[list].map((e) => e.id);
    assert.ok(ids.every((id) => /^[a-z0-9-]{1,80}$/.test(id || '')), `${file}: an entry has no id`);
    assert.equal(new Set(ids).size, ids.length, `${file}: duplicate ids`);
  }

  await assert.rejects(rec.run({ action: 'send', id: 'bad', ms: MS }, w.deps), /malformed/);

  // logs never carry an address, entry or key
  const all = logs.join('\n');
  assert.ok(!/@|b-tomes|boot-inn|k1|[0-9a-f]{24}/.test(all), `log leaked something:\n${all}`);

  console.log = realLog;
  console.log('test-recommend: all passed');
})().catch((e) => { console.log = realLog; console.error(e); process.exit(1); });
