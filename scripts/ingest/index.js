// scripts/ingest/index.js
// Ingestion run: Gmail "Pipeline" label -> Claude extraction -> Pending tab.
// Then RSS feeds (rss.js, Settings source rows whose match is a URL) -> Pending,
// on the 06:00, 14:00 and 20:00 UK automatic runs (GitHub cron or Worker dispatch)
// and every manual run.
// Gmail is read-only; processed messages and feed items are recorded in the Log tab.
// Nothing is committed to the repo. Email sent from here: the per-run alert to jon@
// (urgent.js) and submitter replies (replies.js, per Settings replies_mode).
// Nothing ever goes to subscribers from here.
// Stage 1 of graduated autonomy (2 Nov 2026, trusted.js PANEL_FIRST): outside holiday mode
// every item waits as "pending" for Jon's tap in the panel, including "auto" feeds and
// trusted senders (noted "trusted source"). Holly writes each one up (extract.js), and the
// draft is logged in the Item feedback tab (itemfeedback.js) so Jon's edits teach her.
'use strict';

const g = require('./google');
const { extract, holdRegular, stats: claudeStats } = require('./extract');
const { prepareAttachments, hashDistance } = require('./images');
const { sendUrgentAlerts } = require('./urgent');
const replies = require('./replies');
const edits = require('./edits');
const welcome = require('./welcome');
const rss = require('./rss');
const trust = require('./trusted');
const { offersChoice } = require('../../lib/wording');
const { extractLinks } = require('../suggest/organiser');
const { LOW_CLASS_CONFIDENCE } = require('./classify');
const { loadOffList } = require('./subscriptions');
const itemFeedback = require('./itemfeedback');
const path = require('path');
const { pathToFileURL } = require('url');
const { primeWriteups } = require('./extract');
const dupes = require('./duplicates');
const logsafe = require('../../lib/logsafe'); // public logs: no contact details
const site = require('../../lib/site'); // which site this run is for (Harvington stage 4b)

const MAX_RETRIES = 3;            // after this, a failing message is left for the diagnostic
const MAX_MESSAGES_PER_RUN = 25;  // caps run time and spend; the rest wait for the next run
const REPEAT_HASH_DISTANCE = 10;  // image hashes this close count as the same picture
const LOW_CONFIDENCE = 0.5;       // auto sources below this go to approval (except holiday mode)
// UK hours whose scheduled run also reads feeds (next hour included, in case GitHub
// starts the run late). Fewer, larger batches make the prompt cache pay off.
const RSS_HOURS = [6, 7, 14, 15, 20, 21];
// Automatic runs: GitHub's cron, or the Cloudflare Worker's "ingest" dispatch.
const AUTO_EVENTS = ['schedule', 'repository_dispatch'];
const TZ = 'Europe/London';

/* ---------------------------------------------------------------- dates -- */

function londonDate(ms) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ms); // YYYY-MM-DD
}

function londonDateTime(ms) {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(ms);
  return `${londonDate(ms)} ${time}`;
}

function londonHour(ms) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(ms));
}

function londonOffsetMinutes(ms) {
  const tz = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, timeZoneName: 'shortOffset' })
    .formatToParts(ms)
    .find((p) => p.type === 'timeZoneName').value; // "GMT" or "GMT+1"
  const m = tz.match(/GMT([+-]\d+)/);
  return m ? Number(m[1]) * 60 : 0;
}

// Accepts 2026-10-15 or 15/10/2026 (in case the Sheet reformats the date).
function parseYmd(value) {
  const v = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
}

function londonMidnightEpoch(ymd) {
  const utc = Date.parse(`${ymd}T00:00:00Z`);
  return Math.floor((utc - londonOffsetMinutes(utc) * 60000) / 1000);
}

/* ------------------------------------------------------------- matching -- */

// Sender first, so e.g. a Wychavon email forwarded via website@ counts as Wychavon.
// Feed rows (match is a URL) can never match an address.
function matchSource(msg, sources) {
  const from = msg.from.toLowerCase();
  const recipients = msg.recipients.toLowerCase();
  return sources.find((s) => from.includes(s.match))
    || sources.find((s) => recipients.includes(s.match))
    || null;
}

function offListReason(ctx, address) {
  const a = String(address || '').trim().toLowerCase();
  return (ctx.offList && a && ctx.offList.get(a)) || '';
}

