// scripts/diagnostic/index.js
// Daily diagnostic (step 7). Checks the pipeline end to end, applies a few safe
// fixes once only, and records one row per run in the Health tab.
//
// Never touches code, workflow files, subscriber sends or reply resends.
// Alerts by failing the job (GitHub emails Jon), only when a problem is new
// compared with the previous Health row. Details go to $GITHUB_STEP_SUMMARY.
//
// Tokens: GITHUB_TOKEN (actions: write) for runs, re-runs, job logs, re-enabling;
// DISPATCH_TOKEN (checked for validity; opens issues; keep-alive commit).
//
// Sites (22 Dec 2026): diagnostic.yml runs this once per site. Every site but the Lenches gets
// its own checks only (site, DNS, Log, Replies, Pending, bounces, feeds), saved to its own Sheet's
// Health tab, and never alerts by itself. The Lenches run, last, adds the shared checks and
// carries each other site's problems into its own row ("Harvington: ..."), so one row, one
// alert and the panel cover every site.
//
// RSS: fetches each enabled feed itself (ingestion's fetch warnings are console-only).
// Problems only from the Settings start_date on; before that, notes only.
'use strict';

const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const dns = require('dns').promises;
const { google } = require('googleapis');
const g = require('../ingest/google');

const REPO = process.env.GITHUB_REPOSITORY || 'JonF61/thelenches-site';
const WORKER_URL = (process.env.WORKER_URL || 'https://approvals.lenches.workers.dev').replace(/\/+$/, '');
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-4-5-20251001';
const DKIM_SELECTOR = process.env.DKIM_SELECTOR || 'google';
// Every site's Pipeline label (site.json gmailLabel; Harvington stage 4b); GMAIL_LABEL adds one.
const { SITES, SITE, siteConfig, siteConfigFor, otherSites, shortName } = require('../../lib/site');
const SITE_HOST = process.env.SITE_HOST || siteConfig().domain;
const MAIN = SITE === 'lenches';     // the run that does the shared checks and alerts
const GMAIL_LABELS = [...new Set([process.env.GMAIL_LABEL, ...SITES.map((s) => siteConfigFor(s).gmailLabel)]
  .map((l) => String(l || '').trim()).filter(Boolean))];
const TZ = 'Europe/London';

const DAY = 86400000;
const CERT_WARN_DAYS = 14;
const PENDING_STALE_DAYS = 8;
const KEEPALIVE_DAYS = 50;           // GitHub pauses cron after 60 days without activity
const LOG_MAX_RETRIES = 3;           // matches ingest MAX_RETRIES
const GH_GET_ATTEMPTS = 3;           // GitHub GETs retried on 5xx / network errors (12 Oct: one 502 crashed Workflows)
const GH_RETRY_WAIT_MS = 10000;      // 10s, then 20s

const EXCLUDE = ['watchdog-alert.yml', 'diagnostic.yml'];
const RERUNNABLE = ['ingest.yml', 'publish.yml', 'build.yml', 'deploy-worker.yml', 'approval.yml'];
const FAILED = ['failure', 'timed_out', 'startup_failure'];

const problems = [];   // stable strings: compared with the previous Health row
const fixes = [];      // "requeued <id>" etc.; also the once-only record
const notes = [];      // details, varying numbers, error text
const stats = {};
const issueCandidates = [];

/* -------------------------------------------------------------- helpers -- */

const clip = (s, n) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > n ? `${v.slice(0, n - 1)}…` : v;
};
const redact = (s) => String(s || '').replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+/g, '[email]');
const errText = (e) => {
  const d = e && e.response && e.response.data;
  return clip((d && (d.error_description || (d.error && d.error.message) || d.error)) || (e && e.message) || e, 200);
};

function problem(text, detail) {
  if (!problems.includes(text)) problems.push(text);
  if (detail) notes.push(`${text}: ${clip(redact(detail), 200)}`);
}

function londonStamp(ms) {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ms);
  const t = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(ms);
  return `${d} ${t}`;
}
const today = londonStamp(Date.now()).slice(0, 10);

