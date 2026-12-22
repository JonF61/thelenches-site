// scripts/ingest/google.js
// Google access for the pipeline (ingestion, approvals, digest, replies).
// Gmail read: gmail.readonly, domain-wide delegation impersonating GMAIL_USER.
// Gmail send: gmail.send, separate client with only that scope.
// Sheets: service account shared directly on the Sheet (no delegation).
'use strict';

const { google } = require('googleapis');

const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

// Display name on all system email unless a caller passes another (Settings key from_name).
const DEFAULT_FROM_NAME = 'Website and Newsletter Team';

// Retry reads and idempotent writes on rate limits / server errors.
// POST (append, send) is deliberately excluded so a retry can't duplicate rows or emails.
// Sheets' quota is per minute (27 Nov: a burst of link-request drafts hit "Read requests
// per minute per user" and four runs failed within 2 seconds), so back off for about a
// minute in all: waits of 1, 1, 4, 13, 30 and 30 seconds (gaxios: retryDelay, then
// (multiplier^n - 1) / 2 seconds, capped at maxRetryDelay).
const RETRY_CONFIG = {
  retry: 6,
  retryDelay: 1000,
  retryDelayMultiplier: 3,
  maxRetryDelay: 30000,
  httpMethodsToRetry: ['GET', 'PUT'],
  statusCodesToRetry: [[429, 429], [500, 599]],
};
google.options({ retry: true, retryConfig: RETRY_CONFIG });

let gmailClient;
let gmailSendClient;
let sheetsClient;
const headerCache = {};

function saKey() {
  const raw = process.env.GOOGLE_SA_KEY;
  if (!raw) throw new Error('GOOGLE_SA_KEY is not set');
  return JSON.parse(raw);
}

function spreadsheetId() {
  return require('../../lib/site').sheetId();
}

function gmail() {
  if (!gmailClient) {
    const key = saKey();
    const auth = new google.auth.JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: [GMAIL_SCOPE],
      subject: process.env.GMAIL_USER,
    });
    gmailClient = google.gmail({ version: 'v1', auth });
  }
  return gmailClient;
}

function gmailSender() {
  if (!gmailSendClient) {
    const key = saKey();
    const auth = new google.auth.JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: [GMAIL_SEND_SCOPE],
      subject: process.env.GMAIL_USER,
    });
    gmailSendClient = google.gmail({ version: 'v1', auth });
  }
  return gmailSendClient;
}

function sheets() {
  if (!sheetsClient) {
    const key = saKey();
    const auth = new google.auth.JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: [SHEETS_SCOPE],
    });
    sheetsClient = google.sheets({ version: 'v4', auth });
  }
  return sheetsClient;
}

/* ---------------------------------------------------------------- Gmail -- */

async function getLabelId(name) {
  const res = await gmail().users.labels.list({ userId: 'me' });
  const label = (res.data.labels || []).find(
    (l) => l.name.toLowerCase() === name.toLowerCase()
  );
  if (!label) throw new Error(`Gmail label "${name}" not found`);
  return label.id;
}