// One plain email to Jon listing what unsubscribed senders sent (to Jon only, never logged).
function offListAlertText(alerts) {
  const lines = ['These came from people who have unsubscribed from the newsletter, so nothing was published and Holly did not reply.',
    'If you want to use one, add it by hand; if they should be back on the list, remove them from Do Not Send (or set their Subscribers status to active).', ''];
  for (const a of alerts) {
    lines.push(`From: ${a.from}`, `Subject: ${a.subject}`, `Why: ${a.reason}`,
      `Items: ${a.items.join('; ')}`, `Email: ${a.link}`, '');
  }
  return lines.join('\n');
}

// Veto window (worker/src/admin/autowindow.mjs, shared with the Worker): the kinds switched on
// (Settings auto_window) and each one's progress, or null when it is off. Adds Pending's
// auto_at column the first time it is on. Never fails the run: without it everything waits
// for Jon as before.
async function loadWindow(settings) {
  try {
    const rules = await import(pathToFileURL(path.join(__dirname, '..', '..', 'worker', 'src', 'admin', 'autowindow.mjs')).href);
    const on = rules.kindsOn(settings[rules.SETTING]);
    if (!on.length) return null;
    if (await g.ensureColumn('Pending', rules.COLUMN)) console.log(`Added the ${rules.COLUMN} column to Pending.`);
    const feedback = await g.readTable(itemFeedback.TAB);
    const progress = Object.fromEntries(on.map((k) => [k, rules.kindProgress(feedback, k)]));
    console.log(`Veto window on for ${on.map((k) => `${k} (${progress[k].clean ? 'running' : `${progress[k].run} of ${rules.NEEDED} clean`})`).join(', ')}.`);
    return { rules, on, progress };
  } catch (err) {
    console.warn(`Veto window not loaded (everything waits as usual): ${(err && err.message) || err}`);
    return null;
  }
}

// One heads-up email per run for the items given a window (titles only; to the team inbox).
async function sendWindowHeadsUp(ctx, settings) {
  if (!ctx.window || !ctx.windowed.length) return;
  if (String(settings[ctx.window.rules.EMAIL_SETTING] || '').trim().toUpperCase() === 'FALSE') return;
  const mail = ctx.window.rules.headsUp(ctx.windowed, 'https://approvals.lenches.workers.dev/admin');
  await g.sendMail({ to: process.env.ALERT_TO || process.env.GMAIL_USER, subject: mail.subject, text: mail.text, fromName: g.fromNameFor(settings) });
  console.log(`Veto window: ${ctx.windowed.length} item(s) given a window; heads-up sent.`);
}

async function sendOffListAlert(alerts, settings) {
  await g.sendMail({
    to: process.env.ALERT_TO || process.env.GMAIL_USER,
    subject: `Not published: ${alerts.length} email${alerts.length === 1 ? '' : 's'} from unsubscribed senders`,
    text: offListAlertText(alerts),
    fromName: g.fromNameFor(settings),
  });
}

const normTitle = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function findRepeat(item, hash, existing) {
  const t = normTitle(item.title);
  for (const row of existing) {
    if (hash && row.image_hash && hashDistance(hash, row.image_hash) <= REPEAT_HASH_DISTANCE) {
      return { row, byImage: true };
    }
    const rt = normTitle(row.title);
    const titleMatch = t && rt && (t === rt
      || ((t.includes(rt) || rt.includes(t)) && Math.min(t.length, rt.length) >= 12));
    const dateMatch = !item.event_date || !row.event_date || item.event_date === row.event_date;
    if (titleMatch && dateMatch) return { row, byImage: false };
  }
  return null;
}

function decideStatus(item, mode, holiday) {
  if (item.people_in_image || item.political_commercial) return 'pending'; // always a human decision
  if (holiday) return 'auto';
  // Official notices: Jon picks their wording or our rewrite (digest / action email).
  if (item.official && item.own_text) return 'pending';
  if (trust.panelFirst(item)) return 'pending'; // stage 1: everything but roadworks waits for Jon's tap
  if (mode === 'auto' && item.confidence >= LOW_CONFIDENCE) return 'auto';
  return 'pending';
}