// Runs a check; an unexpected crash is recorded as a stable problem, never thrown.
async function safe(name, fn) {
  try {
    await fn();
  } catch (e) {
    problem(`${name}: check crashed`, errText(e));
    console.error(`${name}:`, e && e.stack ? e.stack : e);
  }
}

function ghOnce(path, { token = process.env.GITHUB_TOKEN, method = 'GET', body } = {}) {
  return fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'lenches-diagnostic',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

// GETs are retried on GitHub 5xx or a network error (transient on GitHub's side);
// anything else (PUT/POST/PATCH) is sent once, as before.
async function gh(path, opts = {}) {
  const attempts = (opts.method || 'GET') === 'GET' ? GH_GET_ATTEMPTS : 1;
  for (let i = 1; ; i += 1) {
    try {
      const r = await ghOnce(path, opts);
      if (r.status < 500 || i >= attempts) {
        if (i > 1) notes.push(`GitHub GET ${path.split('?')[0]}: HTTP ${r.status} after ${i} attempts`);
        return r;
      }
      console.warn(`GitHub GET ${path}: HTTP ${r.status}, retrying (${i}/${attempts})`);
    } catch (e) {
      if (i >= attempts) throw e;
      console.warn(`GitHub GET ${path}: ${errText(e)}, retrying (${i}/${attempts})`);
    }
    await new Promise((ok) => setTimeout(ok, GH_RETRY_WAIT_MS * i));
  }
}

async function ghJson(path, opts = {}) {
  const r = await gh(path, opts);
  if (!r.ok) throw new Error(`GitHub ${opts.method || 'GET'} ${path}: HTTP ${r.status}`);
  return r.status === 204 ? null : r.json();
}

let gmailClient;
function gmail() {
  if (!gmailClient) {
    const key = JSON.parse(process.env.GOOGLE_SA_KEY || '{}');
    const auth = new google.auth.JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
      subject: process.env.GMAIL_USER,
    });
    gmailClient = google.gmail({ version: 'v1', auth });
  }
  return gmailClient;
}

/* ------------------------------------------------------------ workflows -- */

async function logExcerpt(run) {
  try {
    const { jobs } = await ghJson(`/repos/${REPO}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`);
    const job = (jobs || []).find((j) => FAILED.includes(j.conclusion)) || (jobs || [])[0];
    if (!job) return '(no jobs found)';
    const r = await gh(`/repos/${REPO}/actions/jobs/${job.id}/logs`);
    if (!r.ok) return `(log unavailable: HTTP ${r.status})`;
    const lines = (await r.text()).split('\n')
      .map((l) => l.replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s?/, '').trimEnd())
      .filter(Boolean);
    return redact(lines.slice(-40).join('\n')).replace(/```/g, "'''");
  } catch (e) {
    return `(log unavailable: ${errText(e)})`;
  }
}

function workflowProblem(file, reason, run) {
  const text = `${file}: ${reason}`;
  problem(text, `run #${run.run_number} ${run.html_url}`);
  issueCandidates.push({ file, reason, run, text });
}

async function checkWorkflows() {
  const since = Date.now() - DAY;
  const { workflows } = await ghJson(`/repos/${REPO}/actions/workflows?per_page=100`);
  let total = 0;
  let failed = 0;

  for (const wf of workflows || []) {
    const file = wf.path.split('/').pop();
    if (EXCLUDE.includes(file)) continue;

    if (wf.state === 'disabled_inactivity') {
      const r = await gh(`/repos/${REPO}/actions/workflows/${wf.id}/enable`, { method: 'PUT' });
      if (r.status === 204) fixes.push(`re-enabled ${file} (paused by GitHub)`);
      else problem(`${file}: paused by GitHub and re-enable failed`, `HTTP ${r.status}`);
      continue;
    }
    if (wf.state !== 'active') {
      notes.push(`${file} is ${wf.state}`);
      continue;
    }
    // Keep-alive: harmless on an active workflow.
    await gh(`/repos/${REPO}/actions/workflows/${wf.id}/enable`, { method: 'PUT' });

    const { workflow_runs: runs = [] } = await ghJson(
      `/repos/${REPO}/actions/workflows/${wf.id}/runs?status=completed&per_page=10`
    );
    const recent = runs.filter((r) => Date.parse(r.updated_at) >= since);
    total += recent.length;
    failed += recent.filter((r) => FAILED.includes(r.conclusion)).length;

    const considered = runs.filter((r) => !['cancelled', 'skipped'].includes(r.conclusion));
    const latest = considered[0];
    if (!latest || !FAILED.includes(latest.conclusion) || Date.parse(latest.updated_at) < since) continue;

    const last3 = considered.slice(0, 3);
    if (last3.length === 3 && last3.every((r) => FAILED.includes(r.conclusion))) {
      workflowProblem(file, 'last 3 runs failed', latest);
    } else if (latest.run_attempt > 1) {
      workflowProblem(file, 'still failing after a re-run', latest);
    } else if (!RERUNNABLE.includes(file)) {
      workflowProblem(file, 'latest run failed', latest);
    } else {
      const r = await gh(`/repos/${REPO}/actions/runs/${latest.id}/rerun-failed-jobs`, { method: 'POST' });
      if (r.status === 201) fixes.push(`re-ran ${file} run #${latest.run_number}`);
      else workflowProblem(file, 'latest run failed and re-run was refused', latest);
    }
  }
  stats.runs = `${total} runs/24h, ${failed} failed`;
}

/* --------------------------------------------------------------- Google -- */

async function checkGmail() {
  try {
    const res = await gmail().users.labels.list({ userId: 'me' });
    const names = (res.data.labels || []).map((l) => l.name.toLowerCase());
    for (const label of GMAIL_LABELS) if (!names.includes(label.toLowerCase())) problem(`Gmail: label "${label}" missing`);
  } catch (e) {
    problem('Gmail: access failed (auth or delegation)', errText(e));
  }
}

async function checkSheets(ctx) {
  try {
    const s = await g.readSettings();
    ctx.settings = s.settings;
    ctx.sources = s.sources;
    ctx.sheetsOk = true;
  } catch (e) {
    problem('Google Sheets: access failed', errText(e));
  }
}

/* --------------------------------------------------------------- Claude -- */

async function claudeOnce() {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY || '',
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ model: CLAUDE_MODEL, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
  });
  return { status: r.status, body: await r.text() };
}