// All message IDs carrying the label, received after the given epoch second.
async function listMessageIds(labelName, afterEpochSeconds) {
  const labelId = await getLabelId(labelName);
  const ids = [];
  let pageToken;
  do {
    const res = await gmail().users.messages.list({
      userId: 'me',
      labelIds: [labelId],
      q: `after:${afterEpochSeconds}`,
      maxResults: 100,
      pageToken,
    });
    for (const m of res.data.messages || []) ids.push(m.id);
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return ids;
}

// Message IDs matching a Gmail search (e.g. edits.js: 'in:sent subject:"[Edit reply"').
async function searchMessageIds(q, max = 50) {
  const res = await gmail().users.messages.list({ userId: 'me', q, maxResults: max });
  return (res.data.messages || []).map((m) => m.id);
}

// All message IDs matching a Gmail search, every page (contacts backfill).
async function searchAllMessageIds(q) {
  const ids = [];
  let pageToken;
  do {
    const res = await gmail().users.messages.list({ userId: 'me', q, maxResults: 500, pageToken });
    for (const m of res.data.messages || []) ids.push(m.id);
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return ids;
}

// "Send mail as" addresses GMAIL_USER may use (lower case): the primary address plus
// aliases that are verified or need no verification (same-domain aliases).
async function sendAsAddresses() {
  const res = await gmail().users.settings.sendAs.list({ userId: 'me' });
  return (res.data.sendAs || [])
    .filter((s) => s.isPrimary || !s.verificationStatus || s.verificationStatus === 'accepted')
    .map((s) => String(s.sendAsEmail || '').toLowerCase())
    .filter(Boolean);
}

function decode(data) {
  return Buffer.from(data, 'base64url');
}

function headerValues(headers, name) {
  return headers
    .filter((h) => h.name.toLowerCase() === name.toLowerCase())
    .map((h) => h.value);
}

function header(headers, name) {
  return headerValues(headers, name)[0] || '';
}

// Bare lower-case address from "Name <a@b.c>" or "a@b.c"; '' if none.
function addressOf(value) {
  const v = String(value || '');
  const angle = v.match(/<([^<>\s]+@[^<>\s]+)>/);
  const bare = angle ? angle[1] : (v.match(/[^\s<>,;"']+@[^\s<>,;"']+/) || [''])[0];
  return bare.trim().toLowerCase();
}

function htmlToText(html) {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
      const text = inner.replace(/<[^>]+>/g, '').trim();
      const target = href.replace(/^mailto:/i, '');
      if (!text) return target;
      return text.includes(target) ? text : `${text} (${target})`;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&pound;/gi, '£')
    .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function walkParts(part, out) {
  if (!part) return;
  const mime = (part.mimeType || '').toLowerCase();
  const body = part.body || {};
  if (part.filename || body.attachmentId) {
    out.attachments.push({
      partId: part.partId || '',
      filename: part.filename || '',
      mimeType: mime,
      size: body.size || 0,
      // attachmentId is NOT stable between API calls: use it only within this
      // run. Store partId + message ID in the Sheet instead.
      attachmentId: body.attachmentId || null,
      inlineData: body.data || null,
    });
  } else if (mime === 'text/plain' && body.data) {
    out.text.push(decode(body.data).toString('utf8'));
  } else if (mime === 'text/html' && body.data) {
    out.html.push(decode(body.data).toString('utf8'));
  }
  for (const p of part.parts || []) walkParts(p, out);
}

async function getMessage(id) {
  const res = await gmail().users.messages.get({ userId: 'me', id, format: 'full' });
  const msg = res.data;
  const headers = (msg.payload && msg.payload.headers) || [];
  const out = { text: [], html: [], attachments: [] };
  walkParts(msg.payload, out);

  const plain = out.text.join('\n').trim();
  const text = plain || htmlToText(out.html.join('\n'));
  const recipients = ['To', 'Cc', 'Delivered-To', 'X-Original-To', 'X-Forwarded-To']
    .flatMap((h) => headerValues(headers, h))
    .join(', ');

  // Return-Path: null if the header is absent, '' if empty ("<>", i.e. a bounce).
  const rp = headerValues(headers, 'Return-Path');
  const returnPath = rp.length ? rp[rp.length - 1].replace(/[<>\s]/g, '') : null;

  return {
    id: msg.id,
    threadId: msg.threadId,
    labelIds: msg.labelIds || [],
    internalDate: Number(msg.internalDate),
    from: header(headers, 'From'),
    fromAddress: addressOf(header(headers, 'From')),
    replyTo: header(headers, 'Reply-To'),
    recipients,
    subject: header(headers, 'Subject'),
    rfcMessageId: header(headers, 'Message-ID'),
    inReplyTo: header(headers, 'In-Reply-To'),
    references: header(headers, 'References'),
    // Used by replies.js to never auto-reply to automated mail.
    auto: {
      autoSubmitted: header(headers, 'Auto-Submitted'),
      precedence: header(headers, 'Precedence'),
      listId: header(headers, 'List-Id'),
      listUnsubscribe: header(headers, 'List-Unsubscribe'),
      returnPath,
      // Present at all (any value) marks an auto-reply.
      xAutoreply: headerValues(headers, 'X-Autoreply').length > 0,
      xAutorespond: headerValues(headers, 'X-Autorespond').length > 0,
      xAutoResponseSuppress: headerValues(headers, 'X-Auto-Response-Suppress').length > 0,
    },
    text,
    attachments: out.attachments,
  };
}

async function getAttachmentData(messageId, att) {
  if (att.inlineData) return decode(att.inlineData);
  const res = await gmail().users.messages.attachments.get({
    userId: 'me',
    messageId,
    id: att.attachmentId,
  });
  return decode(res.data.data);
}

function gmailLink(msg) {
  return msg.rfcMessageId
    ? `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(msg.rfcMessageId)}`
    : `https://mail.google.com/mail/u/0/#all/${msg.id}`;
}

// Strip CR/LF so nothing taken from an inbound email can inject extra headers.
function oneLine(s) {
  return String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
}

// Header value, RFC 2047-encoded if it contains anything beyond plain ASCII.
function encodeHeader(s) {
  const v = oneLine(s);
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`;
}

function base64Lines(s) {
  return Buffer.from(String(s || ''), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
}

const ADDRESS_RE = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/;
// Headers a caller may not set through `headers` (built here, or never wanted).
const RESERVED = ['from', 'to', 'cc', 'bcc', 'subject', 'mime-version', 'content-type',
  'content-transfer-encoding', 'reply-to', 'sender'];

// Send one email (plain text + HTML) as GMAIL_USER, to exactly one recipient.
// Options:
//   from      sending address (a "Send mail as" alias); default GMAIL_USER.
//             Gmail silently rewrites an unauthorised From to GMAIL_USER.
//   fromName  display name; default DEFAULT_FROM_NAME.
//   threadId  Gmail thread to file the sent message in (replies).
//   headers   extra headers, e.g. { 'In-Reply-To': ..., 'Auto-Submitted': 'auto-replied' }.
//   withThread  return { id, threadId } instead of the id alone (reader feedback replies).
// Returns the Gmail message ID. Not retried automatically, so a blip can never send twice.
async function sendMail({ to, subject, text, html, fromName, from, threadId, headers, withThread = false }) {
  const user = process.env.GMAIL_USER;
  if (!user) throw new Error('GMAIL_USER is not set');
  const sender = oneLine(from || user).toLowerCase();
  if (!ADDRESS_RE.test(sender)) throw new Error(`Bad from address "${sender}"`);
  const rcpt = addressOf(to);
  if (!rcpt || !ADDRESS_RE.test(rcpt) || /[,;]/.test(String(to))) {
    throw new Error(`sendMail needs exactly one valid recipient, got "${oneLine(to)}"`);
  }

  const name = fromName === undefined ? DEFAULT_FROM_NAME : fromName;
  const fromHeader = name ? `${encodeHeader(name)} <${sender}>` : sender;
  const extra = Object.entries(headers || {})
    .map(([k, v]) => [oneLine(k), oneLine(v)])
    .filter(([k, v]) => /^[A-Za-z0-9-]+$/.test(k) && v && !RESERVED.includes(k.toLowerCase()))
    .map(([k, v]) => `${k}: ${v}`);

  const boundary = `lenches_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  const lines = [
    `From: ${fromHeader}`,
    `To: ${rcpt}`,
    `Subject: ${encodeHeader(subject)}`,
    ...extra,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(html),
    `--${boundary}--`,
    '',
  ];
  const raw = Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
  const requestBody = threadId ? { raw, threadId: oneLine(threadId) } : { raw };
  const res = await gmailSender().users.messages.send({ userId: 'me', requestBody });
  return withThread ? { id: res.data.id, threadId: res.data.threadId } : res.data.id;
}

// Message IDs in a Gmail thread, oldest first ([] if it has gone).
async function threadMessageIds(threadId) {
  try {
    const res = await gmail().users.threads.get({ userId: 'me', id: threadId, format: 'minimal' });
    return (res.data.messages || []).map((m) => m.id);
  } catch (err) {
    if (err && (err.code === 404 || err.status === 404)) return [];
    throw err;
  }
}

/* --------------------------------------------------------------- Sheets -- */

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

async function getValues(range) {
  const res = await sheets().spreadsheets.values.get({
    spreadsheetId: spreadsheetId(),
    range,
  });
  return res.data.values || [];
}

async function readHeaders(tab) {
  if (!headerCache[tab]) {
    const rows = await getValues(`'${tab}'!1:1`);
    headerCache[tab] = (rows[0] || []).map((h) => String(h).trim());
  }
  return headerCache[tab];
}

// Adds one header at column index (0-based) of row 1: only at the end of the headers (new
// columns go at the END only).
async function setHeader(tab, index, name) {
  const headers = await readHeaders(tab);
  if (index !== headers.length) throw new Error(`New header ${name} must go at the end of ${tab}`);
  await sheets().spreadsheets.values.update({
    spreadsheetId: spreadsheetId(),
    range: `'${tab}'!${colLetter(index)}1`,
    valueInputOption: 'RAW',
    requestBody: { values: [[name]] },
  });
  headerCache[tab] = [...headers, name];
}

// Makes sure `tab` has a column headed `name`, adding it at the END if not (the grid ends at
// the last column, so one column is added to the sheet first when the header would fall
// outside it). Returns true if it was added.
async function ensureColumn(tab, name) {
  delete headerCache[tab];
  const headers = await readHeaders(tab);
  if (headers.includes(name)) return false;
  const gid = await getSheetGid(tab);
  if (gid === null) throw new Error(`No "${tab}" tab`);
  const res = await sheets().spreadsheets.get({ spreadsheetId: spreadsheetId(), fields: 'sheets.properties(sheetId,gridProperties.columnCount)' });
  const sheet = (res.data.sheets || []).find((x) => x.properties.sheetId === gid);
  const width = sheet && sheet.properties.gridProperties ? Number(sheet.properties.gridProperties.columnCount) : 0;
  if (width && width <= headers.length) {
    await sheets().spreadsheets.batchUpdate({
      spreadsheetId: spreadsheetId(),
      requestBody: { requests: [{ appendDimension: { sheetId: gid, dimension: 'COLUMNS', length: 1 } }] },
    });
  }
  await setHeader(tab, headers.length, name);
  return true;
}

// Rows as objects keyed by header, each with _row (1-based Sheet row number).
// The whole width (A:ZZ): until 15 Nov 2026 this stopped at AZ, so Pending's columns from BA on
// (duplicate, live_notified_at) were never read, and never written either, because appendRows
// and updateRow use the headers cached here.
async function readTable(tab) {
  const rows = await getValues(`'${tab}'!A1:ZZ`);
  const headers = (rows[0] || []).map((h) => String(h).trim());
  headerCache[tab] = headers;
  return rows.slice(1).map((r, i) => {
    const obj = { _row: i + 2 };
    headers.forEach((h, c) => { if (h) obj[h] = r[c] ?? ''; });
    return obj;
  });
}

// Another site's tab (Harvington stage 4b), read-only: rows keyed by header, each with _site
// and _row. Never cached as this site's headers, and there is no matching write: cross-site
// reads only ever look (bar updateOtherRow, below, for Rimmer's twin findings). Used by publish (items for both sites) and ingest (repeat check).
async function readOtherTable(site, tab) {
  const { siteConfigFor } = require('../../lib/site');
  const id = String(siteConfigFor(site).sheetId || '').trim();
  if (!id) return [];
  const res = await sheets().spreadsheets.values.get({ spreadsheetId: id, range: `'${tab}'!A1:ZZ` });
  const rows = res.data.values || [];
  const headers = (rows[0] || []).map((h) => String(h).trim());
  return rows.slice(1).map((r, i) => {
    const obj = { _row: i + 2, _site: site };
    headers.forEach((h, c) => { if (h) obj[h] = r[c] ?? ''; });
    return obj;
  });
}

// The one cross-site write (26 Nov 2026, Jon): Rimmer's fix on one site closes the same finding on
// the other site's Rimmer tab. Only the named fields of one row, and only while every `expect`
// field still holds that value (stale check); returns false (nothing written) otherwise.
async function updateOtherRow(site, tab, rowNumber, fields, expect = {}) {
  const { siteConfigFor } = require('../../lib/site');
  const id = String(siteConfigFor(site).sheetId || '').trim();
  if (!id || !Number.isInteger(rowNumber) || rowNumber < 2) return false;
  const res = await sheets().spreadsheets.values.batchGet({ spreadsheetId: id, ranges: [`'${tab}'!A1:ZZ1`, `'${tab}'!A${rowNumber}:ZZ${rowNumber}`] });
  const [head, cur] = (res.data.valueRanges || []).map((v) => (v.values || [])[0] || []);
  const headers = (head || []).map((h) => String(h).trim());
  for (const [k, v] of Object.entries(expect)) {
    const c = headers.indexOf(k);
    if (c < 0 || String((cur || [])[c] ?? '') !== String(v ?? '')) return false;
  }
  const data = Object.entries(fields).filter(([k]) => headers.includes(k)).map(([k, v]) => ({
    range: `'${tab}'!${colLetter(headers.indexOf(k))}${rowNumber}`,
    values: [[v === undefined || v === null ? '' : v]],
  }));
  if (!data.length) return false;
  await sheets().spreadsheets.values.batchUpdate({ spreadsheetId: id, requestBody: { valueInputOption: 'RAW', data } });
  return true;
}

// Settings tab: sources in A:C, key/value settings in E:F.
async function readSettings() {
  const rows = await getValues(`'Settings'!A1:F100`);
  const sources = [];
  const settings = {};
  rows.slice(1).forEach((r) => {
    const [source, match, mode, , key, value] = r.map((v) => String(v ?? '').trim());
    if (source && match) sources.push({ source, match: match.toLowerCase(), mode: (mode || 'approve').toLowerCase() });
    if (key) settings[key] = value;
  });
  return { sources, settings };
}

// Display name for system email: Settings from_name, else the default.
function fromNameFor(settings) {
  return String((settings && settings.from_name) || '').trim() || DEFAULT_FROM_NAME;
}

// Numeric tab ID (the #gid= part of a Sheet URL), for links straight to a row.
async function getSheetGid(tab) {
  const res = await sheets().spreadsheets.get({
    spreadsheetId: spreadsheetId(),
    fields: 'sheets.properties(sheetId,title)',
  });
  const s = (res.data.sheets || []).find((x) => x.properties.title === tab);
  return s ? s.properties.sheetId : null;
}

// Creates a tab with the given header row if it doesn't exist yet (a tab that exists
// is never touched). New tabs go at the end, so no existing tab moves.
async function ensureTab(tab, headers) {
  const res = await sheets().spreadsheets.get({
    spreadsheetId: spreadsheetId(),
    fields: 'sheets.properties(title)',
  });
  if ((res.data.sheets || []).some((x) => x.properties.title === tab)) return false;
  await sheets().spreadsheets.batchUpdate({
    spreadsheetId: spreadsheetId(),
    requestBody: { requests: [{ addSheet: { properties: { title: tab } } }] },
  });
  await sheets().spreadsheets.values.update({
    spreadsheetId: spreadsheetId(),
    range: `'${tab}'!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: [headers] },
  });
  headerCache[tab] = headers.slice();
  return true;
}

// RAW input: nothing from an email can ever be evaluated as a formula.
async function appendRows(tab, objects) {
  if (!objects.length) return;
  const headers = await readHeaders(tab);
  const values = objects.map((o) => headers.map((h) => (o[h] === undefined || o[h] === null ? '' : o[h])));
  await sheets().spreadsheets.values.append({
    spreadsheetId: spreadsheetId(),
    range: `'${tab}'!A1`,
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values },
  });
}

// Update only the given fields of one row. Fields with no matching header are ignored.
async function updateRow(tab, rowNumber, fields) {
  const headers = await readHeaders(tab);
  const data = Object.entries(fields)
    .filter(([k]) => headers.includes(k))
    .map(([k, v]) => ({
      range: `'${tab}'!${colLetter(headers.indexOf(k))}${rowNumber}`,
      values: [[v === undefined || v === null ? '' : v]],
    }));
  if (!data.length) return;
  await sheets().spreadsheets.values.batchUpdate({
    spreadsheetId: spreadsheetId(),
    requestBody: { valueInputOption: 'RAW', data },
  });
}

// Deletes whole rows (1-based Sheet row numbers; never row 1), bottom first so the
// numbers still point at the right rows. Callers read the tab just before, by email.
async function deleteRows(tab, rowNumbers) {
  const rows = [...new Set(rowNumbers.map(Number))].filter((n) => Number.isInteger(n) && n >= 2).sort((a, b) => b - a);
  if (!rows.length) return 0;
  const gid = await getSheetGid(tab);
  if (gid === null) throw new Error(`No "${tab}" tab`);
  await sheets().spreadsheets.batchUpdate({
    spreadsheetId: spreadsheetId(),
    requestBody: {
      requests: rows.map((n) => ({ deleteDimension: { range: { sheetId: gid, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } })),
    },
  });
  return rows.length;
}

// Replaces a whole tab's values (A:Z) with rows, making the tab if missing. Only for tabs that
// code alone owns and rewrites (Newsletter draft), never for tabs people edit.
async function replaceTab(tab, rows) {
  await ensureTab(tab, rows[0] || []);
  await sheets().spreadsheets.values.clear({ spreadsheetId: spreadsheetId(), range: `'${tab}'!A:Z` });
  await sheets().spreadsheets.values.update({
    spreadsheetId: spreadsheetId(),
    range: `'${tab}'!A1`,
    valueInputOption: 'RAW',
    requestBody: { values: rows },
  });
  delete headerCache[tab];
}

module.exports = {
  RETRY_CONFIG,
  sheetsApi: () => sheets(), // the raw client, for scripts/backup
  setSheetsClient: (c) => { sheetsClient = c; Object.keys(headerCache).forEach((k) => delete headerCache[k]); }, // offline tests
  listMessageIds,
  readOtherTable,
  updateOtherRow,
  searchMessageIds,
  searchAllMessageIds,
  sendAsAddresses,
  getMessage,
  threadMessageIds,
  getAttachmentData,
  gmailLink,
  addressOf,
  sendMail,
  deleteRows,
  ensureColumn,
  readTable,
  readHeaders,
  setHeader,
  readSettings,
  fromNameFor,
  getSheetGid,
  ensureTab,
  replaceTab,
  appendRows,
  updateRow,
  spreadsheetId,
  DEFAULT_FROM_NAME,
};