// Holiday mode publishes without Jon, so what he'd most want to see first still waits (22 Dec 2026,
// from the repo review): items Holly was unsure of, anonymous emails, and anyone who has never had
// an item approved. Returns why, or ''. knownSender: senderKnown below; feeds are always known.
function holidayHold(item, { anonymous = false, knownSender = true } = {}) {
  if (!(Number(item.confidence) >= LOW_CONFIDENCE)) return 'Holly is unsure of it';
  if (anonymous) return 'anonymous email';
  if (!knownSender) return 'first item from this sender';
  return '';
}

// Has Jon let something from this address through before (on either site), or trusted it?
const SENT_IN_BEFORE = new Set(['approved', 'auto', 'done']);
function senderKnown(address, ctx) {
  const a = String(address || '').trim().toLowerCase();
  if (!a) return false;
  if (ctx.trusted && ctx.trusted.has(a)) return true;
  return [...(ctx.existing || []), ...(ctx.otherExisting || [])]
    .some((r) => SENT_IN_BEFORE.has(String(r.status || '').trim().toLowerCase()) && g.addressOf(r.from) === a);
}

/* -------------------------------------------------------------- process -- */

async function processMessage(id, ctx) {
  const msg = await g.getMessage(id);
  const received = londonDateTime(msg.internalDate);
  // An earlier run added this email's items but stopped before logging it: never add them twice.
  const added = (ctx.existing || []).filter((r) => r.message_id === msg.id);
  if (added.length) {
    if (!(ctx.replies || []).some((r) => r.message_id === msg.id)) {
      ctx.replyErrors += 1; // fails the run, so Jon hears that nobody has been thanked
      console.error(`${id}: items were already added but no reply was drafted; reply by hand if it needs one.`);
    }
    return { status: 'ok', received, source: added[0].source, items: added.length, error: 'Items already added by an earlier run; not added again' };
  }
  const source = matchSource(msg, ctx.sources);
  if (!source) {
    return { status: 'skipped', received, source: '', items: 0, error: 'No matching source in Settings' };
  }
  if (source.mode === 'ignore') {
    return { status: 'skipped', received, source: source.source, items: 0, error: 'Source set to ignore' };
  }

  // A message on a thread we've replied to is the submitter's answer: it updates the
  // original Pending rows and creates no new item or reply.
  const answered = replies.findAnsweredReply(msg, source.source, ctx);

  const { images, pdfs, notes, unusable } = await prepareAttachments(
    msg.attachments,
    (att) => g.getAttachmentData(msg.id, att)
  );
  const result = await extract({
    msg,
    sourceName: source.source,
    receivedIso: received,
    today: ctx.today,
    images,
    pdfs,
    context: answered ? replies.answerContext(answered, ctx) : '',
  });
  ctx.tokensIn += (result.usage && result.usage.input_tokens) || 0;
  ctx.tokensOut += (result.usage && result.usage.output_tokens) || 0;

  if (answered) {
    const { updated, added } = await replies.applyAnswer({ msg, reply: answered, result, ctx, received });
    // A question or new issue on the thread needs a human: flagged with a Claude draft
    // for Send/Edit/Skip in the action email, never auto-sent. Never fails the message
    // (a retry would re-apply the answer); the run fails instead so GitHub emails Jon.
    let follow;
    try {
      const f = await replies.planFollowup({ msg, reply: answered, ctx, added, result });
      follow = f.flagged ? `follow-up flagged (${f.reason})` : `no follow-up needed (${f.reason})`;
    } catch (err) {
      ctx.replyErrors += 1;
      follow = 'follow-up check failed';
      console.error(`${id}: follow-up check failed: ${(err && err.message) || err}`);
    }
    return {
      status: 'ok',
      received,
      source: source.source,
      items: 0,
      error: `Answer to reply ${answered.reply_id}: updated ${updated} item(s); ${follow}`,
    };
  }

  // Spam never reaches the approvals queue: no Pending rows, logged as skipped (Holly
  // never replies to it either; replies.js). Spam Claude is unsure of still goes to
  // approval, marked "Possible spam", never auto-published.
  const spam = result.emailClass === 'spam';
  const sureSpam = spam && result.classConfidence >= LOW_CLASS_CONFIDENCE;
  // Unsubscribed senders (Do Not Send, or a Subscribers row that isn't active): nothing
  // they send is published and Holly doesn't reply; Jon gets one alert email per run
  // (Jon, 31 Oct). Addresses never reach the public log.
  const offReason = !sureSpam && result.items.length ? offListReason(ctx, msg.fromAddress) : '';
  if (offReason) {
    ctx.offListAlerts.push({ from: msg.from, subject: msg.subject, items: result.items.map((i) => i.title),
      reason: offReason, link: g.gmailLink(msg) });
    return {
      status: 'skipped',
      received,
      source: source.source,
      items: 0,
      error: `Unsubscribed sender: ${result.items.length} item(s) not added, no reply; Jon alerted`,
    };
  }
  const items = sureSpam ? [] : result.items;

  // Already listed (3 Nov): one check per item against what the site has or is about to have.
  const listed = items.length ? dupes.listings(ctx.existing) : [];
  const found = [];
  for (const item of items) found.push(spam ? null : await dupes.check(item, listed, { messageId: msg.id, text: msg.text }));
  // Sender check (Jon, 4 Nov): flag an update that isn't from whoever sent the entry in.
  for (const d of found.filter(Boolean)) d.same_sender = dupes.sameSender(d, msg.fromAddress, ctx.existing, replies.samePerson);
  if (found.some(Boolean)) console.log(`${id}: ${found.filter(Boolean).length} item(s) already listed.`);

  const link = g.gmailLink(msg);
  const knownSender = source.mode === 'auto' || senderKnown(msg.fromAddress, ctx);
  const rows = items.map((item, n) => {
    const img = item.image_index >= 0 ? images[item.image_index] : null;
    const repeat = findRepeat(item, img && img.hash, ctx.existing);
    // The same item sent to the other site's address (stage 4b): waits for Jon, never published twice.
    const cross = repeat ? null : findRepeat(item, img && img.hash, ctx.otherExisting || []);
    const noteParts = [item.notes, ...notes];
    if (repeat) {
      noteParts.push(`Possible repeat of ${repeat.row.id} (${repeat.byImage ? 'same image' : 'same title/date'})`);
    }
    if (cross) {
      noteParts.push(`Possible repeat of ${cross.row.id} on the ${site.shortName(cross.row._site)} website (${cross.byImage ? 'same image' : 'same title/date'})`);
    }
    // Trusted sender: published without approval unless the item needs a human anyway.
    let decided = spam
      ? { status: 'pending' }
      : trust.applyTrust(decideStatus(item, source.mode, ctx.holiday), item,
        msg.fromAddress, ctx.trusted, { anonymous: result.anonymous, outOfScope: result.outOfScope });
    if (decided.byTrust) noteParts.push('trusted');
    else if (decided.trustedSource) noteParts.push('trusted source');
    const dup = found[n];
    if (dup) {
      noteParts.push(dupes.noteFor(dup));
      decided = { ...decided, status: 'pending' }; // never published as a new item, in any mode
    }
    if (cross) decided = { ...decided, status: 'pending' };
    const hold = ctx.holiday && decided.status === 'auto'
      ? holidayHold(item, { anonymous: result.anonymous, knownSender }) : '';
    if (hold) {
      noteParts.push(`Waiting although holiday mode is on: ${hold}`);
      decided = { ...decided, status: 'pending' };
    }
    decided = holdRegular(item, decided, noteParts);
    if (item.sites) noteParts.push(`Holly: only for the ${site.shortName(item.sites)} website${item.sites_reason ? `: ${item.sites_reason}` : ''}`);
    if (item.holly_note) noteParts.push(`Holly: ${item.holly_note}`);
    if (spam) noteParts.push(`Possible spam (confidence ${result.classConfidence})`);
    const row = {
      id: `${msg.id}-${n + 1}`,
      received,
      source: source.source,
      from: msg.from,
      subject: msg.subject,
      title: item.title,
      event_date: item.event_date,
      event_time: item.event_time,
      village: item.village,
      category: item.category,
      summary: item.summary,
      cost: item.cost,
      contact: item.contact,
      link_text: item.link_text,
      link_url: item.link_url,
      link2_text: item.link2_text,
      link2_url: item.link2_url,
      confidence: item.confidence,
      urgent: item.urgent,
      people_in_image: item.people_in_image,
      political_commercial: item.political_commercial,
      possible_repeat: Boolean(repeat || cross),
      // Which sites (stage 4b): '' = both; added at the end of Pending the first time it is needed.
      sites: item.sites || '',
      image_part_id: img ? img.partId : '',
      image_filename: img ? img.filename : '',
      image_hash: img ? img.hash : '',
      alt_text: item.alt_text,
      image_url: '',
      gmail_link: link,
      status: decided.status,
      // Resubmitting doesn't reset limits: carry counts over from the earlier item.
      newsletter_count: repeat ? Number(repeat.row.newsletter_count) || 0 : 0,
      flyer_count: repeat && repeat.byImage ? Number(repeat.row.flyer_count) || 0 : 0,
      message_id: msg.id,
      notes: noteParts.filter(Boolean).join(' | '),
      thread_id: msg.threadId,
      missing: item.missing.join(','),
      // "Use my wording" columns (lib/wording.js); ignored if the Sheet lacks them.
      official: item.official,
      verbatim_requested: item.verbatim_requested,
      own_text: item.own_text,
      // Road items (Roads page map; publish reads them); ignored if the Sheet lacks the columns.
      road: item.road,
      end_date: item.end_date,
      road_coords: item.road_coords,
      // Web links in the email, for image suggestions (scripts/suggest); ignored if the Sheet lacks the column.
      links: extractLinks(msg.text).join(' '),
      // Holiday mode: nobody is choosing, so official and verbatim items use their words.
      wording: ctx.holiday && offersChoice(item) ? 'own' : '',
      // Already listed (duplicates.js); ignored if the Sheet lacks the column (the note still says so).
      duplicate: dup ? JSON.stringify(dup) : '',
    };
    const flags = replies.itemPolicy({ ...row, classified: item.classified }, msg.internalDate);
    if (result.anonymous) flags.push('anonymous');
    row.policy_flags = flags.join(',');
    // Veto window (autonomy stage 3, autowindow.mjs): a kind Jon has switched on, whose latest
    // 20 decisions were all as written, publishes itself at this time unless he stops it.
    // Never anything on the never-automatic list (blockers), and never in holiday mode.
    if (ctx.window && !spam) {
      const at = ctx.window.rules.planWindow(row, ctx.window, ctx.window.rules.ukStamp(Date.now()), { outOfScope: result.outOfScope });
      if (at) {
        row.auto_at = at;
        row.notes = [row.notes, `Publishes itself at ${at} unless you stop it (veto window)`].filter(Boolean).join(' | ');
        ctx.windowed.push({ title: row.title, kind: row.category, at });
      }
    }
    return row;
  });

  if (rows.some((r) => r.sites)) await g.ensureColumn('Pending', 'sites');
  if (rows.length) await g.appendRows('Pending', rows);
  rows.forEach((r) => ctx.existing.push(r)); // later emails in this run can match these
  await itemFeedback.record(rows); // Holly's drafts, for Jon's edits to teach her

  // Never fails the message: a retry would duplicate the Pending rows. A missed reply
  // beats a duplicate; the run still fails so GitHub emails Jon.
  let replyNote = '';
  try {
    const planned = await replies.planReply({ msg, sourceName: source.source, result, rows, ctx, unusable });
    replyNote = replies.logNoteFor(planned); // per-sender limit: ack dropped / clarification held
  } catch (err) {
    ctx.replyErrors += 1;
    console.error(`${id}: reply planning failed: ${(err && err.message) || err}`);
  }

  return {
    status: sureSpam ? 'skipped' : 'ok',
    received,
    source: source.source,
    items: rows.length,
    error: [
      sureSpam ? `Spam: ${result.request || 'no request'} (${result.items.length} item(s) not added)`
        : rows.length ? '' : `No items: ${result.skipReason || 'none found'}`,
      replyNote,
      unusable.length ? `Unusable attachment(s): ${unusable.join(', ')}` : '',
    ].filter(Boolean).join(' | '),
  };
}

