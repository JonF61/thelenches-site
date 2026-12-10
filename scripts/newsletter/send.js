// scripts/newsletter/send.js
// Step 5b part 2: sends a built-and-tested issue, as set by Settings newsletter_mode:
//   off     refuses.
//   shadow  dry run: every pre-check, counts would-be recipients, records them on the
//           Issues row (the >10% baseline) and marks a tested issue "shadow". Sends nothing.
//   canary  real sends to Settings canary_to only (code-limited to CANARY_DOMAINS).
//           Sends rows use issue_id "<issue>:canary"; the issue's status is unchanged.
//   live    real sends to Subscribers minus Do Not Send. Only on/after LIVE_FROM (code).
// Env: GOOGLE_SA_KEY, SHEET_ID, GMAIL_USER, ISSUE_DATE (required), CONFIRM_COUNT
// (canary/live: must equal the computed recipient count), RUN_ID (lock owner),
// APPROVAL_SIGNING_KEY + WORKER_URL (per-recipient unsubscribe links).
// Part 3 (Worker buttons and cron):
//   EXPECT_HASH / EXPECT_MODE  from the signed Send button: refuse if the tested hash or
//                              Settings newsletter_mode has changed since the preview.
//   AUTOSEND=true              Thu 08:00: does nothing unless holiday mode is on AND the
//                              mode is live; then sends a tested issue with the computed
//                              count, all other pre-checks unchanged.
// Frozen content (3 Oct): sends the issue saved in the Issues "snapshot" column by the
// build, never a fresh selection, so later ingestion, publishing or edits can't change it.
// The snapshot must still render to the tested hash (catches newsletter code changes).
// Safeguards: Send-mail-as guard and From re-check (message 1, then every 25th); Sends
// rows "sending" before and "sent" after each batch; a resume skips sent, marks leftover
// "sending" as stuck (never resent) and checks Sent; 1,500 per rolling 24h (Sends +
// Replies); abort if recipients drop >10% vs last issue.
'use strict';

const zlib = require('zlib');
const { google } = require('googleapis');
const g = require('../ingest/google');
const { linksEnabled } = require('../ingest/links');
const { render } = require('./render');
const { personalise } = require('./unsub');
const { trackIssue } = require('./track');

const TZ = 'Europe/London';
const { siteConfig, otherSites } = require('../../lib/site');

// The site's own sending address (site.json; Harvington stage 5a).
const FROM = String(siteConfig().email || 'website@thelenches.org.uk');
const LIVE_FROM = '2026-10-15'; // brought forward from 22 Oct (MailerLite login lost 15 Oct)
// Both sites send from one Workspace account (about 2,000 a day): every site's sends and replies
// in the last 24 hours count. A warning from DAY_WARN; nothing sent past DAY_LIMIT (Jon, 16 Nov).
const DAY_WARN = 1500;
const DAY_LIMIT = 1900;
const MAX_DROP = 0.10;
const BATCH = 10;
const GAP_MS = 1000;
const FROM_CHECK_EVERY = 25;
const MAX_CONSECUTIVE_FAILS = 5;
// Retry (10 Dec, Jon): an address Gmail refused with a temporary error (5xx, 408) is tried
// again at the end of the run, after each wait in RETRY_WAITS_MS. A permanent refusal (other
// 4xx, e.g. a bad address) is not retried; hard bounces arrive later and the Daily
// diagnostic moves them to Do Not Send. Rows already "sent" or "stuck" are never touched.
const RETRY_WAITS_MS = [30 * 1000, 2 * 60 * 1000];
// Sent with a warning (10 Dec, Jon): a live run that reaches everyone but a few addresses
// finishes green (status sent, a warning in the log and Issues notes) instead of failing.
const WARN_ONLY_MAX = 5; // failed + stuck at most this many…
const WARN_ONLY_SHARE = 0.02; // …and at most this share of the recipients
const TIME_BUDGET_MS = 50 * 60 * 1000; // workflow timeout is 60 min
const CANARY_DOMAINS = [...new Set(['thelenches.org.uk', 'alphaquad.co.uk', String(siteConfig().domain || '')].filter(Boolean))];
const MODES = ['off', 'shadow', 'canary', 'live'];
const COUNTED = ['sent', 'shadow'];
// Site update keys (s:..., in item_keys) are retired by select.js only once an issue is
// "sent": shadow keeps its status, canary leaves the status alone, so neither uses them up.
const SENDS_HEADERS = ['issue_id', 'email', 'status', 'started_at', 'sent_at', 'gmail_id', 'run_id', 'notes'];
const ISSUES_HEADERS = ['issue_id', 'issue_date', 'status', 'content_hash', 'item_keys', 'image_keys',
  'subject', 'sent_at', 'recipients', 'notes', 'send_run', 'counts_applied_at', 'snapshot'];