async function checkClaude() {
  let res = await claudeOnce();
  if (res.status >= 500) {
    await new Promise((ok) => setTimeout(ok, 15000));
    res = await claudeOnce();
  }
  if (res.status === 200) {
    try { const j = JSON.parse(res.body); require('../../lib/claudeusage').record(j.model || CLAUDE_MODEL, j.usage); } catch { /* counts only */ }
    return;
  }
  if (res.status === 401 || res.status === 403) problem('Claude API: key rejected', res.body);
  else if (res.status === 400 && /credit|billing|balance/i.test(res.body)) problem('Claude API: out of credit (billing)', res.body);
  else if (res.status >= 500) notes.push(`Claude API temporarily unavailable (HTTP ${res.status}); not alerted`);
  else problem(`Claude API: HTTP ${res.status}`, res.body);
}

/* ------------------------------------------------------- Worker, site, DNS -- */

async function checkWorker() {
  try {
    const r = await fetch(`${WORKER_URL}/`);
    const text = await r.text();
    if (!r.ok || !text.includes('Lenches approvals')) problem('Approvals Worker: not responding correctly', `HTTP ${r.status}`);
  } catch (e) {
    problem('Approvals Worker: unreachable', errText(e));
  }
}

function certExpiry(host) {
  return new Promise((resolve, reject) => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 15000 }, () => {
      const cert = s.getPeerCertificate();
      s.end();
      resolve(Date.parse(cert.valid_to));
    });
    s.on('error', reject);
    s.on('timeout', () => s.destroy(new Error('TLS timeout')));
  });
}

