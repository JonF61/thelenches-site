// worker/test/rimmer.test.mjs: the panel's Rimmer list and the Dismiss / Send to Kryten / Fix rules
// (admin/rimmer.js), and the rfix / rfix_ok decisions (core.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rimmerRows, planDismiss, planKryten, planReview, planFix, CHECK_SCOPES } from '../src/admin/rimmer.js';
import { dispatchFor, validPayload, PANEL_ONLY } from '../src/core.js';

const row = (id, scope, status, severity = 'check', created_at = '2026-11-01 18:37', extra = {}) => ({ id, scope, status, severity, created_at, problem: 'p', ...extra });

test('open findings only, newsletter first, problems before checks; Kryten list; last run per scope', () => {
  const t = { rows: [
    row('K2-s1', 'site', 'open', 'check', '2026-11-01 20:13'),
    row('K1-n1', 'newsletter', 'replaced'),
    row('K2-n2', 'newsletter', 'open', 'check', '2026-11-04 18:37', { fix_status: 'proposed', fix_new: 'x' }),
    row('K2-n1', 'newsletter', 'open', 'problem', '2026-11-04 18:37'),
    row('K1-l1', 'listings', 'dismissed', 'problem', '2026-11-01 19:17'),
    row('K1-l2', 'listings', 'kryten', 'problem', '2026-11-01 19:17', { fix_note: 'layout' }),
    row('', 'listings', 'open'),
    row('K1-l3', 'listings', 'kryten_done', 'problem', '2026-11-01 19:17', { kryten_change: 'Time now 7pm', kryten_pr: 'https://github.com/x/pull/1', kryten_at: '2026-11-01 20:50' }),
    row('K1-l4', 'listings', 'kryten_done', 'problem', '2026-11-01 19:17', { kryten_change: 'Not changed: needs you', kryten_at: '2026-11-02 20:50' }),
  ] };
  const { open, kryten, review, last } = rimmerRows(t);
  assert.deepEqual(review.map((f) => f.id), ['K1-l4', 'K1-l3']);
  assert.equal(review[1].kryten_pr, 'https://github.com/x/pull/1');
  assert.deepEqual(open.map((f) => f.id), ['K2-n1', 'K2-n2', 'K2-s1']);
  assert.equal(open[1].fix_status, 'proposed');
  assert.equal(open[1].fix_new, 'x');
  assert.deepEqual(kryten.map((f) => [f.id, f.fix_note]), [['K1-l2', 'layout']]);
  assert.deepEqual(last, { site: '2026-11-01 20:13', newsletter: '2026-11-04 18:37', listings: '2026-11-01 19:17' });
  assert.deepEqual(rimmerRows(null), { open: [], kryten: [], review: [], last: {} });
});

test('Looks good / Not right… only on a change Kryten has made', () => {
  const done = row('a', 'site', 'kryten_done', 'check', '', { kryten_pr: 'https://github.com/x/pull/1' });
  assert.equal(planReview(undefined, 'ok').status, 404);
  assert.equal(planReview(row('a', 'site', 'open'), 'ok').status, 409);
  assert.deepEqual(planReview(done, 'ok'), { field: 'status', expected: 'kryten_done', value: 'fixed', say: 'review_ok' });
  assert.equal(planReview(row('a', 'site', 'kryten_done'), 'ok').value, 'dismissed');
  assert.equal(planReview(done, 'redo', '  ').status, 400);
  assert.deepEqual(planReview(done, 'redo', 'undo\nit'), { field: 'status', expected: 'kryten_done', value: 'kryten', also: { fix_note: 'Jon: undo it' }, say: 'review_redo' });
  assert.equal(planReview(done, 'bogus').status, 400);
});

test('Dismiss and Send to Kryten only an open finding', () => {
  assert.equal(planDismiss(undefined).status, 404);
  assert.equal(planDismiss(row('a', 'site', 'dismissed')).status, 409);
  assert.deepEqual(planDismiss(row('a', 'site', 'open')), { field: 'status', expected: 'open', value: 'dismissed' });
  assert.deepEqual(planKryten(row('a', 'site', 'open'), ' needs\nlayout '), { field: 'status', expected: 'open', value: 'kryten', also: { fix_note: 'needs layout' } });
  assert.equal(planKryten(row('a', 'site', 'open', 'check', '', { fix_status: 'asked' })).status, 409);
  assert.deepEqual(CHECK_SCOPES, ['newsletter', 'listings', 'site']);
});