const PENDING_HEADERS = ['id', 'newsletter_count', 'flyer_count'];
// Lower case only (inputs are lower-cased first). No quotes: sendMail rejects them.
const ADDRESS_RE = /^[a-z0-9.!#$%&*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/;

const str = (v) => String(v ?? '').trim();
const lc = (v) => str(v).toLowerCase();
const truthy = (v) => /^(true|yes|y|1)$/i.test(str(v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errMsg = (e) => String((e && e.message) || e).replace(/\s+/g, ' ').slice(0, 200);
const londonDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ms);

// "YYYY-MM-DD HH:MM:SS", UK time (the Sheet's other tabs use UK time too).
// Anonymous open and click counts are on while site.json has "newsletterCounts": true.
function countsOn() {
  try {
    return JSON.parse(require('fs').readFileSync(require('../../lib/site.js').siteDir('_data', 'site.json'), 'utf8')).newsletterCounts === true;
  } catch {
    return false;
  }
}

// True if the Worker's /o answers with its image (a non-date issue, so nothing is counted).
async function workerCounts() {
  try {
    const r = await fetch(`${String(process.env.WORKER_URL || '').replace(/\/+$/, '')}/o?i=check`, { signal: AbortSignal.timeout(10000) });
    return r.ok && /^image\/gif/i.test(r.headers.get('content-type') || '');
  } catch {
    return false;
  }
}

function stamp(ms = Date.now()) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms)) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

// Any Sheet timestamp (ISO UTC, or UK "YYYY-MM-DD HH:MM[:SS]") as UK "YYYY-MM-DD HH:MM", or ''.
function minuteKey(v) {
  const s = str(v);
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s) && !Number.isNaN(Date.parse(s))) return stamp(Date.parse(s)).slice(0, 16);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return m ? `${m[1]} ${m[2]}` : '';
}

const appendNote = (old, add) => [str(old), add].filter(Boolean).join('; ').slice(-500);

// The issue as built and tested: deflated JSON (base64) from the Issues "snapshot" cell.
function loadSnapshot(row) {
  const b64 = str(row.snapshot);
  if (!b64) throw new Error('snapshot cell is blank');
  const model = JSON.parse(zlib.inflateSync(Buffer.from(b64, 'base64')).toString('utf8'));
  if (!model || model.issueDate !== str(row.issue_id).slice(0, 10)) throw new Error('snapshot is for a different issue');
  return model;
}

/* ------------------------------------------------------ Google helpers -- */

let sheetsClient;
let gmailReadClient;

function saKey() {
  return JSON.parse(process.env.GOOGLE_SA_KEY || '{}');
}

function sheets() {
  if (!sheetsClient) {
    const key = saKey();
    const auth = new google.auth.JWT({
      email: key.client_email, key: key.private_key,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });
    sheetsClient = google.sheets({ version: 'v4', auth });
  }
  return sheetsClient;
}

// Read-only Gmail, used only to look for a message in Sent after a crash.
function gmailRead() {
  if (!gmailReadClient) {
    const key = saKey();
    const auth = new google.auth.JWT({
      email: key.client_email, key: key.private_key,
      scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      subject: process.env.GMAIL_USER,
    });
    gmailReadClient = google.gmail({ version: 'v1', auth });
  }
  return gmailReadClient;
}

function colLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function headersOf(tab) {
  const res = await sheets().spreadsheets.values.get({ spreadsheetId: g.spreadsheetId(), range: `'${tab}'!1:1` });
  return ((res.data.values || [])[0] || []).map((h) => str(h));
}

// Many rows in ONE Sheets write. updates: [[rowNumber, { header: value }], ...].
// Setting values is idempotent, so a failed write is retried (up to 3 tries).
async function writeRows(tab, headers, updates) {
  const data = [];
  for (const [row, fields] of updates) {
    for (const [k, v] of Object.entries(fields)) {
      if (!headers.includes(k)) continue;
      data.push({ range: `'${tab}'!${colLetter(headers.indexOf(k))}${row}`, values: [[v ?? '']] });
    }
  }
  if (!data.length) return;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await sheets().spreadsheets.values.batchUpdate({
        spreadsheetId: g.spreadsheetId(),
        requestBody: { valueInputOption: 'RAW', data },
      });
      return;
    } catch (err) {
      if (attempt >= 3) throw err;
      console.warn(`Sheets write to ${tab} failed (${errMsg(err)}); retrying.`);
      await sleep(5000 * attempt);
    }
  }
}

