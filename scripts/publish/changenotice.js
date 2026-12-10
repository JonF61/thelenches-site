// scripts/publish/changenotice.js
// Telling the sender about a change (10 Dec 2026, Jon: "if we make a change to anything that has
// been submitted by email then the sender is informed of the changes"). Run by publish after it
// has built the new pipeline.json: every emailed submission already on the website whose title,
// text, date or link differs from the copy in the old pipeline.json gets one note to its sender,
// on the thread of our acknowledgement, in fixed wording (templates.md changed_one / changed_many;
// no Claude). It waits as an "awaiting" Replies row (type changed) for Jon's Approve, like every
// Holly email outside holiday mode; holiday mode does not send it either.
// It catches every way a submission changes (Holly's Apply on a Rimmer finding, Kryten's fixes,
// the panel's Edit, a hand change in Pending), because it compares what readers see.
// Left out: feed items and roads (no sender); the other site's items (that site's run tells them);
// items the sender asked us to change themselves (a Replies change row for it in the last
// SENDER_DAYS: their "done" reply already said so); items with no sent acknowledgement (no thread
// to reply on). More than MAX_CHANGED changed items in one run means a code or layout change,
// not an edit: nothing is queued and the log says so.
// Each note's reply_id holds the item id and a hash of its new text, so a re-run never adds a second.
// Logs print counts only.
'use strict';

const crypto = require('crypto');

const MAX_CHANGED = 6;
const SENDER_DAYS = 7;
const ACK_TYPES = ['ack', 'clarify'];
const TZ = 'Europe/London';
const BODY_MAX = 400;

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const linkUrl = (l) => str(l && l.url);

function niceDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
}
const quoted = (t) => `"${t.length > BODY_MAX ? `${t.slice(0, BODY_MAX).replace(/\s+\S*$/, '')}…` : t}"`;

// What changed between the old and new copy of one item, in plain words (pure). [] = nothing.
function changesOf(oldItem, newItem) {
  const out = [];
  if (str(oldItem.title) !== str(newItem.title)) out.push(`the title now reads ${quoted(str(newItem.title))}`);
  if (str(oldItem.date) !== str(newItem.date) && str(newItem.date)) out.push(`the date is now ${niceDate(str(newItem.date))}`);
  if (str(oldItem.body) !== str(newItem.body)) out.push(`the description now reads ${quoted(str(newItem.body))}`);
  for (const [k, words] of [['link', 'link'], ['link2', 'second link']]) {
    const was = linkUrl(oldItem[k]);
    const now = linkUrl(newItem[k]);
    if (was === now) continue;
    out.push(now ? `the ${words} now goes to ${now}` : `we've taken the ${words} off`);
  }
  return out;
}

// Item ids the sender asked us to change themselves (Replies type change, made, in the last days).
function senderChanged(repliesRows, since) {
  const ids = new Set();
  for (const r of repliesRows) {
    if (str(r.type) !== 'change' || !['applied', 'applying'].includes(str(r.change_status))) continue;
    if (str(r.created_at) < since) continue;
    let ch;
    try { ch = JSON.parse(str(r.change)); } catch { continue; }
    const src = str(ch && ch.source);
    if (src.startsWith('p:')) ids.add(src.slice(2));
  }
  return ids;
}

const hashOf = (item) => crypto.createHash('sha1').update(JSON.stringify([item.title, item.date, item.body, linkUrl(item.link), linkUrl(item.link2)])).digest('hex').slice(0, 8);

