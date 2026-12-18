// scripts/livenotice/index.js
// "Now on the website" (Jon, 3 Nov 2026): once an emailed submission is actually live on the
// site, Holly tells the sender, with a link to its place on the page and a reminder that they may
// need to refresh. Fixed wording (templates.md live_one / live_many; no Claude), sent
// automatically like the acknowledgement, on the same Gmail thread, never in shadow mode.
// Run by live-notice.yml after every site build (and on a schedule as a fallback).
//   Which items: Pending rows approved or auto, from email (not feeds), decided or received on or
//   after LIVE_FROM, not yet in any newsletter (newsletter_count 0), live_notified_at blank, and
//   whose acknowledgement (Replies type ack or clarify) was sent more than RECENT_ACK_HOURS ago
//   (a more recent one: marked skipped, no email). Several items from one email
//   go in one message.
//   Live: the item is in sites/<site>/_data/pipeline.json (this checkout is the latest main) AND a fresh
//   copy of its page (/events/ or /notices/, cache-busted) has its anchor. The Pages cache can lag
//   the build, so the page is checked up to CHECKS times, WAIT_MS apart; items still not shown
//   wait for the next run, and after GIVE_UP_DAYS are marked "not shown" and dropped.
// Writes: a Replies row (type live, queued; reply_id <message id>-live-<n>) sent by
// replies.sendDueReplies (caps, threading and anonymity checks as for every reply), and Pending
// live_notified_at (needs the column; without it nothing is sent). Logs print counts only.
'use strict';

const { SITE_REL } = require('../../lib/site.js');
const fs = require('fs');
const path = require('path');
const g = require('../ingest/google');
const replies = require('../ingest/replies');
const { anchorUrl } = require('../../lib/anchors');
const release = require('./release');

const TZ = 'Europe/London';
const PIPELINE = path.join(__dirname, '..', '..', SITE_REL, '_data', 'pipeline.json');
// Only items decided from when this was switched on: older ones never get a late email.
// Moved from 3 Nov to 15 Nov 2026 21:30: until then google.js readTable never saw the
// live_notified_at column (it sits past AZ), so nothing was ever sent.
const LIVE_FROM = process.env.LIVE_FROM_TEST || '2026-11-15 21:30';
const COLUMN = 'live_notified_at';
const CHECKS = Number(process.env.LIVE_CHECKS || 6);
const WAIT_MS = Number(process.env.LIVE_WAIT_MS || 60000);
const GIVE_UP_DAYS = 3;
const ACK_TYPES = ['ack', 'clarify'];
// Jon, 26 Nov 2026: no "now on the website" email when the acknowledgement went within this many
// hours, so a sender never gets two emails close together (the ack waits for his tap, which often
// comes just before the item goes live). The item is marked as skipped and never emailed later.
const RECENT_ACK_HOURS = 24;

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function londonDateTime(ms) {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ms);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
  return `${date} ${time}`;
}

// Published pipeline items by Pending id -> { kind, url, anchor, page } (pure).
function publishedById(pipeline) {
  const out = new Map();
  for (const [list, kind] of [['events', 'event'], ['notices', 'notice']]) {
    for (const it of (pipeline && pipeline[list]) || []) {
      const url = anchorUrl(kind, it);
      if (!url || !it.id) continue;
      const [page, anchor] = url.split('#');
      out.set(String(it.id), { kind, title: str(it.title), url, page, anchor });
    }
  }
  return out;
}

// Messages owed a "now live" email (pure): [{ messageId, ack, items: [{ row, pub }] }].
function due(pending, repliesRows, published) {
  const acks = new Map();
  for (const r of repliesRows) {
    if (ACK_TYPES.includes(str(r.type)) && str(r.status) === 'sent' && str(r.message_id)) acks.set(str(r.message_id), r);
  }
  const groups = new Map();
  for (const row of pending) {
    if (!['approved', 'auto'].includes(str(row.status)) || str(row[COLUMN])) continue;
    const m = str(row.message_id);
    if (!m || m.startsWith('rss:') || (str(row.decided_at) || str(row.received)) < LIVE_FROM) continue;
    if (Number(row.newsletter_count) > 0) continue;
    const ack = acks.get(m);
    const pub = published.get(str(row.id));
    if (!ack || !pub) continue;
    if (!groups.has(m)) groups.set(m, { messageId: m, ack, items: [] });
    groups.get(m).items.push({ row, pub });
  }
  return [...groups.values()];
}