async function checkHttps() {
  for (const host of [SITE_HOST, `www.${SITE_HOST}`]) {
    try {
      const days = Math.floor((await certExpiry(host) - Date.now()) / DAY);
      if (host === SITE_HOST) stats.cert = `cert ${days}d`;
      if (days < CERT_WARN_DAYS) problem(`TLS: certificate for ${host} expires within ${CERT_WARN_DAYS} days`, `${days} days left`);
    } catch (e) {
      problem(`TLS: certificate for ${host} invalid or unreachable`, errText(e));
    }
  }
  try {
    const r = await fetch(`http://${SITE_HOST}/`, { redirect: 'manual' });
    const loc = r.headers.get('location') || '';
    if (![301, 308].includes(r.status) || !loc.startsWith('https://')) {
      problem('HTTPS: http:// does not redirect to https://', `HTTP ${r.status} ${loc}`);
    }
  } catch (e) {
    problem('HTTPS: http:// check failed', errText(e));
  }
}

async function txt(name) {
  try {
    return (await dns.resolveTxt(name)).map((chunks) => chunks.join(''));
  } catch {
    return [];
  }
}

async function checkDns() {
  const [root, dmarc, dkim] = await Promise.all([
    txt(SITE_HOST), txt(`_dmarc.${SITE_HOST}`), txt(`${DKIM_SELECTOR}._domainkey.${SITE_HOST}`),
  ]);
  if (!root.some((t) => /^v=spf1\b/i.test(t))) problem('DNS: SPF record missing');
  if (!dmarc.some((t) => /^v=DMARC1\b/i.test(t))) problem('DNS: DMARC record missing');
  if (!dkim.some((t) => /v=DKIM1|k=rsa|p=/i.test(t))) problem(`DNS: DKIM record (${DKIM_SELECTOR}) missing`);
}

/* ------------------------------------------------ DISPATCH_TOKEN, keep-alive -- */

async function checkDispatchAndKeepAlive() {
  const token = process.env.DISPATCH_TOKEN;
  const r = await gh(`/repos/${REPO}`, { token });
  if (!r.ok) {
    problem('DISPATCH_TOKEN: rejected by GitHub (approvals and watchdog will fail)', `HTTP ${r.status}`);
    return;
  }
  const repo = await r.json();
  const idle = Math.floor((Date.now() - Date.parse(repo.pushed_at)) / DAY);
  if (idle < KEEPALIVE_DAYS) return;

  try {
    const branch = repo.default_branch || 'main';
    const ref = await ghJson(`/repos/${REPO}/git/ref/heads/${branch}`, { token });
    const head = await ghJson(`/repos/${REPO}/git/commits/${ref.object.sha}`, { token });
    const commit = await ghJson(`/repos/${REPO}/git/commits`, {
      token, method: 'POST',
      body: { message: 'Keep-alive (daily diagnostic)', tree: head.tree.sha, parents: [head.sha] },
    });
    await ghJson(`/repos/${REPO}/git/refs/heads/${branch}`, { token, method: 'PATCH', body: { sha: commit.sha } });
    fixes.push(`keep-alive commit (${idle} days since last push)`);
  } catch (e) {
    problem('Keep-alive commit failed', errText(e));
  }
}

/* -------------------------------------------------------- Sheet-based -- */

async function checkLog(pastFixes) {
  const rows = await g.readTable('Log');
  for (const r of rows) {
    if (r.status !== 'error' || (Number(r.retries) || 0) < LOG_MAX_RETRIES) continue;
    const key = `requeued ${r.message_id}`;
    if (pastFixes.includes(key)) {
      problem(`Log: message ${r.message_id} still failing after requeue`, r.error);
      continue;
    }
    await g.updateRow('Log', r._row, {
      retries: LOG_MAX_RETRIES - 1,
      error: clip(`${r.error} [requeued by diagnostic ${today}]`, 500),
    });
    fixes.push(key);
  }
}

async function checkReplies() {
  const rows = await g.readTable('Replies');
  const failed = rows.filter((r) => r.status === 'failed').map((r) => r.reply_id).sort();
  if (failed.length) problem(`Replies failed (not resent): ${failed.join(', ')}`);
}

async function countStalePending() {
  const rows = await g.readTable('Pending');
  const cutoff = Date.now() - PENDING_STALE_DAYS * DAY;
  const n = rows.filter((r) => {
    if (r.status !== 'pending') return false;
    const t = Date.parse(`${String(r.received).trim().replace(' ', 'T')}:00Z`);
    return Number.isFinite(t) && t < cutoff;
  }).length;
  stats.pending = `${n} pending >${PENDING_STALE_DAYS}d`;
}

