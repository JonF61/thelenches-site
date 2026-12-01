// Edit page +1 / -1 on Recommend buttons (admin/recadjust.js, core.js rec_adj). Run: node --test worker/test/recadjust.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustRecommendation } from '../src/admin/recadjust.js';
import { validPayload, dispatchFor, PANEL_ONLY } from '../src/core.js';
import eat from '../../sites/lenches/_data/eat.json' with { type: 'json' };

const ENTRY = eat.places[0].id;

test('a +1 and a -1 go through decide() as rec_adj with a fresh row id', async () => {
  const sent = [];
  const send = async (env, p) => { sent.push(p); return true; };
  const up = await adjustRecommendation({ SITE: 'lenches' }, { kind: 'eat', entry: ENTRY, delta: 1 }, { send });
  const down = await adjustRecommendation({ SITE: 'lenches' }, { kind: 'eat', entry: ENTRY, delta: -1 }, { send });
  assert.ok(up.ok && down.ok);
  assert.deepEqual(sent.map((p) => [p.a, p.k, p.n, p.b]), [['rec_adj', 'eat', ENTRY, '+1'], ['rec_adj', 'eat', ENTRY, '-1']]);
  for (const p of sent) {
    assert.match(p.i, /^rc-\d{8}-[a-z0-9]{6}$/);
    assert.ok(validPayload(p));
    assert.deepEqual(dispatchFor(p), ['recommend', { action: 'adjust', id: p.i, kind: 'eat', entry: ENTRY, delta: p.b }]);
  }
  assert.notEqual(sent[0].i, sent[1].i);
});

test('refuses unlisted entries, bad kinds and deltas; reports a failed dispatch', async () => {
  const send = async () => true;
  assert.equal((await adjustRecommendation({}, { kind: 'eat', entry: 'no-such-place', delta: 1 }, { send })).status, 400);
  assert.equal((await adjustRecommendation({}, { kind: 'pubs', entry: ENTRY, delta: 1 }, { send })).status, 400);
  assert.equal((await adjustRecommendation({}, { kind: 'eat', entry: ENTRY, delta: 3 }, { send })).status, 400);
  assert.equal((await adjustRecommendation({}, { kind: 'eat', entry: ENTRY, delta: 1 }, { send: async () => false })).status, 502);
});

test('rec_adj is panel only and strictly shaped', () => {
  assert.ok(PANEL_ONLY.includes('rec_adj'));
  const ok = { a: 'rec_adj', i: 'rc-20261201-abc123', k: 'eat', n: ENTRY, b: '+1' };
  assert.ok(validPayload(ok));
  assert.ok(!validPayload({ ...ok, b: '+2' }));
  assert.ok(!validPayload({ ...ok, k: 'x' }));
  assert.ok(!validPayload({ ...ok, i: 'ee1234' }));
  assert.ok(!validPayload({ ...ok, n: 'Bad Id' }));
});