async function main() {
  const { sources, settings } = await g.readSettings();
  const learnt = await replies.primeLearning(); // Holly's lessons and recent corrections for this run's drafts
  await primeWriteups((learnt && learnt.writeup) || []); // the same lessons, and Jon's recent edits, for her write-ups
  // Run workflow's start date box: "2026-10-08" overrides Gmail and feeds;
  // "rss:2026-10-08" overrides feeds only (Gmail keeps Settings start_date).
  const rawOverride = String(process.env.START_DATE_OVERRIDE || '').trim();
  const rssOnly = /^rss:/i.test(rawOverride);
  const override = rssOnly ? '' : rawOverride;
  const startYmd = parseYmd(override) || parseYmd(settings.start_date);
  if (!startYmd) throw new Error(`Invalid start date: "${override || settings.start_date}"`);
  const rssStartYmd = rssOnly ? parseYmd(rawOverride.slice(4)) : startYmd;
  if (!rssStartYmd) throw new Error(`Invalid feed start date: "${rawOverride}"`);
  const holiday = String(settings.holiday_mode || '').toUpperCase() === 'TRUE';
  const replyMode = replies.repliesMode(settings);

  const logRows = await g.readTable('Log');
  const logById = new Map(logRows.map((r) => [r.message_id, r]));
  const existing = await g.readTable('Pending');
  const replyRows = replyMode === 'off' ? [] : await g.readTable('Replies');
  // Fails safe: without the Trusted tab nothing is auto-published by trust.
  let trusted = new Set();
  try {
    trusted = await trust.loadTrusted();
  } catch (err) {
    console.warn(`Trusted tab unreadable, trust ignored this run: ${(err && err.message) || err}`);
  }

  const label = process.env.GMAIL_LABEL || site.siteConfig().gmailLabel || 'Lenches Website/2 Pipeline';
  const ids = (await g.listMessageIds(label, londonMidnightEpoch(startYmd)))
    .reverse(); // oldest first
  // One email to both sites' addresses carries both labels: it belongs to the site listed first
  // (the Lenches), whose run handles it for both (Harvington stage 4b).
  const elsewhere = new Map();
  for (const s of site.SITES.slice(0, site.SITES.indexOf(site.SITE))) {
    const theirs = site.siteConfigFor(s).gmailLabel;
    if (!theirs) continue;
    for (const mid of await g.listMessageIds(theirs, londonMidnightEpoch(startYmd))) elsewhere.set(mid, s);
  }
  // The other sites' waiting and live items, for the cross-site repeat check. Read-only; a
  // failure only skips the check.
  const otherExisting = [];
  for (const s of site.otherSites()) {
    try {
      const rows = await g.readOtherTable(s, 'Pending');
      otherExisting.push(...rows.filter((r) => ['pending', 'approved', 'auto'].includes(String(r.status || '').trim().toLowerCase())));
    } catch (err) {
      console.warn(`${s} Pending unreadable, no cross-site repeat check this run: ${(err && err.message) || err}`);
    }
  }
  const todo = ids.filter((id) => {
    const r = logById.get(id);
    return !r || (r.status === 'error' && (Number(r.retries) || 0) < MAX_RETRIES);
  });
  const batch = todo.slice(0, MAX_MESSAGES_PER_RUN);

  console.log(`Start ${startYmd}${override ? ' (override)' : ''}${rssOnly ? `, feeds from ${rssStartYmd} (override)` : ''}, holiday mode ${holiday ? 'ON' : 'off'}, replies ${replyMode}, ${trusted.size} trusted source(s).`);
  console.log(`${ids.length} labelled, ${todo.length} to process, ${batch.length} this run.`);

  const ctx = {
    sources,
    settings,
    holiday,
    trusted,
    existing,
    replies: replyRows,
    replyErrors: 0,
    today: londonDate(Date.now()),
    tokensIn: 0,
    tokensOut: 0,
    otherExisting,
    offList: await loadOffList(),
    offListAlerts: [],
    window: holiday ? null : await loadWindow(settings),
    windowed: [],
  };
  let failed = 0;
  let gaveUp = 0;

  for (const id of batch) {
    const prev = logById.get(id);
    const prevRetries = prev ? Number(prev.retries) || 0 : 0;
    let outcome;
    try {
      const other = elsewhere.get(id);
      outcome = other
        ? { status: 'skipped', received: '', source: '', items: 0, error: `Also sent to the ${site.shortName(other)} website: handled there` }
        : await processMessage(id, ctx);
      outcome.retries = prevRetries;
    } catch (err) {
      const retries = prevRetries + 1;
      failed += 1;
      if (retries >= MAX_RETRIES) gaveUp += 1;
      outcome = {
        status: 'error',
        received: prev ? prev.received : '',
        source: prev ? prev.source : '',
        items: 0,
        error: String((err && err.message) || err).slice(0, 500),
        retries,
      };
      console.error(`${id}: ${logsafe.scrub(outcome.error)}`);
    }
    const fields = {
      message_id: id,
      received: outcome.received,
      processed_at: londonDateTime(Date.now()),
      source: outcome.source,
      status: outcome.status,
      items_created: outcome.items,
      error: outcome.error,
      retries: outcome.retries,
    };
    if (prev) await g.updateRow('Log', prev._row, fields);
    else await g.appendRows('Log', [fields]);
    const note = logsafe.outcomeNote(outcome.error);
    console.log(`${id}: ${outcome.status}, ${outcome.items} item(s)${note ? ` — ${note}` : ''}`);
  }

  if (todo.length > batch.length) console.log(`${todo.length - batch.length} left for the next run.`);

  // RSS feeds: signpost items, approval by source mode, no replies. Before the urgent
  // alert so an urgent feed item is flagged in the same run. A feed that can't be
  // fetched only warns; an item that fails MAX_RETRIES times fails the run.
  const automatic = AUTO_EVENTS.includes(process.env.GITHUB_EVENT_NAME);
  if (!automatic || RSS_HOURS.includes(londonHour(Date.now()))) {
    try {
      const r = await rss.run(ctx, logById, londonMidnightEpoch(rssStartYmd) * 1000,
        { londonDateTime, findRepeat, decideStatus, holidayHold });
      failed += r.failed;
      gaveUp += r.gaveUp;
    } catch (err) {
      console.error(`RSS: ${(err && err.message) || err}`);
      process.exitCode = 1;
    }
  } else {
    console.log('RSS: not a feed run (06:00, 14:00, 20:00 UK and manual runs only).');
  }

  console.log(`Done. ${failed} failed. Claude tokens: ${ctx.tokensIn} in (+${claudeStats.cacheRead} cached, +${claudeStats.cacheWrite} cache write), ${ctx.tokensOut} out.`);

  if (ctx.offListAlerts.length) {
    try {
      await sendOffListAlert(ctx.offListAlerts, settings);
      console.log(`Unsubscribed-sender alert sent (${ctx.offListAlerts.length} email(s) not published).`);
    } catch (err) {
      console.error(`Unsubscribed-sender alert failed: ${(err && err.message) || err}`);
      process.exitCode = 1; // GitHub emails the failure; the Log rows say "Unsubscribed sender"
    }
  }

  try {
    await sendWindowHeadsUp(ctx, settings);
  } catch (err) {
    console.error(`Veto window heads-up failed (the panel still shows the items): ${(err && err.message) || err}`);
  }

  // Runs every time, not just when new items arrive, so a failed alert is retried next run.
  try {
    await sendUrgentAlerts(settings, holiday);
  } catch (err) {
    console.error(`Urgent alert failed (will retry next run): ${(err && err.message) || err}`);
    process.exitCode = 1; // GitHub emails the failure
  }

  // Jon's Edit emails (corrected reply text he sent himself): sent in place of the draft.
  try {
    await edits.applyEdits(settings);
  } catch (err) {
    console.error(`Edits: ${(err && err.message) || err}`);
    process.exitCode = 1;
  }

  // Sends queued replies and 24h-expired approvals (live mode only).
  try {
    await replies.sendDueReplies(settings, holiday);
  } catch (err) {
    console.error(`Replies: ${(err && err.message) || err}`);
    process.exitCode = 1;
  }
  // First run after holiday mode goes off: one email listing what Holly sent meanwhile.
  if (!holiday) {
    try {
      await welcome.sendWelcomeBack(settings);
    } catch (err) {
      console.error(`Welcome-back digest failed (will retry next run): ${(err && err.message) || err}`);
      process.exitCode = 1;
    }
  }
  if (ctx.replyErrors) {
    console.error(`${ctx.replyErrors} reply plan(s) or follow-up check(s) failed; see the log above.`);
    process.exitCode = 1;
  }

  if (gaveUp) {
    // Fails the run so GitHub emails an alert; the item won't be retried again.
    console.error(`${gaveUp} message(s) or feed item(s) failed ${MAX_RETRIES} times and need attention.`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { main, processMessage, holidayHold, senderKnown, decideStatus, findRepeat, offListReason, offListAlertText };