// Dormant until step 5b: only acts on addresses in the Subscribers tab.
async function checkBounces() {
  const list = await gmail().users.messages.list({
    userId: 'me', q: 'from:mailer-daemon newer_than:2d', maxResults: 50,
  });
  const msgs = list.data.messages || [];
  if (!msgs.length) return;

  const subs = await g.readTable('Subscribers');
  const dns_ = await g.readTable('Do Not Send');
  const emailKey = (rows) => Object.keys(rows[0] || {}).find((k) => /e-?mail/i.test(k));
  const subKey = emailKey(subs);
  const dnsHeaders = Object.keys(dns_[0] || {});
  const dnsKey = emailKey(dns_);
  if (!subKey) return;
  const subscribed = new Set(subs.map((r) => String(r[subKey]).trim().toLowerCase()).filter(Boolean));
  const blocked = new Set(dnsKey ? dns_.map((r) => String(r[dnsKey]).trim().toLowerCase()) : []);

  let bounces = 0;
  for (const m of msgs) {
    const res = await gmail().users.messages.get({
      userId: 'me', id: m.id, format: 'metadata', metadataHeaders: ['X-Failed-Recipients'],
    });
    const hdr = ((res.data.payload && res.data.payload.headers) || [])
      .find((h) => h.name.toLowerCase() === 'x-failed-recipients');
    if (!hdr) continue;
    const snippet = res.data.snippet || '';
    const hard = /\b5\.\d\.\d+\b|address not found|does not exist|user unknown|no such user/i.test(snippet)
      && !/temporar|delay|will retry|4\.\d\.\d+/i.test(snippet);
    for (const addr of hdr.value.split(',').map((a) => g.addressOf(a)).filter(Boolean)) {
      if (!subscribed.has(addr)) continue;
      bounces += 1;
      if (!hard || blocked.has(addr)) continue;
      if (!dnsKey) {
        problem('Do Not Send tab: no email column found; hard bounce not recorded');
        continue;
      }
      const row = { [dnsKey]: addr };
      dnsHeaders.forEach((h) => {
        if (/reason/i.test(h)) row[h] = 'Hard bounce (daily diagnostic)';
        else if (/date|added/i.test(h)) row[h] = today;
        else if (/source/i.test(h)) row[h] = 'diagnostic';
      });
      await g.appendRows('Do Not Send', [row]);
      blocked.add(addr);
      fixes.push(`Do Not Send: added a hard-bounced subscriber`);
    }
  }
  if (bounces) stats.bounces = `${bounces} subscriber bounce(s)/2d`;
}

/* ------------------------------------------------------------ RSS feeds -- */

const RSS_DEFAULT_SILENT_DAYS = 14;   // Settings column D "silent_days" overrides per feed;
// "never" (or "off") = never report the feed as quiet (Jon, 16 Dec 2026: South Lenches PC rarely posts).
const silentDaysFor = (v) => {
  if (/^\s*(never|off)\s*$/i.test(String(v ?? ''))) return Infinity;
  return Number(v) > 0 ? Number(v) : RSS_DEFAULT_SILENT_DAYS;
};
// Ingestion reads feeds 3x daily (06:00, 14:00, 20:00 UK), max 10 items per run. Some feeds
// (Worcestershire County Council) date items at midnight, so one posted after the 20:00 run
// is first read at 06:00 next day and already looks ~29h old at the 05:17 diagnostic
// (18 Dec 2026 false alarm). 36h keeps that quiet; a real break still shows a day later.
const RSS_INGEST_GRACE_MS = 36 * 60 * 60 * 1000;
const RSS_FETCH_TIMEOUT_MS = 20000;
const rssMarkers = [];                // "RSS fetch failed: <source>", kept at the front of Health notes

// Same key formula as scripts/ingest/rss.js logKey.
const rssKey = (guid) => `rss:${crypto.createHash('sha1').update(guid).digest('hex').slice(0, 16)}`;
const sheetMs = (s) => Date.parse(`${String(s || '').trim().replace(' ', 'T')}:00Z`);

