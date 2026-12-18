// scripts/livenotice/release.js
// Act first (Jon, 18 Dec 2026): "Holly should draft only when the action is complete". A
// submission's thanks is written at ingest as a Replies row with status `waiting`, no body, and
// what the reply needs from the email in its `held` column (replies.js planSubmission). Once
// every item from that email is decided (approved or auto, rejected, done) and each approved
// one is live on the website, Holly writes the reply from what actually happened
// (replies.buildOutcomeBody: "it's now on the website: <link>", "we weren't able to use…",
// "we've taken care of it", "we already have it…") and it waits for Jon's Approve as
// `awaiting` (holiday mode: `queued`, sent at once).
//   Run by livenotice/index.js after every site build and on its schedule (it checks the live
//   pages), and by scripts/approve after a reject, done or Add details (one page check).
//   An approved item still not on its page GIVE_UP_DAYS after its decision is reported as done
//   (no link) rather than holding the reply for ever.
//   Its live items get Pending live_notified_at, so no separate "now on the website" email goes.
// Logs print counts and ids only.
'use strict';

const g = require('../ingest/google');
const replies = require('../ingest/replies');
const feedback = require('../ingest/feedback');
const dupes = require('../ingest/duplicates');

const GIVE_UP_DAYS = 3;
const LIVE = ['approved', 'auto'];
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const codes = (s) => str(s).split(',').map((x) => x.trim()).filter(Boolean);

function heldOf(row) {
  try { const o = JSON.parse(str(row[replies.HELD_COLUMN])); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
}

// Waiting thanks whose items are all decided (pure): [{ ack, items: [{ row, outcome, pub }] }].
// outcome: live (approved or auto, with its published place), rejected or done. An approved item
// not (yet) in pipeline.json has pub null; the caller checks pages and gives up after a while.
function candidates(pending, repliesRows, published) {
  const out = [];
  for (const ack of repliesRows) {
    if (str(ack.status) !== replies.WAITING || !str(ack.message_id)) continue;
    const rows = pending.filter((r) => str(r.message_id) === str(ack.message_id));
    if (rows.some((r) => str(r.status) === 'pending')) continue;
    out.push({
      ack,
      items: rows.map((row) => {
        const st = str(row.status);
        const outcome = LIVE.includes(st) ? 'live' : st === 'rejected' ? 'rejected' : 'done';
        return { row, outcome, pub: outcome === 'live' ? published.get(str(row.id)) || null : null };
      }),
    });
  }
  return out;
}

// The page URLs a candidate waits on (pure).
const needs = (c) => c.items.filter((i) => i.outcome === 'live' && i.pub).map((i) => i.pub.url);

// Ready to write (pure): every live item shows on its page, or was decided over GIVE_UP_DAYS
// ago (then it is reported as done). Returns the items for buildOutcomeBody, or null to wait.
function readyItems(c, shown, staleBefore) {
  const items = [];
  for (const i of c.items) {
    const r = i.row;
    const base = { title: str(r.title), event_date: str(r.event_date), policy: codes(r.policy_flags), listed: dupes.listedUrl(dupes.parse(r.duplicate)) };
    if (i.outcome !== 'live') { items.push({ ...base, outcome: i.outcome }); continue; }
    if (i.pub && shown.has(i.pub.url)) { items.push({ ...base, title: i.pub.title || base.title, outcome: 'live', url: i.pub.url }); continue; }
    if ((str(r.decided_at) || str(r.received)) < staleBefore) { items.push({ ...base, outcome: 'done' }); continue; }
    return null;
  }
  return items;
}

function bodyFor(c, items, now) {
  const h = heldOf(c.ack);
  return replies.buildOutcomeBody({
    items,
    name: str(h.name),
    personal: str(h.personal),
    joined: h.joined === true,
    unusable: Array.isArray(h.unusable) ? h.unusable : [],
    outOfScope: h.outOfScope === true,
    issueLate: replies.isLate(now),
  });
}

const count = (items, o) => items.filter((i) => i.outcome === o).length;
function noteFor(items) {
  const parts = [[count(items, 'live'), 'live'], [count(items, 'rejected'), 'not used'], [count(items, 'done'), 'done']]
    .filter(([n]) => n).map(([n, w]) => `${n} ${w}`);
  return `Written once everything was decided: ${parts.join(', ')}`;
}

// Writes each ready reply. shown: Set of page URLs (with #anchor) seen on the live site.
// at / staleBefore: UK "YYYY-MM-DD HH:MM". Returns how many were written.
async function writeReady(list, { shown, now, at, staleBefore, holiday, mode }) {
  let written = 0;
  for (const c of list) {
    const items = readyItems(c, shown, staleBefore);
    if (!items) continue;
    const body = bodyFor(c, items, now);
    const status = holiday ? 'queued' : 'awaiting';
    const notes = [str(c.ack.notes), noteFor(items)].filter(Boolean).join(' | ');
    await g.updateRow('Replies', c.ack._row, { body, status, created_at: at, notes });
    for (const i of c.items) {
      if (i.outcome === 'live' && 'live_notified_at' in i.row && !str(i.row.live_notified_at)) {
        await g.updateRow('Pending', i.row._row, { live_notified_at: `in the thanks ${at}` });
      }
    }
    await feedback.record({ ...c.ack, body, status, created_at: at }, { mode, ackKind: str(heldOf(c.ack).ackKind) });
    console.log(`Reply ${c.ack.reply_id}: thanks written (${noteFor(items).replace(/^[^:]+: /, '')}), ${status}`);
    written += 1;
  }
  return written;
}

module.exports = { candidates, needs, readyItems, bodyFor, noteFor, writeReady, heldOf, GIVE_UP_DAYS };