// The notes owed (pure). own: [{ row, item, kind: 'event'|'notice', road }] for this site's own
// Pending rows; old: the previous pipeline.json data. Returns { notes: [{ ack, messageId, items:
// [{ item, kind, changes, key }] }], changed, skipped: { reason: n } }.
function owed({ own, old, repliesRows, since }) {
  const before = new Map();
  for (const list of ['events', 'notices']) for (const it of (old && old[list]) || []) if (it && it.id) before.set(String(it.id), it);
  const acks = new Map();
  for (const r of repliesRows) {
    if (ACK_TYPES.includes(str(r.type)) && str(r.status) === 'sent' && str(r.message_id)) acks.set(str(r.message_id), r);
  }
  const asked = senderChanged(repliesRows, since);
  const skipped = {};
  const skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
  const groups = new Map();
  let changed = 0;
  for (const { row, item, kind, road } of own) {
    const was = before.get(String(item.id));
    if (!was) continue;
    const changes = changesOf(was, item);
    if (!changes.length) continue;
    changed += 1;
    const m = str(row.message_id);
    if (!m || m.startsWith('rss:') || road) { skip('not from an email'); continue; }
    if (asked.has(str(row.id))) { skip('sender asked for it'); continue; }
    const ack = acks.get(m);
    if (!ack) { skip('no acknowledgement to reply to'); continue; }
    if (!groups.has(m)) groups.set(m, { messageId: m, ack, items: [] });
    groups.get(m).items.push({ item, kind, changes, key: `${m}-chg-${item.id}-${hashOf(item)}` });
  }
  return { notes: [...groups.values()], changed, skipped };
}

// The email body (pure apart from templates.md). fill/greeting/greetingFrom from replies/livenotice.
function bodyFor(note, { fill, greetingFrom, linkFor }) {
  const parts = [greetingFrom(note.ack)];
  if (note.items.length === 1) {
    const i = note.items[0];
    parts.push(fill('changed_one', { title: i.item.title, changes: i.changes.join('; '), link: linkFor(i.kind, i.item) }));
  } else {
    parts.push(fill('changed_many', { list: note.items.map((i) => `- "${i.item.title}": ${i.changes.join('; ')}. ${linkFor(i.kind, i.item)}`).join('\n') }));
  }
  parts.push(fill('signature'));
  return parts.join('\n\n');
}

// Reads Replies and Settings, appends the notes. Never throws: a failure here never stops publishing.
async function run({ g, own, old, now = Date.now(), replies, greetingFrom, linkFor, londonDateTime }) {
  try {
    const { settings } = await g.readSettings();
    if (replies.repliesMode(settings) !== 'live') return 0;
    const repliesRows = await g.readTable('Replies');
    const since = londonDateTime(now - SENDER_DAYS * 86400000);
    const { notes, changed, skipped } = owed({ own, old, repliesRows, since });
    if (!changed) return 0;
    if (changed > MAX_CHANGED) {
      console.warn(`Change notes: ${changed} published submissions changed in one run (more than ${MAX_CHANGED}), so this looks like a code or layout change: no notes queued. Check by hand if any were real edits.`);
      return 0;
    }
    const have = repliesRows.map((r) => str(r.reply_id)).filter(Boolean);
    const sent = (i) => have.some((id) => id.includes(`-chg-`) && id.includes(`${i.item.id}-${hashOf(i.item)}`));
    const at = londonDateTime(now);
    let queued = 0;
    for (const note of notes) {
      note.items = note.items.filter((i) => !sent(i));
      if (!note.items.length) continue;
      const row = {
        reply_id: note.items.length === 1 ? note.items[0].key : `${note.messageId}-chg-${note.items.map((i) => `${i.item.id}-${hashOf(i.item)}`).join('-')}`.slice(0, 200),
        message_id: note.messageId,
        thread_id: note.ack.thread_id,
        to: note.ack.to,
        class: 'submission',
        type: 'changed',
        policy_codes: 'changed',
        subject: note.ack.subject,
        body: bodyFor(note, { fill: replies.fill, greetingFrom, linkFor }),
        status: 'awaiting',
        created_at: at,
        notes: `Change to their published submission: ${note.items.length} item(s). Approve to tell them.`,
      };
      await g.appendRows('Replies', [row]);
      queued += 1;
    }
    const why = Object.entries(skipped).map(([k, n]) => `${n} ${k}`).join(', ');
    console.log(`Change notes: ${changed} published submission(s) changed; ${queued} note(s) waiting for Approve${why ? `; none for ${why}` : ''}.`);
    return queued;
  } catch (err) {
    console.warn(`Change notes skipped: ${(err && err.message) || err}`);
    return 0;
  }
}

module.exports = { run, owed, changesOf, bodyFor, senderChanged, niceDate, MAX_CHANGED };