test('Fix…, Apply and Discard: stale-checked fix_status moves, decisions only for propose and apply', () => {
  const fresh = row('a', 'site', 'open');
  assert.deepEqual(planFix(fresh, { op: 'propose', note: 'Fran: 01386 000000', expected: '' }),
    { field: 'fix_status', expected: '', value: 'asked', also: { fix_note: 'Fran: 01386 000000' }, action: 'rfix' });
  assert.equal(planFix(fresh, { op: 'propose', expected: 'proposed' }).status, 409);
  assert.equal(planFix(row('a', 'site', 'open', 'check', '', { fix_status: 'asked' }), { op: 'propose', expected: 'asked' }).status, 409);
  const prop = row('a', 'site', 'open', 'check', '', { fix_status: 'proposed' });
  assert.deepEqual(planFix(prop, { op: 'apply', expected: 'proposed' }), { field: 'fix_status', expected: 'proposed', value: 'applying', action: 'rfix_ok' });
  assert.equal(planFix(fresh, { op: 'apply', expected: '' }).status, 409);
  assert.deepEqual(planFix(prop, { op: 'discard', expected: 'proposed' }), { field: 'fix_status', expected: 'proposed', value: 'discarded' });
  assert.equal(planFix(prop, { op: 'propose', expected: 'proposed' }).action, 'rfix');
  assert.equal(planFix(row('a', 'site', 'fixed'), { op: 'apply', expected: '' }).status, 409);
  assert.equal(planFix(prop, { op: 'zap', expected: 'proposed' }).status, 400);
  // A fix Holly drafted with Rimmer's own run ("offered", 4 Nov): Apply, Discard or ask again.
  const off = row('b', 'listings', 'open', 'problem', '', { fix_status: 'offered' });
  assert.deepEqual(planFix(off, { op: 'apply', expected: 'offered' }), { field: 'fix_status', expected: 'offered', value: 'applying', action: 'rfix_ok' });
  assert.deepEqual(planFix(off, { op: 'discard', expected: 'offered' }), { field: 'fix_status', expected: 'offered', value: 'discarded' });
  assert.equal(planFix(off, { op: 'propose', expected: 'offered', note: 'It is on 6 December' }).value, 'asked');
  assert.equal(planFix(off, { op: 'apply', expected: 'proposed' }).status, 409);
  assert.equal(planKryten(off, '').value, 'kryten');
  assert.equal(planDismiss(off).value, 'dismissed');
  assert.equal(planFix(undefined, { op: 'apply' }).status, 404);
});

test('rfix / rfix_ok: panel only, to rimmer-fix with the finding id only', () => {
  assert.ok(PANEL_ONLY.includes('rfix') && PANEL_ONLY.includes('rfix_ok'));
  assert.deepEqual(dispatchFor({ a: 'rfix', i: 'K202611031853-n1' }, 'ignored reason'), ['rimmer-fix', { action: 'propose', id: 'K202611031853-n1' }]);
  assert.deepEqual(dispatchFor({ a: 'rfix_ok', i: 'K202611031853-n1' }), ['rimmer-fix', { action: 'apply', id: 'K202611031853-n1' }]);
  assert.equal(validPayload({ a: 'rfix', i: 'K202611031853-n1' }), true);
  assert.equal(validPayload({ a: 'rfix', i: 'bad id!' }), false);
});

test('Apply all ticked: each ticked fix planned as Apply, one rfix_all decision for the batch', async () => {
  const { planApplyMany, batchId, MAX_BATCH } = await import('../src/admin/rimmer.js');
  const rows = [
    row('a', 'listings', 'open', 'check', '', { fix_status: 'offered' }),
    row('b', 'listings', 'open', 'check', '', { fix_status: 'proposed' }),
    row('c', 'listings', 'fixed', 'check', '', { fix_status: 'applied' }),
  ];
  const { plans } = planApplyMany(rows, [{ id: 'a', expected: 'offered' }, { id: 'b', expected: 'offered' }, { id: 'c', expected: 'applied' }]);
  assert.deepEqual(plans[0], { id: 'a', plan: { field: 'fix_status', expected: 'offered', value: 'applying', action: 'rfix_ok' } });
  assert.equal(plans[1].plan.status, 409); // changed since loaded
  assert.equal(plans[2].plan.status, 409); // already fixed
  assert.equal(planApplyMany(rows, []).status, 400);
  assert.equal(planApplyMany(rows, [{ id: 'a' }, { id: 'a' }]).status, 400);
  assert.equal(planApplyMany(rows, [{ id: 'a,b' }]).status, 400);
  assert.equal(planApplyMany(rows, Array.from({ length: MAX_BATCH + 1 }, (_, i) => ({ id: `x${i}` }))).status, 400);
  const id = batchId(1762300000000, 0.5);
  assert.match(id, /^rb[a-z0-9]+$/);
  const p = { a: 'rfix_all', i: id, b: 'K1-l2,K1-l3' };
  assert.equal(validPayload(p), true);
  assert.equal(validPayload({ ...p, b: '' }), false);
  assert.equal(validPayload({ ...p, b: 'a,,b' }), false);
  assert.equal(validPayload({ ...p, b: Array.from({ length: 21 }, (_, i) => `x${i}`).join(',') }), false);
  assert.deepEqual(dispatchFor(p), ['rimmer-fix', { action: 'apply_many', id, ids: ['K1-l2', 'K1-l3'] }]);
  assert.ok(PANEL_ONLY.includes('rfix_all'));
});