// True when the acknowledgement was sent within RECENT_ACK_HOURS of now (pure). sent_at is UK time.
function ackedRecently(ack, now) {
  const sent = str(ack && ack.sent_at);
  return !!sent && sent >= londonDateTime(now - RECENT_ACK_HOURS * 3600000);
}

// "Hi Nadine," from the acknowledgement's first line, else the plain greeting (pure).
function greetingFrom(ack) {
  const first = str(ack.body).split('\n')[0];
  const m = /^Hi (.{1,40}),$/.exec(first);
  return m && m[1] !== 'there' ? replies.greeting(m[1]) : replies.greeting('');
}

// The email body (pure apart from templates.md).
function bodyFor(ack, items) {
  const parts = [greetingFrom(ack)];
  if (items.length === 1) parts.push(replies.fill('live_one', { title: items[0].pub.title, link: items[0].pub.url }));
  else parts.push(replies.fill('live_many', { titles: items.map((i) => `- ${i.pub.title}: ${i.pub.url}`).join('\n') }));
  parts.push(replies.fill('signature'));
  return parts.join('\n\n');
}

// Which anchors a fresh copy of each page has. fetchPage(url) -> html (tests pass their own).
async function shownAnchors(pages, fetchPage) {
  const shown = new Set();
  for (const page of pages) {
    try {
      const html = await fetchPage(`${page}?v=${Date.now()}`);
      for (const m of String(html).matchAll(/\sid="([^"]+)"/g)) shown.add(`${page}#${m[1]}`);
    } catch (err) {
      console.warn(`Page check failed: ${(err && err.message) || err}`);
    }
  }
  return shown;
}

