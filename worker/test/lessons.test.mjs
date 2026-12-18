// worker/test/lessons.test.mjs
// Offline tests for the panel's Holly lessons helpers (admin/lessons.js).
// Run: node --test worker/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { lessonRows, lessonNeedsYou, cleanLesson, nextId, newLessonRow, planLessonDecision, planLessonStatus, planLessonAccept, splitCheck, LESSON_HEADERS } from '../src/admin/lessons.js';
import { dispatchFor } from '../src/core.js';

test('lessonRows: newest first, blank rows dropped', () => {
  const t = lessonRows({ headers: LESSON_HEADERS, rows: [
    { _row: 2, id: 'L20261026-1', created_at: '2026-10-26 13:43', lesson: 'Old', status: 'approved' },
    { _row: 3, id: '', lesson: 'no id' },
    { _row: 4, id: 'L20261027-1', created_at: '2026-10-27 09:00', lesson: 'New', status: 'proposed' },
  ] });
  assert.deepEqual(t.rows.map((r) => [r.id, r._row]), [['L20261027-1', 4], ['L20261026-1', 2]]);
});

test('cleanLesson: one line, 10-300 characters, no addresses or links', () => {
  assert.equal(cleanLesson('  Be   formal\nwith clerks. ').value, 'Be formal with clerks.');
  assert.equal(cleanLesson('short').status, 400);
  assert.equal(cleanLesson('x'.repeat(301)).status, 400);
  assert.equal(cleanLesson('Email someone@example.org about it').status, 400);
  assert.equal(cleanLesson('See https://example.org for the style').status, 400);
});

test('Add: next free id, approved, in header order', () => {
  assert.equal(nextId([{ id: 'L20261026-1' }, { id: 'L20261026-2' }], '2026-10-26'), 'L20261026-3');
  const { row, values } = newLessonRow(['id', 'lesson', 'status', 'notes', 'extra'], [], 'Be formal with clerks.', '2026-10-26', '2026-10-26 14:00');
  assert.equal(row.status, 'approved');
  assert.deepEqual(values, ['L20261026-1', 'Be formal with clerks.', 'approved', 'added in the panel', '']);
});

test('Approve / Reject a suggestion goes through decide()', () => {
  const p = planLessonDecision({ action: 'approve', id: 'L1' }, { id: 'L1', status: 'proposed' });
  assert.deepEqual(dispatchFor(p.p), ['approval', { id: 'L1', action: 'lesson_ok' }]);
  assert.equal(planLessonDecision({ action: 'reject', id: 'L1' }, { id: 'L1', status: 'proposed' }).p.a, 'lesson_no');
  assert.equal(planLessonDecision({ action: 'approve', id: 'L1' }, { id: 'L1', status: 'approved' }).status, 409);
  assert.equal(planLessonDecision({ action: 'approve', id: 'L1' }, null).status, 404);
});

test('lessonNeedsYou: suggestions waiting and lessons in use with a Check note (menu count)', () => {
  assert.equal(lessonNeedsYou({ status: 'proposed', notes: '' }), true);
  assert.equal(lessonNeedsYou({ status: 'approved', notes: 'Check: clashes with the voice guide.' }), true);
  assert.equal(lessonNeedsYou({ status: 'approved', notes: 'added in the panel Check: x' }), true);
  assert.equal(lessonNeedsYou({ status: 'approved', notes: 'added in the panel' }), false);
  assert.equal(lessonNeedsYou({ status: 'rejected', notes: 'Check: x' }), false);
  assert.equal(lessonNeedsYou({ status: 'approved', notes: 'Rechecked:' }), false);
});

test('Retire / Use again: approved <-> retired, stale-checked on the status loaded', () => {
  assert.deepEqual(planLessonStatus({ action: 'retire', expected: 'approved' }, { status: 'approved' }), { value: 'retired' });
  assert.deepEqual(planLessonStatus({ action: 'restore', expected: 'retired' }, { status: 'retired' }), { value: 'approved' });
  assert.deepEqual(planLessonStatus({ action: 'restore', expected: 'rejected' }, { status: 'rejected' }), { value: 'approved' });
  assert.equal(planLessonStatus({ action: 'retire', expected: 'approved' }, { status: 'retired' }).status, 409);
  assert.equal(planLessonStatus({ action: 'retire', expected: 'proposed' }, { status: 'proposed' }).status, 409);
  assert.equal(planLessonStatus({ action: 'restore', expected: 'approved' }, { status: 'approved' }).status, 409);
  assert.equal(planLessonStatus({ action: 'retire', expected: 'approved' }, null).status, 404);
  assert.equal(planLessonStatus({ action: 'zap', expected: 'approved' }, { status: 'approved' }).status, 400);
});

test('splitCheck: the issue and the suggested rewording', () => {
  assert.deepEqual(splitCheck('Check: Could add a second thanks. Suggested: Keep replies warm, with one thanks at most.'),
    { check: 'Check: Could add a second thanks.', suggested: 'Keep replies warm, with one thanks at most.' });
  assert.deepEqual(splitCheck('Check: Overlaps another lesson.'), { check: 'Check: Overlaps another lesson.', suggested: '' });
  assert.deepEqual(splitCheck('added in the panel'), { check: '', suggested: '' });
});

test('Accept: the suggestion becomes the lesson, stale-checked on lesson and notes', () => {
  const row = { lesson: 'Keep replies warm.', notes: 'Check: Two thanks. Suggested: Keep replies warm, one thanks at most.' };
  assert.deepEqual(planLessonAccept({ expected: row.lesson, expectedNotes: row.notes }, row), { value: 'Keep replies warm, one thanks at most.' });
  assert.equal(planLessonAccept({ expected: 'Old text', expectedNotes: row.notes }, row).status, 409);
  assert.equal(planLessonAccept({ expected: row.lesson, expectedNotes: 'Check: Two thanks.' }, row).status, 409);
  assert.equal(planLessonAccept({ expected: 'A', expectedNotes: 'Check: x' }, { lesson: 'A', notes: 'Check: x' }).status, 409);
  assert.equal(planLessonAccept({ expected: 'A', expectedNotes: '' }, null).status, 404);
});