// Per enabled feed: fetch failing two days running; items older than 24h with no Log row
// (ingestion broken); no new items for silent_days (source gone quiet).
// Before the start date everything goes to notes only, never problems.
async function checkRss(ctx, prevNotes) {
  const feeds = (ctx.sources || []).filter((s) => /^https?:\/\//i.test(s.match) && s.mode !== 'ignore');
  if (!feeds.length) return;
  const ymd = String((ctx.settings && ctx.settings.start_date) || '').trim();
  const startMs = /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? Date.parse(`${ymd}T00:00:00Z`) : NaN;
  const live = Number.isFinite(startMs) && Date.now() >= startMs;
  const report = live ? problem : (text, detail) => notes.push(`(before start) ${text}${detail ? `: ${detail}` : ''}`);
  const { parseFeed, fetchFeed } = require('../ingest/rss'); // same request as ingestion
  const { quietDays } = require('../../lib/freshness');

  const [settingsRows, logRows] = await Promise.all([g.readTable('Settings'), g.readTable('Log')]);
  const logged = new Set();
  const newestLog = {};
  for (const r of logRows) {
    if (!String(r.message_id).startsWith('rss:')) continue;
    logged.add(r.message_id);
    const t = sheetMs(r.received);
    if (Number.isFinite(t) && !(newestLog[r.source] >= t)) newestLog[r.source] = t;
  }

  let fetched = 0;
  for (const feed of feeds) {
    const row = settingsRows.find((r) => Object.values(r).some((v) => String(v).trim().toLowerCase() === feed.match));
    const silentDays = silentDaysFor(row && row.silent_days);

    let items = null;
    try {
      items = parseFeed(await fetchFeed(feed.match, { timeoutMs: RSS_FETCH_TIMEOUT_MS }));
      fetched += 1;
    } catch (e) {
      const marker = `RSS fetch failed: ${feed.source}`;
      rssMarkers.push(marker);
      notes.push(`${marker} (${errText(e)})`);
      if (String(prevNotes || '').includes(marker)) report(`RSS ${feed.source}: feed fetch failing 2+ days`, errText(e));
    }

    let newestFeed = -Infinity;
    if (items) {
      const cutoff = Date.now() - RSS_INGEST_GRACE_MS;
      const missing = [];
      for (const it of items) {
        if (!Number.isFinite(it.publishedMs)) continue;
        newestFeed = Math.max(newestFeed, it.publishedMs);
        if (it.publishedMs >= startMs && it.publishedMs < cutoff && !logged.has(rssKey(it.guid))) missing.push(it);
      }
      if (missing.length) {
        report(`RSS ${feed.source}: feed items not being ingested`,
          `${missing.length} item(s) older than 24h with no Log row, e.g. "${clip(missing[0].title, 80)}"`);
      }
    }

    if (live && Number.isFinite(silentDays)) {
      const lastSeen = Math.max(startMs, newestFeed, newestLog[feed.source] ?? -Infinity);
      const quiet = quietDays(lastSeen, Date.now()); // Christmas closure left out
      if (quiet >= silentDays) problem(`RSS ${feed.source}: no new items for ${silentDays}+ days`, `quiet for ${quiet} days, not counting 24 Dec to 1 Jan`);
    }
  }
  stats.rss = `RSS ${fetched}/${feeds.length} fetched`;
}

/* --------------------------------------------------------------- issues -- */

async function openIssues(newProblems) {
  const token = process.env.DISPATCH_TOKEN;
  const cands = issueCandidates.filter((c) => newProblems.includes(c.text));
  if (!cands.length) return;
  const open = await ghJson(`/repos/${REPO}/issues?state=open&per_page=100`, { token });
  for (const c of cands) {
    const title = `Diagnostic: ${c.file} failing`;
    if ((open || []).some((i) => i.title === title && !i.pull_request)) continue;
    const excerpt = await logExcerpt(c.run);
    const body = [
      `The daily diagnostic found **${c.file}: ${c.reason}** (${today}).`,
      '',
      `Run: ${c.run.html_url}`,
      '',
      'Log excerpt (last 40 lines of the failed job, email addresses redacted):',
      '```text',
      excerpt,
      '```',
      '',
      'Starter prompt for a new chat:',
      '```text',
      `Lenches pipeline: ${c.file} is failing (${c.reason}). Read Project_Plan (HOW I WORK), then the GitHub issue "${title}" in JonF61/thelenches-site for the run link and log excerpt. Read the failing script, diagnose, and show me the proposed fix before committing.`,
      '```',
      '',
      'The diagnostic never changes code. Close this issue once fixed.',
    ].join('\n');
    const r = await gh(`/repos/${REPO}/issues`, { token, method: 'POST', body: { title, body } });
    if (r.ok) notes.push(`opened issue "${title}"`);
    else notes.push(`opening issue "${title}" failed: HTTP ${r.status}`);
  }
}

/* ----------------------------------------------------------------- main -- */

function writeSummary(row, newProblems) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  const list = (xs) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- none');
  const md = [
    `## Daily diagnostic ${row.date}: ${row.status}`,
    '',
    row.summary,
    '',
    '### Problems',
    list(problems.map((p) => (newProblems.includes(p) ? `**NEW** ${p}` : p))),
    '',
    '### Fixes applied',
    list(fixes),
    '',
    '### Notes',
    list(notes),
    '',
  ].join('\n');
  console.log(md);
  if (file) fs.appendFileSync(file, md);
}