// Gmail ID of a message in Sent to `email` with this exact subject (last 3 days), or ''.
async function findInSent(email, subject) {
  const after = Math.floor((Date.now() - 3 * 86400000) / 1000);
  const res = await gmailRead().users.messages.list({ userId: 'me', q: `in:sent to:${email} after:${after}`, maxResults: 10 });
  for (const m of res.data.messages || []) {
    const msg = await g.getMessage(m.id);
    if (msg.subject === subject) return m.id;
  }
  return '';
}

async function assertSendAs() {
  const allowed = await g.sendAsAddresses();
  if (!allowed.includes(FROM)) throw new Error(`${FROM} is not a "Send mail as" address on ${process.env.GMAIL_USER}`);
}

// A Gmail refusal worth trying again later: server errors and timeouts, never quota (that
// stops the run) or a 4xx about the message or address.
function isTemporary(err) {
  const status = err && err.response && Number(err.response.status);
  return status >= 500 || status === 408;
}

// Whether a finished run's leftovers are few enough to count as sent with a warning.
function warnOnly(res, total) {
  const bad = (res.failed || 0) + (res.stuck || 0);
  return bad > 0 && bad <= WARN_ONLY_MAX && bad <= Math.max(1, Math.floor(total * WARN_ONLY_SHARE));
}

function isQuota(err) {
  const status = err && err.response && err.response.status;
  return status === 429 || /quota|rate ?limit|limit exceeded|too many/i.test(errMsg(err));
}

/* ---------------------------------------------------------- Recipients -- */

// Subscribers minus Do Not Send: lower-cased, trimmed, deduped, syntax-checked.
// If Subscribers has a status column, only blank or "active" rows count.
function buildRecipients(subscribers, dns, problems) {
  if (!subscribers.length) { problems.push('Subscribers tab is empty'); return { list: [], info: '' }; }
  if (!subscribers.some((r) => 'email' in r)) { problems.push('Subscribers has no "email" header'); return { list: [], info: '' }; }
  if (dns.length && !dns.some((r) => 'email' in r)) { problems.push('Do Not Send has no "email" header'); return { list: [], info: '' }; }
  const blocked = new Set(dns.map((r) => lc(r.email)).filter(Boolean));
  const seen = new Set();
  let invalid = 0;
  let inactive = 0;
  let onDns = 0;
  let dupes = 0;
  for (const r of subscribers) {
    const e = lc(r.email);
    if (!e) continue;
    if ('status' in r && str(r.status) && lc(r.status) !== 'active') { inactive += 1; continue; }
    if (!ADDRESS_RE.test(e)) { invalid += 1; console.warn(`Invalid address skipped: Subscribers row ${r._row}`); continue; }
    if (blocked.has(e)) { onDns += 1; continue; }
    if (seen.has(e)) { dupes += 1; continue; }
    seen.add(e);
  }
  const info = `${onDns} on Do Not Send, ${dupes} duplicate, ${invalid} invalid, ${inactive} not active`;
  return { list: [...seen].sort(), info };
}