async function defaultFetch(url) {
  const res = await fetch(url, { headers: { 'cache-control': 'no-cache', 'user-agent': 'lenches-live-notice' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function run({ fetchPage = defaultFetch, now = Date.now() } = {}) {
  const { settings } = await g.readSettings();
  if (replies.repliesMode(settings) !== 'live') { console.log('Replies are not live: nothing sent.'); return 0; }
  const [pending, repliesRows] = await Promise.all([g.readTable('Pending'), g.readTable('Replies')]);
  if (pending.length && !(COLUMN in pending[0])) {
    console.warn(`Pending has no "${COLUMN}" column: add it at the end to switch on "now on the website" emails.`);
    return 0;
  }
  const pipeline = JSON.parse(fs.readFileSync(PIPELINE, 'utf8'));
  const published = publishedById(pipeline);
  let groups = due(pending, repliesRows, published);
  // Act first (Jon, 18 Dec 2026; release.js): thanks waiting until their items are decided and live.
  const waiting = release.candidates(pending, repliesRows, published);
  const recent = groups.filter((gr) => ackedRecently(gr.ack, now));
  for (const gr of recent) {
    for (const i of gr.items) await g.updateRow('Pending', i.row._row, { [COLUMN]: `skipped: acknowledged ${str(gr.ack.sent_at)}` });
  }
  if (recent.length) console.log(`Skipped ${recent.length} message(s): acknowledgement sent within ${RECENT_ACK_HOURS} hours.`);
  groups = groups.filter((gr) => !recent.includes(gr));
  if (!groups.length && !waiting.length) { console.log('No items waiting for a "now live" email.'); return 0; }

  // Wait until every waiting item shows on a fresh copy of its page, or the checks run out.
  let ready = [];
  let shown = new Set();
  const wanted = [...new Set(waiting.flatMap(release.needs))];
  for (let n = 1; n <= CHECKS; n += 1) {
    const pages = [...new Set([...groups.flatMap((gr) => gr.items.map((i) => i.pub.page)), ...wanted.map((u) => u.split('#')[0])])];
    shown = await shownAnchors(pages, fetchPage);
    ready = groups.map((gr) => ({ ...gr, items: gr.items.filter((i) => shown.has(i.pub.url)) })).filter((gr) => gr.items.length);
    const waitingN = groups.reduce((a, gr) => a + gr.items.length, 0) - ready.reduce((a, gr) => a + gr.items.length, 0)
      + wanted.filter((u) => !shown.has(u)).length;
    if (!waitingN || n === CHECKS) break;
    console.log(`${waitingN} item(s) not on the live page yet; checking again in ${Math.round(WAIT_MS / 1000)}s.`);
    await sleep(WAIT_MS);
  }

  const at = londonDateTime(now);
  const stale = londonDateTime(now - GIVE_UP_DAYS * 86400000);
  const readyIds = new Set(ready.flatMap((gr) => gr.items.map((i) => i.row.id)));
  for (const gr of groups) {
    for (const i of gr.items) {
      if (!readyIds.has(i.row.id) && (str(i.row.decided_at) || str(i.row.received)) < stale) {
        await g.updateRow('Pending', i.row._row, { [COLUMN]: `not shown after ${GIVE_UP_DAYS} days` });
      }
    }
  }

  // Jon, 4 Nov 2026: waits for his tap in the panel, except in holiday mode.
  const holiday = String(settings.holiday_mode || '').toUpperCase() === 'TRUE';
  const thanked = await release.writeReady(waiting, { shown, now, at, staleBefore: stale, holiday, mode: holiday ? 'holiday' : 'normal' });
  if (waiting.length) console.log(`Waiting thanks written: ${thanked} of ${waiting.length} with every item decided.`);
  let queued = thanked;
  for (const gr of ready) {
    const n = repliesRows.filter((r) => str(r.reply_id).startsWith(`${gr.messageId}-live-`)).length + 1;
    const row = {
      reply_id: `${gr.messageId}-live-${n}`,
      message_id: gr.messageId,
      thread_id: gr.ack.thread_id,
      to: gr.ack.to,
      class: 'submission',
      type: 'live',
      policy_codes: 'live',
      subject: gr.ack.subject,
      body: bodyFor(gr.ack, gr.items),
      status: holiday ? 'queued' : 'awaiting',
      created_at: at,
      notes: `Now on the website: ${gr.items.length} item(s), checked on the live page`,
    };
    await g.appendRows('Replies', [row]);
    // Marked before sending: a failed send shows in Replies (status failed), never a second email.
    for (const i of gr.items) await g.updateRow('Pending', i.row._row, { [COLUMN]: at });
    queued += 1;
  }
  console.log(`"Now live" emails queued: ${queued - thanked} (${readyIds.size} item(s)).`);
  if (queued && holiday) await replies.sendDueReplies(settings, holiday);
  return queued;
}

// After Jon's reject, done or Add details (scripts/approve): writes that email's waiting thanks
// straight away when nothing from it still waits for him and anything approved is already live
// (one page check); otherwise the next run after a build does it. Never throws.
async function releaseFor(messageId, { fetchPage = defaultFetch, now = Date.now() } = {}) {
  try {
    if (!str(messageId)) return 0;
    const { settings } = await g.readSettings();
    if (replies.repliesMode(settings) !== 'live') return 0;
    const [pending, repliesRows] = await Promise.all([g.readTable('Pending'), g.readTable('Replies')]);
    const pipeline = JSON.parse(fs.readFileSync(PIPELINE, 'utf8'));
    const list = release.candidates(pending, repliesRows.filter((r) => str(r.message_id) === str(messageId)), publishedById(pipeline));
    if (!list.length) return 0;
    const wanted = [...new Set(list.flatMap(release.needs))];
    const shown = await shownAnchors([...new Set(wanted.map((u) => u.split('#')[0]))], fetchPage);
    const holiday = String(settings.holiday_mode || '').toUpperCase() === 'TRUE';
    const n = await release.writeReady(list, { shown, now, at: londonDateTime(now), staleBefore: londonDateTime(now - GIVE_UP_DAYS * 86400000),
      holiday, mode: holiday ? 'holiday' : 'normal' });
    if (n && holiday) await replies.sendDueReplies(settings, holiday);
    return n;
  } catch (err) {
    console.warn(`Waiting thanks not written yet: ${(err && err.message) || err}`);
    return 0;
  }
}

module.exports = { run, releaseFor, due, ackedRecently, londonDateTimeForTest: londonDateTime, RECENT_ACK_HOURS, publishedById, bodyFor, greetingFrom, shownAnchors, LIVE_FROM, COLUMN };

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