// The two websites in step (18 Nov 2026, Jon): bins, school terms, cartoons, data files, pages and
// shared pages' wording (lib/parity.js; offline, from the repo). Each difference is one problem.
async function checkParity() {
  const { parityProblems } = require('../../lib/parity');
  for (const p of parityProblems()) problem(`Sites not in step: ${clip(p, 160)}`);
}

// Planning feed (25 Nov 2026, Jon; scripts/planning, planning.yml): each site's planning.json
// "check" problems (a non-empty PDF with no entries parsed, a missing link or week heading) and a
// feed gone quiet (newest list week ended over 16 days ago). Offline, from the repo.
async function checkPlanning() {
  const { SITES, siteConfigFor } = require('../../lib/site');
  const { addDays } = require('../../lib/planning');
  const today = new Date().toISOString().slice(0, 10);
  for (const site of SITES) {
    if (!(siteConfigFor(site).planningParishes || []).length) continue;
    let data = null;
    try { data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'sites', site, '_data', 'planning.json'), 'utf8')); } catch { /* none yet */ }
    if (!data) { problem(`Planning feed (${site}): no planning.json yet (run planning.yml)`); continue; }
    for (const p of (data.check && data.check.problems) || []) problem(`Planning feed (${site}): ${clip(p, 160)}`);
  }
  void addDays; void today; // a quiet feed is judged by checkFreshness (12 days, 3 Dec 2026)
}

// Out of date (3 Dec 2026, Jon: check the result, not the run; lib/freshness.js): planning list,
// next issue's cartoon, church rota, bin dates, for every site. Offline, from the repo.
async function checkFreshness() {
  const { SITES } = require('../../lib/site');
  const { freshnessProblems } = require('../../lib/freshness');
  const now = new Date();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(now);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
  for (const site of SITES) {
    const readJson = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'sites', site, '_data', `${name}.json`), 'utf8'));
    for (const p of freshnessProblems({ today, hour, site, readJson })) problem(clip(p, 200));
  }
}

// Scheduled Claude sessions (3 Dec 2026, Jon): each writes a row to the Routine runs tab when it
// finishes (routine, at, outcome done/action/failed, note); a late or failed one is a problem.
// Lenches Sheet only (the routines serve both sites); the tab is made here if missing.
async function checkRoutines() {
  if ((process.env.SITE || 'lenches') !== 'lenches') return;
  const { routineProblems, ROUTINE_HEADERS } = require('../../lib/freshness');
  if (await g.ensureTab('Routine runs', ROUTINE_HEADERS)) notes.push('Routine runs tab made');
  const rows = await g.readTable('Routine runs');
  for (const p of routineProblems({ now: Date.now(), rows })) problem(clip(p, 200));
  stats.routines = `${rows.length} routine rows`;
}

// Today's copy of this site's Sheet (scripts/backup, the step before this one).
async function checkBackup() {
  const p = await require('../backup').backupProblem();
  if (p) problem(p);
}