function canaryList(value, problems) {
  const list = [...new Set(str(value).toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  if (!list.length) problems.push('Settings canary_to is blank');
  for (const e of list) {
    const domain = e.split('@')[1] || '';
    if (!ADDRESS_RE.test(e) || !CANARY_DOMAINS.includes(domain)) {
      problems.push(`canary_to "${e}" is not allowed (only @${CANARY_DOMAINS.join(', @')})`);
    }
  }
  return list;
}

// Recipient count of the latest earlier issue that was sent or shadowed.
function baseline(issues, issueDate) {
  const prev = issues
    .filter((r) => str(r.issue_date).slice(0, 10) < issueDate && COUNTED.includes(lc(r.status)) && Number(r.recipients) > 0)
    .sort((x, y) => str(x.issue_date).localeCompare(str(y.issue_date)));
  const last = prev[prev.length - 1];
  return last ? { issue: str(last.issue_id), count: Number(last.recipients) } : null;
}

// Messages sent in the last 24h by the pipeline (Sends + Replies).
// The other websites' sends and replies in the last 24 hours (their own Sheets, read-only).
// A Sheet that can't be read counts as unknown: refuse rather than risk the account's limit.
async function otherSitesUsed(read = g.readOtherTable) {
  const tab = async (site, name) => {
    try {
      return await read(site, name);
    } catch (e) {
      if (/Unable to parse range/i.test(String(e.message))) return []; // no such tab yet: nothing sent
      throw new Error(`Daily limit: could not read the ${site} Sheet's ${name} tab (${e.message}); nothing sent`);
    }
  };
  let n = 0;
  for (const site of otherSites()) n += usedLast24h(await tab(site, 'Sends'), await tab(site, 'Replies'));
  return n;
}

function usedLast24h(sends, replies) {
  const since = stamp(Date.now() - 86400000).slice(0, 16);
  const recent = (rows, statuses) => rows.filter((r) => statuses.includes(lc(r.status)) && minuteKey(r.sent_at || r.started_at) >= since).length;
  return recent(sends, ['sent', 'sending', 'stuck']) + recent(replies, ['sent', 'sending']);
}

/* ----------------------------------------------------- Pending counts -- */

// After a live send: Pending newsletter_count / flyer_count = the Issues tally
// (sent or shadow issues, this one included), never lowered. Runs once per issue.
async function applyCounts(issueDate) {
  const [issues, pending, pHeaders] = await Promise.all([g.readTable('Issues'), g.readTable('Pending'), headersOf('Pending')]);
  const row = issues.filter((r) => str(r.issue_id) === issueDate).pop();
  if (!row || lc(row.status) !== 'sent') throw new Error(`applyCounts: issue ${issueDate} is not sent`);
  if (str(row.counts_applied_at)) { console.log('Pending counts already applied.'); return; }
  const tally = (field) => {
    const map = new Map();
    for (const r of issues.filter((x) => COUNTED.includes(lc(x.status)))) {
      for (const k of new Set(str(r[field]).split(/\s+/).filter(Boolean))) map.set(k, (map.get(k) || 0) + 1);
    }
    return map;
  };
  const shown = tally('item_keys');
  const imaged = tally('image_keys');
  const mine = new Set(str(row.item_keys).split(/\s+/).filter(Boolean));
  const mineImg = new Set(str(row.image_keys).split(/\s+/).filter(Boolean));
  const updates = [];
  for (const p of pending) {
    const k = `p:${str(p.id)}`;
    if (!str(p.id) || !mine.has(k)) continue;
    const fields = { newsletter_count: Math.max(Number(p.newsletter_count) || 0, shown.get(k) || 0) };
    if (mineImg.has(k)) fields.flyer_count = Math.max(Number(p.flyer_count) || 0, imaged.get(k) || 0);
    updates.push([p._row, fields]);
  }
  await writeRows('Pending', pHeaders, updates);
  await g.updateRow('Issues', row._row, { counts_applied_at: new Date().toISOString() });
  console.log(`Pending counts updated on ${updates.length} rows.`);
}

/* -------------------------------------------------------- Send loop -- */

async function sendAll({ key, targets, issue, fromName, runId, startedMs, waits = RETRY_WAITS_MS, gapMs = GAP_MS }) {
  const sHeaders = await headersOf('Sends');
  const target = new Set(targets);
  const mineOf = async () => (await g.readTable('Sends')).filter((r) => str(r.issue_id) === key);

  // 1. Resume: leftover "sending" rows (a crash mid-batch) become "stuck", never resent.
  let rows = await mineOf();
  const leftovers = rows.filter((r) => lc(r.status) === 'sending');
  if (leftovers.length) {
    const upd = [];
    for (const r of leftovers) {
      let note = 'stuck: was "sending" at resume; not resent';
      try {
        const id = await findInSent(lc(r.email), issue.subject);
        note += id ? `; found in Sent (${id})` : '; not found in Sent';
      } catch (err) { note += `; Sent check failed (${errMsg(err)})`; }
      upd.push([r._row, { status: 'stuck', notes: appendNote(r.notes, note) }]);
    }
    await writeRows('Sends', sHeaders, upd);
    console.warn(`${leftovers.length} row(s) marked stuck (see Sends notes).`);
  }

  // 2. Queue every target address that has no row yet, in one write.
  const have = new Set(rows.map((r) => lc(r.email)));
  const fresh = targets.filter((e) => !have.has(e));
  if (fresh.length) {
    await g.appendRows('Sends', fresh.map((email) => ({ issue_id: key, email, status: 'queued', run_id: runId })));
    console.log(`Queued ${fresh.length} new row(s).`);
  }
  rows = await mineOf();

  // 3. Queued rows whose address has since left the list are not sent.
  const gone = rows.filter((r) => lc(r.status) === 'queued' && !target.has(lc(r.email)));
  if (gone.length) {
    await writeRows('Sends', sHeaders, gone.map((r) => [r._row, { status: 'failed', notes: 'not sent: no longer a recipient' }]));
  }
  const queue = rows.filter((r) => lc(r.status) === 'queued' && target.has(lc(r.email))).sort((a, b) => a._row - b._row);
  console.log(`${queue.length} to send now (${rows.filter((r) => lc(r.status) === 'sent').length} already sent).`);

  // 4. Batches of 10: mark sending, send ~1/sec, record results.
  let sentThisRun = 0;
  let consecutive = [];
  let stop = '';
  let fromRewritten = '';
  const retryable = []; // rows refused this run with a temporary error
  // Sends one row; returns its Sends update. Sets stop / fromRewritten as before.
  const sendOne = async (r, prefix = '') => {
    const email = lc(r.email);
    try {
      // Each recipient gets their own unsubscribe link (footer + one-click header).
      const mine = personalise(issue, email);
      const id = await g.sendMail({
        to: email, from: FROM, fromName, subject: issue.subject, html: mine.html, text: mine.text,
        headers: {
          ...mine.headers,
          'Auto-Submitted': 'auto-generated',
          Precedence: 'bulk',
        },
      });
      sentThisRun += 1;
      consecutive = [];
      let note = prefix;
      if (sentThisRun === 1 || sentThisRun % FROM_CHECK_EVERY === 0) {
        const check = await g.getMessage(id);
        if (check.fromAddress !== FROM) {
          fromRewritten = `Gmail rewrote From to ${check.fromAddress} (message ${id})`;
          stop = 'From rewritten';
          note = appendNote(note, fromRewritten);
        } else note = appendNote(note, 'From checked');
      }
      return { status: 'sent', sent_at: stamp(), gmail_id: id, notes: note };
    } catch (err) {
      if (!err || !err.response) {
        // No answer from Gmail: it may have sent. Never retry.
        stop = 'no response from Gmail';
        return { status: 'stuck', notes: appendNote(prefix, `no response from Gmail, may have sent: ${errMsg(err)}`) };
      }
      if (isQuota(err)) {
        stop = 'Gmail quota or rate limit';
        return { status: 'queued', started_at: '', notes: appendNote(prefix, `quota: ${errMsg(err)}`) };
      }
      consecutive.push(r._row);
      if (consecutive.length >= MAX_CONSECUTIVE_FAILS) stop = `${MAX_CONSECUTIVE_FAILS} failures in a row`;
      const temp = isTemporary(err);
      if (temp) retryable.push(r);
      return { status: 'failed', notes: appendNote(prefix, `${temp ? '' : 'permanent: '}${errMsg(err)}`) };
    }
  };

  for (let i = 0; i < queue.length && !stop; i += BATCH) {
    if (Date.now() - startedMs > TIME_BUDGET_MS) { stop = 'time budget reached'; break; }
    const batch = queue.slice(i, i + BATCH);
    await writeRows('Sends', sHeaders, batch.map((r) => [r._row, { status: 'sending', started_at: stamp(), run_id: runId }]));
    const results = [];
    for (const r of batch) {
      if (stop) { results.push([r._row, { status: 'queued', started_at: '', notes: `not attempted (${stop})` }]); continue; }
      const t0 = Date.now();
      results.push([r._row, await sendOne(r)]);
      await sleep(Math.max(0, gapMs - (Date.now() - t0)));
    }
    await writeRows('Sends', sHeaders, results);
    if (stop === `${MAX_CONSECUTIVE_FAILS} failures in a row`) {
      // Probably systemic, not bad addresses: put them back in the queue for the resume.
      await writeRows('Sends', sHeaders, consecutive.map((row) => [row, { status: 'queued', started_at: '' }]));
    }
  }

  // 5. Retry: only rows refused this run with a temporary error, only if the run finished
  // cleanly, each wait permitting the time budget. One row at a time, marked sending first.
  let retried = 0;
  for (let pass = 0; pass < waits.length && retryable.length && !stop; pass += 1) {
    const wait = waits[pass];
    if (Date.now() - startedMs + wait > TIME_BUDGET_MS) break;
    console.log(`Retry ${pass + 1}: ${retryable.length} address(es) after ${Math.round(wait / 1000)}s.`);
    await sleep(wait);
    const todo = retryable.splice(0);
    consecutive = [];
    for (const r of todo) {
      if (stop) break;
      await writeRows('Sends', sHeaders, [[r._row, { status: 'sending', started_at: stamp(), run_id: runId }]]);
      const prev = (await mineOf()).find((x) => x._row === r._row);
      const upd = await sendOne(r, appendNote(prev && prev.notes, `retry ${pass + 1}`));
      retried += 1;
      await writeRows('Sends', sHeaders, [[r._row, upd]]);
      await sleep(gapMs);
    }
  }

  const final = await mineOf();
  const count = (s) => final.filter((r) => lc(r.status) === s).length;
  return {
    stop, fromRewritten, sentThisRun, retried,
    sent: count('sent'), queued: count('queued'), failed: count('failed'), stuck: count('stuck'),
  };
}

/* ------------------------------------------------- Resend failed rows -- */

// RESEND_FAILED=true (Run workflow action "resend", 10 Dec, Jon): for a live issue already
// "sent", tries again only the Sends rows marked "failed" whose address is still a recipient.
// Sent and stuck rows are never touched. CONFIRM_COUNT must equal the number to resend.
async function resendFailed({ row, issueDate, mode, settings, subscribers, dns, confirm, runId, startedMs }) {
  if (mode !== 'live') throw new Error(`Resend needs newsletter_mode live, found ${mode}`);
  const problems = [];
  const issue = render(loadSnapshot(row));
  if (issue.hash !== str(row.content_hash)) throw new Error('Snapshot renders differently from the sent copy: newsletter code changed; resend refused');
  if (!linksEnabled()) throw new Error('APPROVAL_SIGNING_KEY or WORKER_URL is missing');
  await assertSendAs();
  const current = new Set(buildRecipients(subscribers, dns, problems).list);
  const sHeaders = await headersOf('Sends');
  const rows = (await g.readTable('Sends')).filter((r) => str(r.issue_id) === issueDate);
  const failed = rows.filter((r) => lc(r.status) === 'failed' && current.has(lc(r.email)));
  console.log(`Resend: ${failed.length} failed address(es) still on the list (${rows.filter((r) => lc(r.status) === 'sent').length} already sent, not touched).`);
  if (!failed.length) { console.log('Nothing to resend.'); return; }
  if (confirm !== String(failed.length)) throw new Error(`Confirm count: you entered "${confirm}", the number to resend is ${failed.length}: nothing sent`);
  await writeRows('Sends', sHeaders, failed.map((r) => [r._row, { status: 'queued', started_at: '', notes: appendNote(r.notes, `resend ${stamp()}`) }]));
  const targets = failed.map((r) => lc(r.email));
  let sendIssue = issue;
  if (countsOn() && await workerCounts()) sendIssue = trackIssue(issue, issueDate);
  const res = await sendAll({ key: issueDate, targets, issue: sendIssue, fromName: g.fromNameFor(settings), runId, startedMs });
  const done = res.sentThisRun;
  const fresh = (await g.readTable('Issues')).find((r) => r._row === row._row) || row;
  await g.updateRow('Issues', row._row, {
    recipients: Number(fresh.recipients || 0) + done,
    notes: appendNote(fresh.notes, `resend ${stamp()}: ${done} of ${targets.length} sent`),
  });
  console.log(`Resend: ${done} of ${targets.length} sent.`);
  if (done < targets.length) throw new Error(`Resend: ${targets.length - done} still not sent: see the Sends tab notes`);
}

/* -------------------------------------------------------------- Main -- */

async function main() {
  const startedMs = Date.now();
  const today = londonDate(startedMs);
  const issueDate = str(process.env.ISSUE_DATE);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error('ISSUE_DATE (YYYY-MM-DD) is required for a send');
  const runId = str(process.env.RUN_ID) || `local-${startedMs}`;
  const confirmIn = str(process.env.CONFIRM_COUNT);
  const autosend = /^true$/i.test(str(process.env.AUTOSEND));
  const resend = /^true$/i.test(str(process.env.RESEND_FAILED));
  const expectHash = lc(process.env.EXPECT_HASH);
  const expectMode = lc(process.env.EXPECT_MODE);

  const [{ settings }, issues, subscribers, dns, sends, replies, iHeaders, sHeaders, pHeaders] = await Promise.all([
    g.readSettings(), g.readTable('Issues'), g.readTable('Subscribers'),
    g.readTable('Do Not Send'), g.readTable('Sends'), g.readTable('Replies'),
    headersOf('Issues'), headersOf('Sends'), headersOf('Pending'),
  ]);

  const mode = lc(settings.newsletter_mode) || 'off';
  if (!MODES.includes(mode)) throw new Error(`Settings newsletter_mode "${mode}" is not one of ${MODES.join('/')}`);
  if (autosend && mode !== 'live') { console.log(`Auto-send: newsletter_mode is ${mode}, not live. Nothing to do.`); return; }
  if (autosend && !truthy(settings.holiday_mode)) { console.log('Auto-send: holiday mode is off (you send from the preview). Nothing to do.'); return; }
  if (mode === 'off') throw new Error('Settings newsletter_mode is off: nothing sent');
  if (expectMode && expectMode !== mode) {
    throw new Error(`This Send button was made in ${expectMode} mode, but Settings newsletter_mode is now ${mode}: nothing sent. Use Rebuild for a fresh preview.`);
  }
  console.log(`Mode: ${mode}${autosend ? ' (holiday auto-send)' : ''}. Issue ${issueDate}. Run ${runId}.`);

  const problems = [];
  const missing = (have, need, tab) => need.filter((h) => !have.includes(h)).forEach((h) => problems.push(`${tab} is missing header "${h}"`));
  missing(iHeaders, ISSUES_HEADERS, 'Issues');
  missing(sHeaders, SENDS_HEADERS, 'Sends');
  missing(pHeaders, PENDING_HEADERS, 'Pending');
  if (problems.length) throw new Error(problems.join('\n'));

  const row = issues.filter((r) => str(r.issue_id) === issueDate).pop();
  if (!row) throw new Error(`No Issues row for ${issueDate}: run the build first`);
  const status = lc(row.status);
  if (autosend && ['sent', 'sending'].includes(status)) { console.log(`Auto-send: issue is already ${status}. Nothing to do.`); return; }

  if (status === 'sent' && resend) {
    await resendFailed({ row, issueDate, mode, settings, subscribers, dns, confirm: confirmIn, runId, startedMs });
    return;
  }
  if (status === 'sent') {
    if (mode === 'live' && !str(row.counts_applied_at)) { await applyCounts(issueDate); return; }
    throw new Error(`Issue ${issueDate} has already been sent`);
  }
  if (status === 'aborted') throw new Error(`Issue ${issueDate} is aborted: check Sends and notes before doing anything else`);
  if (status === 'sending' && mode !== 'live') throw new Error(`Issue ${issueDate} is mid-send: only live mode can resume it`);
  if (!['tested', 'shadow', 'sending'].includes(status)) problems.push(`Issue status is "${status || 'blank'}"; needs tested or shadow (run the build first)`);
  if (autosend && status !== 'tested') problems.push(`Auto-send needs status tested, found "${status}"`);

  // Frozen content: the issue exactly as the build selected and tested it.
  let model = null;
  let issue = null;
  try {
    model = loadSnapshot(row);
    issue = render(model);
  } catch (err) {
    problems.push(`No usable content snapshot on the Issues row (${errMsg(err)}): use Rebuild`);
  }
  if (issue && issue.hash !== str(row.content_hash)) {
    problems.push(`Snapshot renders differently from the tested copy (now ${issue.hash.slice(0, 12)}, tested ${str(row.content_hash).slice(0, 12)}): the newsletter code changed since the build; use Rebuild`);
  }
  if (expectHash && !lc(row.content_hash).startsWith(expectHash)) {
    problems.push('This Send button is for an older build of the issue: use the Send button in the latest preview');
  }
  if (model && model.empty) problems.push('Issue is empty');
  if (autosend && model && !model.holiday) problems.push('Holiday auto-send: this issue was built without holiday mode on; Rebuild first');
  if (mode === 'live' && (today < LIVE_FROM || issueDate < LIVE_FROM)) problems.push(`Live sends are blocked in code before ${LIVE_FROM}`);
  if (mode !== 'shadow' && !linksEnabled()) problems.push('APPROVAL_SIGNING_KEY or WORKER_URL is missing: unsubscribe links cannot be made');
  try { await assertSendAs(); } catch (err) { problems.push(errMsg(err)); }

  // Recipients.
  const full = buildRecipients(subscribers, dns, problems);
  console.log(`Recipients: ${full.list.length} (${full.info}).`);
  const base = baseline(issues, issueDate);
  if (base && full.list.length < base.count * (1 - MAX_DROP)) {
    const msg = `Recipients dropped more than 10%: ${full.list.length} vs ${base.count} for ${base.issue}`;
    if (mode === 'canary') console.warn(`Warning: ${msg}`); else problems.push(msg);
  } else if (base) console.log(`Baseline ${base.issue}: ${base.count}.`);
  else console.log('No earlier sent or shadow issue with a recipient count: 10% check skipped.');

  const key = mode === 'canary' ? `${issueDate}:canary` : issueDate;
  const targets = mode === 'canary' ? canaryList(settings.canary_to, problems) : full.list;
  const confirm = autosend ? String(targets.length) : confirmIn;
  if (mode !== 'shadow') {
    if (confirm !== String(targets.length)) problems.push(`Confirm recipient count: you entered "${confirm}", the computed count is ${targets.length} (if someone unsubscribed since the preview, Rebuild for a fresh Send button)`);
  }
  const already = new Set(sends.filter((r) => str(r.issue_id) === key && lc(r.status) !== 'queued').map((r) => lc(r.email)));
  const toSend = targets.filter((e) => !already.has(e)).length;
  const own = usedLast24h(sends, replies);
  const others = await otherSitesUsed();
  const used = own + others;
  if (used + toSend > DAY_LIMIT) problems.push(`Daily limit: ${used} sent in the last 24h (all websites) + ${toSend} would pass ${DAY_LIMIT}`);
  else if (used + toSend > DAY_WARN) console.warn(`Warning: ${used} sent in the last 24h (all websites) + ${toSend} passes ${DAY_WARN}; the account's limit is about 2,000 a day.`);
  console.log(`Last 24h: ${used} sent (${own} this website, ${others} the others); this run: up to ${toSend}.`);

  if (problems.length) {
    console.error(`Refused (${problems.length} problem${problems.length === 1 ? '' : 's'}):\n- ${problems.join('\n- ')}`);
    throw new Error('Pre-checks failed: nothing sent');
  }

  if (mode === 'shadow') {
    await g.updateRow('Issues', row._row, {
      status: status === 'tested' ? 'shadow' : status,
      recipients: full.list.length,
      notes: appendNote(row.notes, `shadow send ${stamp()}: ${full.list.length} would-be recipients (${full.info})`),
    });
    console.log(`Shadow run OK: nothing sent. A live or canary run would need confirm count ${full.list.length} (live) / ${canaryList(settings.canary_to, []).length} (canary).`);
    return;
  }

  // Lock: record this run as the owner and check nothing else has taken it.
  await g.updateRow('Issues', row._row, { send_run: runId, ...(mode === 'live' ? { status: 'sending' } : {}) });
  const check = (await g.readTable('Issues')).find((r) => r._row === row._row);
  if (!check || str(check.send_run) !== runId) throw new Error('Send lock taken by another run: stopping');

  const fromName = g.fromNameFor(settings);
  // Anonymous counts (site.json newsletterCounts): live sends only, after every check above,
  // so the tested content and its hash are untouched (track.js).
  // Only if the Worker answers its count image: never send links to routes that aren't live.
  let sendIssue = issue;
  if (mode === 'live' && countsOn()) {
    if (await workerCounts()) {
      sendIssue = trackIssue(issue, issueDate);
      console.log(`Counted links: ${sendIssue.trackedLinks}, plus the open image.`);
    } else console.warn('Warning: the Worker\'s count image did not answer: sending with plain links (no counts).');
  }
  const res = await sendAll({ key, targets, issue: sendIssue, fromName, runId, startedMs });
  const summary = `${mode}${autosend ? ' (auto)' : ''} ${stamp()}: ${res.sent} sent, ${res.failed} failed, ${res.stuck} stuck, ${res.queued} queued`
    + (res.retried ? ` (${res.retried} retried)` : '');
  console.log(summary + (res.stop ? ` (stopped: ${res.stop})` : ''));

  if (res.fromRewritten) {
    await g.updateRow('Issues', row._row, { status: mode === 'live' ? 'aborted' : status, notes: appendNote(check.notes, `${summary}; ABORTED: ${res.fromRewritten}`) });
    throw new Error(res.fromRewritten);
  }
  if (res.queued) {
    await g.updateRow('Issues', row._row, { notes: appendNote(check.notes, `${summary}; stopped: ${res.stop}; run again to resume`) });
    throw new Error(`Stopped (${res.stop}) with ${res.queued} still queued: run again to resume`);
  }
  if (mode === 'canary') {
    await g.updateRow('Issues', row._row, { notes: appendNote(check.notes, summary) });
  } else {
    const warning = (res.failed || res.stuck) ? `; WARNING: ${res.failed + res.stuck} address(es) missed, see Sends` : '';
    await g.updateRow('Issues', row._row, {
      status: 'sent', sent_at: new Date().toISOString(), recipients: res.sent,
      notes: appendNote(check.notes, summary + warning),
    });
    await applyCounts(issueDate);
  }
  if (res.stuck || res.failed) {
    const msg = `Finished with ${res.failed} failed and ${res.stuck} stuck: see the Sends tab`;
    if (mode === 'live' && warnOnly(res, targets.length)) {
      // A few addresses missed: the issue went out, so the run is green with a warning.
      console.log(`::warning title=Newsletter sent with a warning::${msg} (the issue is sent: do not press Send again)`);
      console.log('Done, with a warning.');
      return;
    }
    throw new Error(msg);
  }
  console.log('Done.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { sendAll, isTemporary, warnOnly, WARN_ONLY_MAX, buildRecipients, canaryList, baseline, usedLast24h, otherSitesUsed, minuteKey, stamp, loadSnapshot, DAY_WARN, DAY_LIMIT };