// Each other site's row from this morning's run of its own checks: its problems become this
// row's, named, and its fixes notes. No row in the last few hours is itself a problem.
const OTHER_ROW_MAX_MS = 3 * 60 * 60 * 1000;
async function checkOtherSites() {
  for (const site of otherSites()) {
    if (!String(siteConfigFor(site).sheetId || '').trim()) continue;
    const name = shortName(site);
    let row;
    try {
      row = (await g.readOtherTable(site, 'Health')).pop();
    } catch (e) {
      problem(`${name}: Google Sheet unreadable`, errText(e));
      continue;
    }
    // Both stamps are UK wall-clock times, so they compare directly.
    const age = sheetMs(londonStamp(Date.now())) - sheetMs(row && row.date);
    if (!(age <= OTHER_ROW_MAX_MS)) {
      problem(`${name}: its daily checks did not finish`, `last row ${(row && row.date) || 'never'}`);
      continue;
    }
    for (const p of String(row.problems || '').split(' | ').filter(Boolean)) problem(`${name}: ${p}`);
    if (row.fixes) notes.push(`${name} fixes: ${row.fixes}`);
    if (row.problems && row.notes) notes.push(`${name} notes: ${clip(row.notes, 400)}`);
  }
}

async function main() {
  const ctx = {};
  await checkSheets(ctx);

  let health = [];
  if (ctx.sheetsOk) {
    try {
      health = await g.readTable('Health');
    } catch (e) {
      problem('Health tab: unreadable', errText(e));
    }
  }
  const pastFixes = health.map((r) => r.fixes || '').join(' | ');
  const prev = health[health.length - 1];
  const prevProblems = new Set(String((prev && prev.problems) || '').split(' | ').filter(Boolean));

  await Promise.all([safe('HTTPS', checkHttps), safe('DNS', checkDns)]);
  if (MAIN) await Promise.all([
    safe('Workflows', checkWorkflows),
    safe('Gmail', checkGmail),
    safe('Claude API', checkClaude),
    safe('Approvals Worker', checkWorker),
    safe('Other sites', checkOtherSites),
    safe('DISPATCH_TOKEN', checkDispatchAndKeepAlive),
    safe('Sites in step', checkParity),
    safe('Planning feed', checkPlanning),
    safe('Out of date', checkFreshness),
  ]);
  if (ctx.sheetsOk) {
    await safe('Log requeue', () => checkLog(pastFixes));
    await safe('Replies', checkReplies);
    await safe('Backup', checkBackup);
    await safe('Pending', countStalePending);
    await safe('Bounces', checkBounces);
    await safe('Routine runs', checkRoutines);
    await safe('RSS', () => checkRss(ctx, prev && prev.notes));
  }

  const newProblems = problems.filter((p) => !prevProblems.has(p));
  await safe('Issues', () => openIssues(newProblems));

  const status = problems.length ? 'PROBLEMS' : (fixes.length ? 'FIXED' : 'OK');
  const summary = [
    status,
    problems.length ? `${problems.length} problem(s)` : '',
    fixes.length ? `${fixes.length} fix(es)` : '',
    stats.runs, stats.pending, stats.cert, stats.rss, stats.bounces,
  ].filter(Boolean).join(' · ');

  const row = {
    date: londonStamp(Date.now()),
    status,
    summary,
    problems: problems.join(' | '),
    fixes: fixes.join(' | '),
    // RSS fetch-failure markers first, so clipping can't drop them (tomorrow compares them).
    notes: clip([...rssMarkers, ...notes].join(' | '), 1500),
  };

  let recorded = false;
  if (ctx.sheetsOk) {
    try {
      await g.appendRows('Health', [row]);
      recorded = true;
    } catch (e) {
      console.error(`Writing Health row failed: ${errText(e)}`);
    }
  }
  writeSummary(row, newProblems);

  // Fail (GitHub emails) only for new problems, or when the row couldn't be recorded
  // (without it, tomorrow can't tell new from old). Another site's run only records: the
  // Lenches run raises its problems.
  if (!MAIN) return;
  if (newProblems.length || !recorded) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { checkOtherSites, problems, notes };
