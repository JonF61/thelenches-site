// Offline test for classified replies (scripts/ingest/replies.js and friends, 23 Oct).
// Runs every case in scripts/replies/fixtures.json in normal and holiday mode, then the
// send, Approve, Reject (with reason), Edit, sorry-note and Reply feedback paths, and
// renders the action email. Part 2: first-name greetings, automatic subscribe and
// unsubscribe, the Worker edit-form link, and the holiday log / welcome-back digest.
// 23 Oct fixes: Redraft, "Still owed a reply" and Close, subscribe/unsubscribe on an
// answered thread, site facts (meetings, term dates, health, transport), links in
// brackets, and signatures trimmed. No secrets and no network: Google and Claude are mocked.
// Usage: node scripts/test-replies.js [preview-dir]   (writes action-email.html there)
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.ANTHROPIC_API_KEY = 'test';
process.env.RIMMER_REPLIES = 'off'; // Rimmer's reading of drafts has its own test (test-replycheck.js)
process.env.GMAIL_USER = 'owner@thelenches.org.uk';
process.env.WORKER_URL = 'https://worker.example';
process.env.APPROVAL_SIGNING_KEY = 'test-key';

/* ------------------------------------------------------------ Claude mock -- */

let draftFor = null;    // current case's mocked answer draft
let redraftFor = null;  // mocked Redraft answer
let changeFor = null;   // mocked propose_change answer
let extractInput = null; // current extract() tool input
let requests = [];      // { system, input } of each text call to Claude
const sdkPath = require.resolve('@anthropic-ai/sdk');
class FakeAnthropic {
  constructor() {
    this.messages = {
      create: async (req) => {
        const system = Array.isArray(req.system) ? req.system.map((b) => b.text).join('') : String(req.system);
        let text;
        // A change request (changereq.js, 9 Dec): Holly finds no change here unless a case sets one.
        if (req.tools && req.tools[0].name === 'propose_change') {
          return { content: [{ type: 'tool_use', name: 'propose_change', input: changeFor || { cannot: 'Not an entry we can change here.' } }], stop_reason: 'tool_use', usage: {} };
        }
        if (req.tools) {
          return { content: [{ type: 'tool_use', name: 'record_items', input: extractInput }], stop_reason: 'tool_use', usage: {} };
        }
        let input = null;
        try { input = JSON.parse(req.messages[0].content); } catch { /* plain text */ }
        requests.push({ system, input });
        if (system.startsWith('You rewrite a draft')) text = JSON.stringify(redraftFor || { draft: '' });
        else if (system.startsWith('You draft replies')) text = JSON.stringify(draftFor || { draft: '', answered_from_site: false });
        else if (system.includes('asking someone who sent in an item')) text = 'Could you let us know the date and time of the coffee morning?';
        else text = JSON.stringify({ needs_human: true, reason: 'asks a question', draft: 'Thanks for the update, we will look into it.' });
        return { content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: {} };
      },
    };
  }
}
require.cache[sdkPath] = { id: sdkPath, filename: sdkPath, loaded: true, exports: FakeAnthropic };

/* ------------------------------------------------------------ Google mock -- */

const g = require('./ingest/google');
const HEADERS = {
  Replies: ['reply_id', 'message_id', 'thread_id', 'to', 'type', 'status', 'policy_codes', 'subject', 'body',
    'notes', 'created_at', 'sent_at', 'sent_gmail_id', 'decided_at', 'alerted_at', 'class', 'class_confidence', 'hold_reason'],
  Pending: ['id', 'message_id', 'from', 'title', 'event_date', 'status', 'policy_flags', 'missing', 'received', 'urgent',
    'alerted_at', 'gmail_link'],
  Subscribers: ['email', 'status', 'source', 'date', 'notes'],
  'Do Not Send': ['email', 'reason', 'source', 'date', 'added_at', 'notes'],
};
let tables;
let sent;
let jonNotes = [];
const inbox = {}; // message id -> text, for getMessage
let settings;
const reset = () => {
  tables = { Replies: [], Pending: [], Subscribers: [], 'Do Not Send': [{ email: 'blocked@example.com', reason: 'unsubscribe link' }] };
  sent = [];
  jonNotes = [];
};
const headersOf = (tab) => HEADERS[tab] || { 'Reply feedback': require('./ingest/feedback').HEADERS,
  'Holiday log': require('./ingest/welcome').HEADERS }[tab] || [];
const pick = (tab, o) => Object.fromEntries(headersOf(tab).map((h) => [h, o[h] === undefined || o[h] === null ? '' : String(o[h])]));
Object.assign(g, {
  readSettings: async () => ({ sources: [], settings }),
  readTable: async (tab) => {
    if (!tables[tab]) throw new Error(`no tab ${tab}`);
    return tables[tab].map((r, i) => ({ ...r, _row: i + 2 }));
  },
  appendRows: async (tab, objs) => { tables[tab].push(...objs.map((o) => pick(tab, o))); },
  updateRow: async (tab, rowNumber, fields) => {
    const row = tables[tab][rowNumber - 2];
    for (const [k, v] of Object.entries(fields)) if (headersOf(tab).includes(k)) row[k] = String(v ?? '');
  },
  ensureColumn: async (tab, name) => { if (HEADERS[tab].includes(name)) return false; HEADERS[tab].push(name); return true; },
  ensureTab: async (tab) => { if (tables[tab]) return false; tables[tab] = []; return true; },
  sendAsAddresses: async () => ['owner@thelenches.org.uk', 'website@thelenches.org.uk'],
  // Holly's "Unsubscribed: …" notes to Jon (14 Nov) are kept apart from the replies.
  sendMail: async (m) => {
    if (/^Unsubscribed: /.test(m.subject || '')) { jonNotes.push(m); return 'note'; }
    sent.push(m); return `sent-${sent.length}`;
  },
  getMessage: async (id) => (id.startsWith('sent-')
    ? { fromAddress: sent[Number(id.slice(5)) - 1].from || 'owner@thelenches.org.uk' }
    : { rfcMessageId: `<${id}@mail>`, references: '', text: inbox[id] || '' }),
  getSheetGid: async () => 0,
  // Unsubscribing deletes the Subscribers row(s) (14 Nov).
  deleteRows: async (tab, rows) => { for (const n of [...rows].sort((a, b) => b - a)) tables[tab].splice(n - 2, 1); return rows.length; },
  fromNameFor: () => 'The Lenches Website and Newsletter Team',
  spreadsheetId: () => 'sheet',
  threadMessageIds: async () => [], // no hand-written threads here (see test-holly.js)
});

const replies = require('./ingest/replies');
const edits = require('./ingest/edits');
const { extract } = require('./ingest/extract');
const { normaliseClass, holdReasonFor } = require('./ingest/classify');
const { sendUrgentAlerts, sendReplyCard } = require('./ingest/urgent');
const { siteFacts } = require('./ingest/sitefacts');
const feedbackTab = require('./ingest/feedback').TAB;
const { editFormLink } = require('./ingest/links');
const welcome = require('./ingest/welcome');

const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'replies', 'fixtures.json'), 'utf8')).cases;
const LIVE = { approval_emails: 'TRUE', replies_mode: 'live', reply_sources: 'website', reply_max_per_sender: '3', reply_max_per_run: '50' };
const hoursAgo = (h) => {
  const d = new Date(Date.now() - h * 3600000);
  const f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o }).format(d);
  return `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(d)} ${f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
};

function message(c, n) {
  return {
    id: `m${n}`, threadId: `t${n}`, subject: c.msg.subject, text: c.msg.text, from: c.msg.from,
    fromAddress: g.addressOf(c.msg.from), replyTo: '', attachments: [], auto: c.msg.auto || {},
  };
}

async function plan(c, n, holiday, ctx) {
  draftFor = c.claude || null;
  const msg = message(c, n);
  inbox[msg.id] = msg.text;
  const rows = (c.rows || []).map((r, i) => ({ ...r, id: `${msg.id}-${i + 1}`, message_id: msg.id, from: msg.from }));
  rows.forEach((r) => tables.Pending.push(pick('Pending', { ...r, status: 'pending' })));
  ctx.existing.push(...rows);
  const before = ctx.replies.length;
  await replies.planReply({ msg, sourceName: 'website', result: { ...c.result, anonymous: false, outOfScope: false }, rows, ctx });
  return ctx.replies.slice(before);
}

let checks = 0;
let welcomeMail = null; // saved with the previews
let owedMail = null;
let cardMail = null;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };

async function testClassify() {
  const n = normaliseClass({ email_class: 'Question', class_confidence: 2, hold_reason: 'bogus', needs_reply: false });
  ok(n.emailClass === 'question' && n.classConfidence === 1 && n.holdReason === 'none' && n.needsReply === false, 'normaliseClass');
  ok(normaliseClass({ email_class: 'banana', class_confidence: 0.9 }).classConfidence === 0, 'unknown class has confidence 0');
  ok(holdReasonFor('submission', 'none', 'Under GDPR, children welcome, sponsored walk') === '', 'no keyword holds on submissions');
  ok(holdReasonFor('question', 'none', 'Can I speak to a journalist?') === 'legal_press', 'press keyword');
  ok(holdReasonFor('complaint', 'none', '') === 'complaint', 'complaints always held');

  const names = {
    'Sam Smith <sam@example.com>': 'Sam', '"SMITH, ANNE" <a@example.com>': 'Anne', 'jo <jo@example.com>': '',
    'Church Lench Parish Council <clerk@example.com>': '', 'Mrs Jones <j@example.com>': '', 'info <info@example.com>': '',
    'sam@example.com': '', 'Friends of the Hall <f@example.com>': '', 'mary-jane <mj@example.com>': '', 'Lee <lee@example.com>': 'Lee', 'Mary-Jane Hill <mj@example.com>': 'Mary-Jane',
    'Harvington Guides <hello@example.org>': '', 'Norton Players <np@example.org>': '', 'Evesham Rainbows <r@example.org>': '', 'Harvey Smith <h@example.com>': 'Harvey',
  };
  for (const [from, want] of Object.entries(names)) ok(replies.firstName(from) === want, `firstName(${from}) = "${want}"`);

  extractInput = { items: [], anonymous: false, out_of_scope: false, email_class: 'unsubscribe', class_confidence: 0.9, hold_reason: 'none', needs_reply: true, request: 'leave the list' };
  const r = await extract({ msg: { text: 'Please unsubscribe me', from: 'a@b.c', subject: 'Unsubscribe' }, sourceName: 'website', receivedIso: '2026-10-23 10:00', today: '2026-10-23', images: [], pdfs: [] });
  ok(r.emailClass === 'unsubscribe' && r.classConfidence === 0.9 && r.request === 'leave the list', 'extract passes the class through');
}

async function testRouting() {
  for (const holiday of [false, true]) {
    reset();
    settings = LIVE;
    const ctx = { settings, holiday, replies: [], existing: [] };
    let n = 0;
    for (const c of fixtures) {
      n += 1;
      const got = (await plan(c, `${holiday ? 'h' : 'n'}${n}`, holiday, ctx)).map((r) => [r.type, r.status]);
      assert.deepStrictEqual(got, c.expect[holiday ? 'holiday' : 'normal'], `${c.name} (${holiday ? 'holiday' : 'normal'})`);
      checks += 1;
    }
    for (const r of tables.Replies) {
      ok(r.class !== '', `class logged on ${r.reply_id}`);
      if (r.status === 'skipped' || r.status === 'waiting') continue; // waiting: written once its items are decided (release.js)
      ok(/^Hi [A-Za-z-]+,\n/.test(r.body) && r.body.endsWith('Lenches website assistant'), `greeting and sign-off on ${r.reply_id}`);
      ok(!/owner/i.test(r.body), `no team name in ${r.reply_id}`);
    }
    const answer = tables.Replies.find((r) => r.reply_id.endsWith('-answer') && r.body.includes('/bins/'));
    ok(answer && answer.body.startsWith('Hi Lee,'), 'factual answer keeps its page link, first-name greeting');
    // Since 31 Oct a submission's ack or clarify also adds its sender (source "contributor").
    ok(tables.Subscribers.filter((r) => r.source !== 'contributor').map((r) => r.email).join() === 'ali@example.com', 'subscribe: sender added to Subscribers');
    ok(tables.Subscribers.filter((r) => r.source === 'contributor').every((r) => tables.Replies.some((x) => x.to === r.email && ['ack', 'clarify'].includes(x.type))),
      'contributors added only with an ack or clarify');
    ok(tables['Do Not Send'].map((r) => r.email).join() === 'blocked@example.com,kim@example.com', 'unsubscribe: sender added to Do Not Send');
    ok(tables.Replies.find((r) => r.type === 'list' && r.to === 'ali@example.com').body.includes("you're now on the list"), 'subscribe confirmed');
    const outside = tables.Replies.find((r) => r.notes.includes('Is there a bus'));
    ok(outside && !outside.body.includes('example-buses'), 'outside link never kept');
    ok(tables['Reply feedback'].length === tables.Replies.filter((r) => ['clarify', 'answer', 'whattodo', 'held', 'ack'].includes(r.type) && r.status !== 'waiting').length,
      'every draft logged in Reply feedback');
  }

  // One automatic reply per thread, and the per-sender limit.
  reset();
  const ctx = { settings: LIVE, holiday: true, replies: [], existing: [] };
  const q = fixtures.find((c) => c.name === 'question answered from the site');
  await plan(q, 'x1', true, ctx);
  const again = await replies.planReply({ msg: { ...message(q, 'x2'), threadId: 'tx1' }, sourceName: 'website', result: q.result, rows: [], ctx });
  ok(again.status === 'skipped' && /Already replied/.test(again.notes), 'one reply per thread');
  await plan(q, 'x3', true, ctx);
  await plan(q, 'x4', true, ctx);
  const [over] = await plan(q, 'x5', true, ctx);
  ok(over.status === 'awaiting' && over.policy_codes.includes('sender_limit'), 'over the sender limit: held for Jon, even in holiday mode');
  const ack = fixtures.find((c) => c.name === 'clean submission');
  const [dropped] = await plan({ ...ack, msg: { ...ack.msg, from: q.msg.from } }, 'x6', true, ctx);
  ok(dropped.status === 'skipped', 'over the sender limit: acknowledgement dropped');

  // Shadow mode never queues anything.
  reset();
  const sctx = { settings: { ...LIVE, replies_mode: 'shadow' }, holiday: true, replies: [], existing: [] };
  for (const [i, c] of fixtures.entries()) await plan(c, `s${i}`, true, sctx);
  ok(sctx.replies.every((r) => ['shadow', 'skipped'].includes(r.status)), 'shadow mode only drafts');
  ok(!tables.Subscribers.length && tables['Do Not Send'].length === 1, 'shadow mode never changes the lists');

  // Already subscribed: nothing added, "already" reply.
  reset();
  tables.Subscribers.push({ email: 'ali@example.com', status: 'active' });
  const sub = fixtures.find((c) => c.name === 'subscribe');
  const [already] = await plan(sub, 'y1', false, { settings: LIVE, holiday: false, replies: [], existing: [] });
  ok(already.type === 'list' && already.policy_codes === 'list:already' && tables.Subscribers.length === 1, 'already subscribed');

  // Asking for someone else ("please add my mum, her email is …"; 3 Dec): never "you're
  // already on the list" to the sender, nothing added; held for Jon with a note.
  reset();
  tables.Subscribers.push({ email: 'ali@example.com', status: 'active' });
  const mum = { ...sub, claude: null, msg: { ...sub.msg, text: 'Can you please add my mum to the weekly newsletter, her email address is\n\nMum.Smith@example.net\n\nThank you' } };
  const [forMum] = await plan(mum, 'y2', false, { settings: LIVE, holiday: false, replies: [], existing: [] });
  ok(forMum.type !== 'list' && forMum.status === 'awaiting' && /another address/.test(forMum.notes)
    && tables.Subscribers.length === 1, 'subscribe for someone else: held for Jon, nothing added');
}

async function testSending() {
  reset();
  settings = LIVE;
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  for (const [i, c] of fixtures.entries()) await plan(c, `p${i}`, false, ctx);
  const clarify = tables.Replies.find((r) => r.type === 'clarify');
  clarify.created_at = hoursAgo(25);

  await replies.sendDueReplies(settings, false);
  const byType = (t) => tables.Replies.filter((r) => r.type === t);
  // Jon, 4 Nov 2026: acknowledgements and holding replies wait for his tap outside holiday mode.
  // Act first (18 Dec 2026): a submission's thanks waits, unwritten, until its items are decided.
  ok(byType('ack').length && byType('ack').every((r) => r.status === 'waiting' && r.body === '' && r.held), 'acks wait, unwritten, for their items');
  ok(byType('holding').length && byType('holding').every((r) => r.status === 'awaiting'), 'holding replies wait for Jon');
  ok(byType('list').every((r) => r.status === 'sent'), 'list confirmations still sent at once');
  // Stage 1 (2 Nov 2026, TIMEOUT_SEND off): a clarification waits for Jon however long it takes.
  ok(clarify.status === 'awaiting' && !sent.some((m) => m.to === clarify.to && m.text.includes('Could you let us know')), 'clarification still waits for Jon after 24h');
  ok(byType('answer').every((r) => r.status === 'awaiting') && byType('held').every((r) => r.status === 'awaiting'),
    'normal mode: answers and held drafts wait for Jon');
  ok(jonNotes.length && jonNotes.every((m) => m.to === process.env.GMAIL_USER && /Holly/.test(m.text)), 'Holly tells Jon about an unsubscribe');
  ok(!tables.Subscribers.some((r) => tables['Do Not Send'].some((d) => d.email === r.email)), 'unsubscribed people leave Subscribers');
  ok(sent.every((m) => m.from === 'website@thelenches.org.uk'), 'all replies from website@');
  const fb = () => tables['Reply feedback'];
  ok(!fb().find((r) => r.reply_id === clarify.reply_id).outcome, 'feedback: no outcome until Jon decides');

  const [a1, a2, a3, a4] = byType('answer');
  await replies.decideReply(a1.reply_id, 'send');
  ok(a1.status === 'sent' && fb().find((r) => r.reply_id === a1.reply_id).outcome === 'approved', 'Approve sends; feedback approved');
  a2.body = a2.body.replace('Thanks', 'Many thanks');
  await replies.decideReply(a2.reply_id, 'send');
  ok(fb().find((r) => r.reply_id === a2.reply_id).outcome === 'edited', 'body edited in the Sheet: feedback edited');
  await replies.decideReply(a3.reply_id, 'skip', 'too formal');
  const f3 = fb().find((r) => r.reply_id === a3.reply_id);
  ok(a3.status === 'skipped' && f3.outcome === 'rejected' && f3.reason === 'too formal', 'Reject with reason');

  const { body, reason } = edits.parseEdit(`Reason: friendlier\n\nHi there,\n\nShort and sweet.\n\nThanks again,\nHolly\n\n${edits.MARKER}\nignored\n`);
  ok(reason === 'friendlier' && body.startsWith('Hi there,') && !body.includes('ignored'), 'parseEdit');
  await replies.applyEdit(a4.reply_id, body, reason);
  const f4 = fb().find((r) => r.reply_id === a4.reply_id);
  ok(a4.status === 'sent' && f4.outcome === 'edited' && f4.final_text === body && f4.reason === 'friendlier', 'Edit email sends the edited text');
  ok(!(await replies.applyEdit(a4.reply_id, 'again')), 'Edit is single use');

  const held = byType('held')[0];
  // "Replied in Gmail" (2 Nov): closed like a rejection, recorded as handled, never learned from.
  await replies.decideReply(held.reply_id, 'skip', 'Replied in Gmail');
  ok(held.status === 'skipped' && fb().find((r) => r.reply_id === held.reply_id).outcome === 'handled', 'Replied in Gmail: handled, not rejected');
  held.status = 'awaiting';
  // 1 Nov: naming Jon is fine; his own address is never sent.
  await assert.rejects(replies.applyEdit(held.reply_id, 'Hi there,\n\nWrite to owner@thelenches.org.uk\n'), /failed to send/);
  ok(held.status === 'failed' && /anonymity/.test(held.notes), 'never sends a reply giving the team address');
  checks += 1;

  // Sorry note when Jon rejects an acknowledged item.
  // (An acknowledgement from before 18 Dec, written at once and waiting for Jon.)
  const ackRow = byType('ack')[0];
  const item = (await g.readTable('Pending')).find((r) => r.message_id === ackRow.message_id);
  Object.assign(ackRow, { status: 'awaiting', body: `Hi Sam,\n\nThanks for sending "${item.title}", it's on its way.\n\nBest wishes,\nHolly\nLenches website assistant` });
  await replies.decideReply(ackRow.reply_id, 'send');
  ok(ackRow.status === 'sent', 'ack sent on Approve');
  const sorry = await replies.planSorry(item);
  ok(sorry && sorry.status === 'awaiting' && sorry.body.includes(`"${item.title}"`) && /couldn't use it after all/.test(sorry.body), 'sorry note drafted for Jon');
  ok(!(await replies.planSorry(item)), 'sorry note only once');

  // Holiday mode: Holly sends answers and what-to-do replies herself; held drafts still wait.
  reset();
  const hctx = { settings, holiday: true, replies: [], existing: [] };
  for (const [i, c] of fixtures.entries()) await plan(c, `q${i}`, true, hctx);
  await replies.sendDueReplies(settings, true);
  ok(byType('whattodo').every((r) => r.status === 'sent') && byType('answer').filter((r) => r.status === 'sent').length === 4
    && byType('list').every((r) => r.status === 'sent'), 'holiday mode: confident answers, list confirmations and what-to-do replies sent');
  ok(byType('held').every((r) => r.status === 'awaiting'), 'holiday mode: held drafts still wait');
  ok(byType('answer').filter((r) => r.status === 'awaiting').length === 3, 'holiday mode: drafts that failed a check, and refused list requests, wait');
  ok(fb().filter((r) => r.outcome === 'auto_sent' && r.type !== 'ack').length === 7, 'feedback: auto_sent (clarify, 4 answers, 2 what-to-do)');

  // Welcome back: everything Holly sent in holiday mode, once, after holiday mode goes off.
  const holidaySent = tables.Replies.filter((r) => r.status === 'sent').length;
  ok(tables['Holiday log'].length === holidaySent, `holiday log has every holiday send (${holidaySent})`);
  sent = [];
  ok(await welcome.sendWelcomeBack(settings) === holidaySent, 'welcome-back digest covers them all');
  ok(/^Welcome back: \d+ replies sent while you were away/.test(sent[0].subject) && sent[0].html.includes('waiting for your decision'), 'welcome-back email');
  [welcomeMail] = sent;
  ok(await welcome.sendWelcomeBack(settings) === 0, 'welcome-back digest only once');

  // A sender who shares the team's first name still gets "Hi <name>,".
  reset();
  const owner = { ...fixtures[0], msg: { ...fixtures[0].msg, from: 'Owner Smith <os@example.com>' } };
  await plan(owner, 'o1', false, { settings, holiday: false, replies: [], existing: [] });
  // The thanks waits for its item (18 Dec 2026): the name it will greet them by is kept.
  ok(tables.Replies[0].status === 'waiting' && JSON.parse(tables.Replies[0].held).name === 'Owner', 'greeting with the team name is allowed');
}

async function testActionEmail(previewDir) {
  reset();
  settings = LIVE;
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  for (const [i, c] of fixtures.entries()) await plan(c, `e${i}`, false, ctx);
  await sendUrgentAlerts(settings, false);
  const mail = sent[0];
  ok(mail && /held for you/i.test(mail.subject), `action email subject (${mail && mail.subject})`);
  ok(mail.html.includes('>Approve<') && mail.html.includes('>Edit<') && mail.html.includes('>Reject<'), 'Approve / Edit / Reject buttons');
  ok(mail.html.includes('Held for you') && mail.text.includes('Class: complaint (0.9)'), 'held section and class shown');
  ok(mail.text.includes('mailto:owner%40thelenches.org.uk?subject=%5BEdit%20reply%20'), 'Edit by email link');
  ok(mail.html.includes('https://worker.example/a?t='), 'Edit form link');
  const awaiting = tables.Replies.find((r) => r.status === 'awaiting');
  const link = editFormLink(awaiting);
  const payload = JSON.parse(Buffer.from(link.split('t=')[1].split('.')[0], 'base64url').toString());
  ok(link.length <= 2000 && payload.a === 'edit' && payload.b === awaiting.body, 'edit form link carries the draft');
  ok(editFormLink({ ...awaiting, body: 'x'.repeat(1600) }) === '', 'too long for a link: Edit by email only');
  if (previewDir) {
    fs.mkdirSync(previewDir, { recursive: true });
    fs.writeFileSync(path.join(previewDir, 'action-email.html'), mail.html);
    fs.writeFileSync(path.join(previewDir, 'action-email.txt'), `${mail.subject}\n\n${mail.text}`);
    fs.writeFileSync(path.join(previewDir, 'welcome-back.html'), welcomeMail.html);
    fs.writeFileSync(path.join(previewDir, 'still-owed.html'), owedMail.html);
    fs.writeFileSync(path.join(previewDir, 'redraft-card.html'), cardMail.html);
    console.log(`Preview written to ${previewDir}`);
  }
}

/* --------------------------------------------------------- 23 Oct fixes -- */

const find = (id) => tables.Replies.find((r) => r.reply_id === id);
const fbRow = (id) => (tables[feedbackTab] || []).find((r) => r.reply_id === id);
const caseNamed = (name) => fixtures.find((c) => c.name === name);

async function testSignaturesAndLinks() {
  // 6: signatures and quoted history trimmed before quoting and drafting.
  const sig = caseNamed('question with a signature and quoted history');
  ok(replies.stripQuoted(sig.msg.text) === "When's the next South Lenches PC meeting?", 'signature and quoted history trimmed');
  ok(replies.stripQuoted('Is the hall free on Friday?\n\nJo\nMob: 07700 900123\nhttps://facebook.com/jo\n\nSent from my iPhone') === 'Is the hall free on Friday?\n\nJo',
    'contact lines and "Sent from my iPhone" trimmed');
  ok(replies.stripQuoted('Thanks') === 'Thanks' && replies.stripQuoted('Hi,\nThanks, is the quiz on?\nSam') === 'Hi,\nThanks, is the quiz on?\nSam',
    'a "thanks" that is the message itself is kept');
  // Stacked sign-offs (23 Oct: an email ended "Kind regards, Jon Fletcher All the best,
  // Jon. Jon Fletcher, Managing Director"), with or without line breaks.
  const stacked = 'Kind regards, Jon Fletcher All the best, Jon. Jon Fletcher, Managing Director';
  const q = 'Could you add our quiz night on Friday 6 November?';
  ok(replies.stripQuoted(`${q}\n\n${stacked}`) === q, 'stacked sign-offs on one line trimmed');
  ok(replies.stripQuoted(`${q} ${stacked}`) === q, 'stacked sign-offs on the message line trimmed');
  ok(replies.stripQuoted(`${q}\n\nKind regards,\nJon Fletcher\n\nAll the best,\nJon.\nJon Fletcher, Managing Director\nTel: 01386 000111`) === q,
    'stacked sign-offs on separate lines trimmed');
  ok(replies.stripQuoted('Thanks for the write-up.\nThanks, Sam\nBest wishes\nSam Jones (Chair)') === 'Thanks for the write-up.',
    'sign-off with a name, then another with a job title, trimmed');
  ok(replies.stripQuoted('Is the quiz on? Cheers, Sam') === 'Is the quiz on?', 'one-line email: sign-off after the question trimmed');
  const keep = [
    'We send our best regards to everyone who helped at the fete.\nBest wishes to the Committee and all at the Hall for the season ahead.',
    'The quiz was the best. Thanks to Sam and the Committee for organising it.',
    'Please add this.\nAll the best players will be there.',
    'Can you add our fete?\nMany thanks for your help last year, it went really well.',
    'We had a great time. Love Lench Fest is back next year with more stalls.',
  ];
  keep.forEach((t, i) => ok(replies.stripQuoted(t) === t, `real content with "best"/"regards"/"thanks" kept (${i + 1})`));

  reset();
  settings = LIVE;
  requests = [];
  const [row] = await plan(sig, 'g1', false, { settings, holiday: false, replies: [], existing: [] });
  ok(!/01386|pottery|Instagram|Kind regards|website@/.test(row.notes) && row.notes.includes("They wrote: \"When's the next South Lenches PC meeting?\""), 'They wrote quote has no signature');
  const asked = requests.find((r) => r.system.startsWith('You draft replies')).input;
  ok(asked.their_message === "When's the next South Lenches PC meeting?", 'Claude never sees the signature');

  // 4: computed site data is in the facts.
  const parish = asked.site_facts.council.parishes.find((x) => /South Lenches/.test(x.name));
  ok(parish && /^[A-Z][a-z]+day, \d{1,2} [A-Z][a-z]+ \d{4}$/.test(parish.next_meeting), `next South Lenches meeting in site facts (${parish && parish.next_meeting})`);
  ok(asked.site_facts.council.parishes.every((x) => x.next_meeting), 'every parish has a next meeting (or where to look)');
  const f = siteFacts().facts;
  ok(f.schools.holidays.length && f.schools.holidays.every((b) => b.name && b.closes), 'school holidays (termdates.js) in site facts');
  ok(f.health.numbers.some((n) => n.includes('999')) && f.health.gps.length && f.health.pharmacies.length && f.health.defibrillators.length, 'health in site facts');
  ok(f.transport.buses.length && f.transport.on_demand && f.transport.stations.length, 'transport in site facts');
  ok(f.walks.walks.length && /\/living-here\/walks\/$/.test(f.walks.url), 'walks in site facts');
  ok(!/@/.test(JSON.stringify({ c: f.council, s: f.schools, h: f.health, t: f.transport })), 'no email addresses in the living-here facts');

  // 5: links in brackets or touching punctuation go on their own line.
  const fix = replies.fixLinks;
  ok(fix('Dates are on our Bins page (https://thelenches.org.uk/bins/).') === 'Dates are on our Bins page\nhttps://thelenches.org.uk/bins/', 'bracketed link fixed');
  ok(fix('See https://thelenches.org.uk/bins/, it has the dates.') === 'See\nhttps://thelenches.org.uk/bins/\nit has the dates.', 'link followed by a comma fixed');
  ok(fix('[https://thelenches.org.uk/events/]; or ring the hall.') === 'https://thelenches.org.uk/events/\nor ring the hall.', 'square brackets and semicolon fixed');
  ok(fix('Our guidelines are here:\nhttps://thelenches.org.uk/contact/#submit\n\nBest wishes,') === 'Our guidelines are here:\nhttps://thelenches.org.uk/contact/#submit\n\nBest wishes,', 'a link already on its own line is untouched');
  ok(fix('Our guidelines: https://thelenches.org.uk/contact/#submit') === 'Our guidelines:\nhttps://thelenches.org.uk/contact/#submit', 'text before a link: link moved to its own line');
  const brk = caseNamed('draft with a bracketed link');
  const [b] = await plan(brk, 'g2', false, { settings, holiday: false, replies: [], existing: [] });
  ok(b.body.includes('Bins page\nhttps://thelenches.org.uk/bins/\n\n') && !b.body.includes('/bins/)'), 'bracketed link in a draft moved to its own line');
  // An edit Jon types with a bracketed link is fixed as it goes.
  await replies.applyEdit(b.reply_id, 'Hi Max,\n\nIt is on the Bins page (https://thelenches.org.uk/bins/).\n\nBest wishes,\nHolly');
  const out = sent[sent.length - 1];
  ok(out.text.includes('page\nhttps://thelenches.org.uk/bins/\n') && !out.text.includes('/bins/)') && !out.html.includes('/bins/)"'), 'sent text has the link on its own line');
  ok(/Links moved onto their own line/.test(find(b.reply_id).notes), 'link fix noted in the Replies row');
}

async function testDates() {
  // Dates in drafts and edits in voice.md's style ("Saturday 12 October").
  const n = (t) => replies.normaliseDates(t, '2026-10-23');
  const cases = [
    ['The meeting is on Monday, 9 November 2026 at 7.30pm.', 'The meeting is on Monday 9 November at 7.30pm.'],
    ['Mon 9th Nov', 'Monday 9 November'],
    ['on November 9, 2026, at the hall', 'on 9 November, at the hall'],
    ['Friday the 13th of November', 'Friday 13 November'],
    ['on the 3rd of December', 'on 3 December'],
    ['Thursday, May 7 2027', 'Thursday 7 May'],
    ['Tues 1 Dec, 2026', 'Tuesday 1 December'],
    ['the fete on Saturday 11 September 2027', 'the fete on Saturday 11 September 2027'], // > 300 days ahead: year kept
    ['back on 1 March 2026', 'back on 1 March 2026'], // in the past: year kept
    ['Saturday 12 October', 'Saturday 12 October'],
    ['May 5 people come?', 'May 5 people come?'],
    ['from 9 to 11 November', 'from 9 to 11 November'],
    ['£5 November raffle', '£5 November raffle'],
    ['https://thelenches.org.uk/2026/11/9 November', 'https://thelenches.org.uk/2026/11/9 November'],
  ];
  cases.forEach(([from, to]) => ok(n(from) === to, `date style: "${from}" -> "${n(from)}"`));

  reset();
  settings = LIVE;
  requests = [];
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  const c = { ...caseNamed('question with a signature and quoted history'),
    claude: { draft: 'The next meeting is on Monday, 9 November 2026 at 7.30pm.', answered_from_site: false } };
  const [row] = await plan(c, 'd1', false, ctx);
  ok(row.body.includes('Monday 9 November at 7.30pm') && !row.body.includes('2026'), 'draft date put in house style');
  ok(requests.some((r) => /no comma, no "th" and no year/.test(r.system)), 'Claude is told the date style');
  // Jon's edit: dates fixed as it goes, and noted.
  await replies.applyEdit(row.reply_id, 'Hi Ruth,\n\nIt is on Mon, 9th November 2026.\n\nBest wishes,\nHolly');
  ok(sent[sent.length - 1].text.includes('It is on Monday 9 November.'), 'edited text sent with the date in house style');
  ok(/Dates put in house style/.test(find(row.reply_id).notes), 'date fix noted in the Replies row');
}

async function testFollowupLists() {
  // 3: a follow-up on an answered thread classed unsubscribe, from a real subscriber.
  reset();
  settings = LIVE;
  tables.Subscribers.push({ email: 'sub@example.com', status: 'active' });
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  const answered = { reply_id: 'f0-answer', message_id: 'f0', thread_id: 'tf', to: 'sub@example.com', type: 'answer', status: 'sent', body: 'Hi Ann,\n\nThe quiz is on Friday.' };
  ctx.replies.push(answered);
  const follow = (id, text, result, extra = {}) => ({
    msg: { id, threadId: 'tf', subject: 'Re: Quiz', text, from: 'Ann Subscriber <sub@example.com>', fromAddress: 'sub@example.com', replyTo: '', attachments: [], auto: {}, ...extra },
    reply: answered, ctx, added: [], result: { holdReason: 'none', needsReply: true, ...result },
  });
  requests = [];
  const f1 = await replies.planFollowup(follow('f1', 'Please take me off your mailing list.\n\nThanks,\nAnn\n07700 900999', { emailClass: 'unsubscribe', classConfidence: 0.97 }));
  ok(!f1.flagged && /unsubscribe done automatically/.test(f1.reason), `follow-up unsubscribe done automatically (${f1.reason})`);
  ok(tables['Do Not Send'].some((r) => r.email === 'sub@example.com'), 'follow-up unsubscribe: sender on Do Not Send');
  const list = find('f1-list');
  ok(list && list.type === 'list' && list.status === 'queued' && list.body.includes("we've taken you off the newsletter list"), 'follow-up unsubscribe confirmed');
  ok(!find('f1-followup') && !requests.some((r) => r.system.includes('triage')), 'no "use the newsletter link" follow-up draft');

  const f2 = await replies.planFollowup(follow('f2', 'Maybe stop the emails?', { emailClass: 'unsubscribe', classConfidence: 0.5 }));
  ok(f2.flagged && find('f2-followup') && tables['Do Not Send'].length === 2, 'unsure unsubscribe follow-up: draft for Jon, nothing changed');
  const f3 = await replies.planFollowup(follow('f3', 'Unsubscribe my friend please', { emailClass: 'unsubscribe', classConfidence: 0.95 }, { replyTo: 'friend@example.com' }));
  ok(f3.flagged && !tables['Do Not Send'].some((r) => r.email === 'friend@example.com'), 'another address: never done automatically');
  const f4 = await replies.planFollowup(follow('f4', 'Add me back please', { emailClass: 'subscribe', classConfidence: 0.95 },
    { from: 'Bo <blocked@example.com>', fromAddress: 'blocked@example.com' }));
  ok(f4.flagged && /Not done automatically: they are on Do Not Send/.test(find('f4-followup').notes), 'refused follow-up subscribe goes to Jon with the reason');

  await replies.sendDueReplies(settings, false);
  ok(list.status === 'sent' && find('f2-followup').status === 'awaiting', 'confirmation sent; follow-up drafts wait');
}

// Auto-responders (23 Oct): definite headers never replied to; probable sender or subject
// held for Jon's Send; a normal villager still answered; every reply sent carries
// Auto-Submitted: auto-replied.
async function testAutoResponders() {
  const villager = { from: 'Pat Hill <pat@example.com>', fromAddress: 'pat@example.com', subject: 'Bin day?', auto: {} };
  const check = (over, want, what) => {
    const got = replies.autoResponder({ ...villager, ...over, auto: { ...over.auto } }, over.fromAddress || villager.fromAddress);
    ok(want ? got && got[want] : got === null, `${what}: ${got ? JSON.stringify(got) : 'none'}`);
  };
  check({}, null, 'normal villager');
  check({ auto: { autoSubmitted: 'no' } }, null, 'Auto-Submitted: no');
  check({ auto: { autoSubmitted: 'auto-replied' } }, 'definite', 'Auto-Submitted: auto-replied');
  check({ auto: { autoSubmitted: 'auto-generated' } }, 'definite', 'Auto-Submitted: auto-generated');
  check({ auto: { xAutoreply: true } }, 'definite', 'X-Autoreply');
  check({ auto: { xAutorespond: true } }, 'definite', 'X-Autorespond');
  for (const p of ['bulk', 'junk', 'list', 'auto_reply', 'Bulk']) check({ auto: { precedence: p } }, 'definite', `Precedence: ${p}`);
  check({ auto: { precedence: 'first-class' } }, null, 'Precedence: first-class');
  check({ auto: { xAutoResponseSuppress: true } }, 'definite', 'X-Auto-Response-Suppress');
  check({ auto: { returnPath: '' } }, 'definite', 'empty Return-Path');
  check({ auto: { returnPath: 'pat@example.com' } }, null, 'normal Return-Path');
  for (const a of ['noreply@x.org', 'no-reply@x.org', 'no_reply@x.org', 'donotreply@x.org', 'do-not-reply@x.org',
    'MAILER-DAEMON@x.org', 'postmaster@x.org', 'bounces+123@x.org']) check({ fromAddress: a }, 'probable', `sender ${a}`);
  for (const a of ['noreen@x.org', 'postman@x.org']) check({ fromAddress: a }, null, `sender ${a}`);
  for (const sub of ['Automatic reply: Bin day?', 'Auto-reply: hello', 'Auto reply', 'Autoreply: away', 'Out of office',
    'Out of the Office until Monday', '[Auto-Reply] away', 'Undeliverable: Your message', 'Delivery Status Notification (Failure)'])
    check({ subject: sub }, 'probable', `subject "${sub}"`);
  for (const sub of ['Re: Out of office cover for the hall', 'Office party at the hall', 'Automatic gates on Ab Lench Road'])
    check({ subject: sub }, null, `subject "${sub}"`);

  reset();
  settings = LIVE;
  const ctx = { settings, holiday: true, replies: [], existing: [] };
  const q = fixtures.find((c) => c.name === 'question answered from the site');
  const run = (n, msg, c = q) => plan({ ...c, msg: { ...c.msg, ...msg } }, n, true, ctx);
  requests = [];
  const [def] = await run('ar1', { from: 'Pat <pat@example.com>', auto: { xAutoreply: true } });
  ok(def.type === 'none' && def.status === 'skipped' && def.hold_reason === 'auto-responder' && /X-Autoreply/.test(def.notes),
    'definite: row skipped, hold_reason auto-responder');
  ok(ctx.replies.filter((r) => r.message_id === 'mar1').length === 1 && !requests.length, 'definite: nothing drafted');
  const [prob, ...more] = await run('ar2', { from: 'Village Hall <noreply@hall.example>', subject: 'Re: Bins' });
  ok(!more.length && prob.type === 'held' && prob.status === 'awaiting' && prob.hold_reason === 'possible auto-responder',
    'probable sender: held for Jon (holiday mode too), no holding reply');
  const [prob2] = await run('ar3', { from: 'Sam <sam@example.com>', subject: 'Automatic reply: Bins' });
  ok(prob2.status === 'awaiting' && prob2.hold_reason === 'possible auto-responder' && /subject/.test(prob2.notes), 'probable subject: held');
  const ack = fixtures.find((c) => c.name === 'clean submission');
  const [probAck] = await run('ar4', { from: 'Bookings <no-reply@tickets.example>' }, ack);
  ok(probAck.status === 'awaiting' && probAck.body.includes(ack.rows[0].title), 'probable submission: acknowledgement held');
  const [normal] = await run('ar5', { from: 'Lee Green <lee2@example.com>' });
  ok(normal.type === 'answer' && normal.status === 'queued' && !normal.hold_reason, 'normal villager still answered');

  await replies.sendDueReplies(settings, true);
  ok(sent.length === 1 && sent[0].to === 'lee2@example.com', 'only the villager sent automatically');
  await replies.decideReply(prob.reply_id, 'send');
  ok(find(prob.reply_id).status === 'sent' && sent[1].to === 'noreply@hall.example', 'Send releases a probable one');
  ok(sent.length === 2 && sent.every((m) => m.headers['Auto-Submitted'] === 'auto-replied'), 'every reply sent has Auto-Submitted: auto-replied');

  // Follow-ups: definite logged as skipped; probable always goes to Jon.
  const answered = { reply_id: 'fa0-answer', message_id: 'fa0', thread_id: 'tfa', to: 'pat@example.com', type: 'answer', status: 'sent', body: 'Hi Pat' };
  ctx.replies.push(answered);
  const follow = (id, extra) => replies.planFollowup({
    msg: { id, threadId: 'tfa', subject: 'Re: Bins', text: 'I am away until Monday.', from: 'Pat <pat@example.com>', fromAddress: 'pat@example.com', replyTo: '', attachments: [], auto: {}, ...extra },
    reply: answered, ctx, added: [], result: { emailClass: 'other', classConfidence: 0.9, holdReason: 'none' },
  });
  const fd = await follow('fa1', { auto: { autoSubmitted: 'auto-replied' } });
  ok(!fd.flagged && find('fa1-followup').status === 'skipped' && find('fa1-followup').hold_reason === 'auto-responder', 'definite follow-up: logged skipped');
  const fp = await follow('fa2', { subject: 'Out of office: Re: Bins' });
  ok(fp.flagged && find('fa2-followup').status === 'awaiting' && find('fa2-followup').hold_reason === 'possible auto-responder', 'probable follow-up: goes to Jon');
}

async function testRedraft() {
  reset();
  settings = LIVE;
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  const [a] = await plan(caseNamed('question with a signature and quoted history'), 'r1', false, ctx);
  redraftFor = { draft: 'Shorter: it is Monday 9 November (https://thelenches.org.uk/living-here/council/).' };
  requests = [];
  await assert.rejects(replies.redraftReply(a.reply_id, ''), /no instruction/);
  const fresh = await replies.redraftReply(a.reply_id, 'Make it shorter');
  const asked = requests.find((r) => r.system.startsWith('You rewrite a draft')).input;
  ok(asked.instruction === 'Make it shorter' && asked.their_message === "When's the next South Lenches PC meeting?"
    && !asked.previous_draft.startsWith('Hi ') && !asked.previous_draft.includes('Lenches website assistant') && asked.site_facts.council,
  'redraft uses the instruction, their email (no signature), the old draft and site facts');
  ok(fresh.reply_id === `${a.reply_id}-r1` && fresh.status === 'awaiting' && fresh.type === 'answer' && fresh.thread_id === a.thread_id, 'redraft is a new awaiting draft on the same thread');
  ok(fresh.body.startsWith('Hi Ruth,\n\nShorter: it is Monday 9 November\nhttps://thelenches.org.uk/living-here/council/\n\nBest wishes,'), 'redraft keeps the greeting and fixes the bracketed link');
  ok(find(a.reply_id).status === 'redrafted', 'old draft closed');
  ok(fbRow(a.reply_id).outcome === 'redrafted' && fbRow(a.reply_id).reason === 'Make it shorter' && fbRow(fresh.reply_id), 'Reply feedback: redrafted with the instruction; new draft logged');
  ok(await replies.redraftReply(a.reply_id, 'again') === null, 'a redrafted draft cannot be redrafted twice');
  const before = sent.length;
  await replies.decideReply(a.reply_id, 'send');
  ok(sent.length === before && find(a.reply_id).status === 'redrafted', 'Approve on a redrafted draft does nothing');

  sent = [];
  await sendReplyCard(fresh.reply_id, settings);
  ok(sent.length === 1 && /^Redraft ready: reply to ruth@example.com/.test(sent[0].subject) && sent[0].html.includes('>Redraft<')
    && sent[0].html.includes('>Approve<') && find(fresh.reply_id).alerted_at, 'fresh card emailed with Approve / Edit / Redraft / Reject');
  [cardMail] = sent;
  const second = await replies.redraftReply(fresh.reply_id, 'Friendlier');
  ok(second.reply_id === `${a.reply_id}-r2` && find(fresh.reply_id).status === 'redrafted', 'a redraft of a redraft keeps one chain');

  redraftFor = { draft: 'See https://example-buses.com/ for times.' };
  await assert.rejects(replies.redraftReply(second.reply_id, 'Add the bus link'), /failed the checks/);
  ok(find(second.reply_id).status === 'awaiting', 'a redraft that fails the checks leaves the old draft waiting');

  // Every card in the action email has Redraft.
  sent = [];
  await sendUrgentAlerts(settings, false);
  ok(sent[0] && (sent[0].html.match(/>Redraft</g) || []).length === 1 && sent[0].text.includes('Redraft: https://worker.example/a?t='), 'action email cards have Redraft');
}

// Jon, 4 Nov 2026: acks, holding replies and "Now on the website" emails wait for him, but
// any still waiting when holiday mode comes on are sent by the next run.
async function testHolidaySendsWaiting() {
  reset();
  settings = LIVE;
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  await plan(caseNamed('clean submission'), 'hw1', false, ctx);
  await plan(caseNamed('complaint'), 'hw2', false, ctx);
  tables.Replies.push({ reply_id: 'hw3-live-1', message_id: 'hw3', type: 'live', status: 'awaiting', to: 'z@example.org', thread_id: 't-hw3', subject: 'Re: x', body: 'Hi Zed,\n\nGood news.', created_at: hoursAgo(1) });
  await replies.sendDueReplies(settings, false);
  ok(['hw2-holding', 'hw3-live-1'].every((id) => find(`m${id}`.replace('mhw3', 'hw3')).status === 'awaiting'), 'outside holiday: holding and live wait');
  await replies.sendDueReplies(settings, true);
  ok(['hw2-holding', 'hw3-live-1'].every((id) => find(`m${id}`.replace('mhw3', 'hw3')).status === 'sent'), 'holiday mode: waiting holding and live sent');
  ok(find('mhw1-ack').status === 'waiting', 'holiday mode: a thanks still waiting on its items is never sent unwritten');
  ok(find('mhw2-held').status === 'awaiting', 'holiday mode: held draft still waits');
}

// Change requests in one step (9 Dec 2026, Jon; changereq.js): a correction becomes one card,
// the reply says it's done, nothing goes before the change is made, Reject changes nothing.
async function testChangeRequest() {
  reset();
  settings = LIVE;
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  requests = [];
  const [row] = await plan(caseNamed('correction'), 'cr1', false, ctx);
  ok(row.type === 'change' && row.status === 'awaiting' && JSON.parse(row.change).cannot && row.change_status === '', 'a correction is a change card; no change drafted = made by hand');
  const asked = requests.find((r) => r.system.startsWith('You draft replies'));
  ok(asked.system.includes(replies.CHANGE_RULES) && asked.input.site_change.by_hand === true, 'Holly drafts the "done" reply, told the change is made by hand');
  ok(!/says something has been done/.test(row.notes), 'no "says something has been done" warning on a change reply');
  // Holiday mode never makes a change card (the reply would go before the change).
  const [hol] = await plan(caseNamed('correction'), 'cr2', true, { settings, holiday: true, replies: [], existing: [] });
  ok(hol.type !== 'change', 'holiday mode: no change card');
  // Other mail becomes a change card only when Holly finds a change.
  const [other] = await plan(caseNamed('ambiguous email'), 'cr3', false, ctx);
  ok(other.type === 'answer', 'other mail with no change found: an ordinary answer');

  // Approve with a drafted change (a published submission's Pending cells here).
  tables.Pending.push({ id: 'pz', title: 'Lost cat', summary: 'Grey cat missing.', status: 'approved' });
  HEADERS.Pending.push('summary');
  const change = { source: 'p:pz', label: 'Submission: Lost cat', page: 'https://thelenches.org.uk/notices/', summary: 'It now says the cat is found.',
    changes: [{ field: 'body', old: 'Grey cat missing.', new: 'Grey cat found, thank you.' }] };
  tables.Replies.push({ reply_id: 'cz-change', message_id: 'cz', thread_id: 't-cz', to: 'sam@example.org', type: 'change', status: 'awaiting',
    subject: 'Re: Lost cat', body: "Hi Sam,\n\nThanks, we've updated it now.", created_at: hoursAgo(1), change: JSON.stringify(change), change_status: 'proposed' });
  const cz = () => find('cz-change');
  await replies.sendDueReplies(settings, true);
  ok(cz().status === 'awaiting', 'a change reply is never sent by the run, even in holiday mode');
  await assert.rejects(replies.decideReply('cz-change', 'send'), /not made yet/);
  ok(await replies.applyEdit('cz-change', 'Edited text for Sam here.') === false, 'an emailed edit never sends before the change');
  const out = {};
  const before = sent.length;
  ok(await replies.makeChange('cz-change', { output: (k, v) => { out[k] = v; } }) === 'wait', 'stage 1: change made, reply waits');
  ok(tables.Pending.find((r) => r.id === 'pz').summary === 'Grey cat found, thank you.' && cz().change_status === 'applying' && out.publish === 'true' && out.send === 'true' && sent.length === before,
    'stage 1 writes the cell, asks for Publish and sends nothing');
  await replies.changeMade('cz-change');
  await replies.decideReply('cz-change', 'send');
  ok(cz().change_status === 'applied' && cz().status === 'sent' && sent.length === before + 1, 'stage 2: marked made, then the reply is sent');

  // A change that no longer fits: nothing written, nothing sent, the card says so.
  tables.Replies.push({ reply_id: 'cy-change', message_id: 'cy', thread_id: 't-cy', to: 'sam@example.org', type: 'change', status: 'awaiting',
    subject: 'Re: Lost cat', body: 'Hi Sam,\n\nDone.', created_at: hoursAgo(1), change: JSON.stringify({ ...change, changes: [{ field: 'body', old: 'Something else.', new: 'New.' }] }), change_status: 'proposed' });
  const code = process.exitCode;
  ok(await replies.makeChange('cy-change') === 'stop' && find('cy-change').change_status === 'failed' && /Change not made/.test(find('cy-change').notes), 'a stale change fails and nothing is sent');
  process.exitCode = code;
  // Reject: nothing changed, nothing sent.
  await replies.decideReply('cy-change', 'skip');
  ok(find('cy-change').status === 'skipped' && sent.length === before + 1, 'Reject sends nothing');
  // Nothing to change (made by hand): Approve sends at once.
  ok(await replies.makeChange(row.reply_id) === 'send', 'no drafted change: Approve just sends');
  // The action email shows the change and labels the button.
  sent = [];
  tables.Replies.push({ ...tables.Replies.find((r) => r.reply_id === 'cz-change'), reply_id: 'cx-change', message_id: 'cx', status: 'awaiting', change_status: 'proposed' });
  await sendReplyCard('cx-change', settings);
  ok(sent[0] && sent[0].html.includes('Approve: change and send') && sent[0].html.includes('Change to Submission: Lost cat'), 'reply card shows the change');
}

async function testOwed() {
  reset();
  settings = LIVE;
  const ctx = { settings, holiday: false, replies: [], existing: [] };
  await plan(caseNamed('complaint'), 'w1', false, ctx);
  await plan(caseNamed('who runs the site'), 'w2', false, ctx);
  const holding1 = find('mw1-holding');
  const holding2 = find('mw2-holding');
  ok(holding1.status === 'awaiting' && holding2.status === 'awaiting', 'holding replies wait for Jon');
  await replies.decideReply('mw1-holding', 'send');
  await replies.decideReply('mw2-holding', 'send');
  ok(find('mw1-holding').status === 'sent' && find('mw2-holding').status === 'sent', 'holding replies sent on Approve');
  ok(replies.owedReplies(tables.Replies.map((r, i) => ({ ...r, _row: i + 2 }))).length === 0, 'not owed before 2 days');
  holding1.sent_at = hoursAgo(50);
  holding2.sent_at = hoursAgo(50);
  await replies.decideReply('mw1-held', 'skip', 'will reply myself');
  const rowsNow = () => tables.Replies.map((r, i) => ({ ...r, _row: i + 2 }));
  const owed = replies.owedReplies(rowsNow());
  ok(owed.length === 2 && owed.find((o) => o.holding.reply_id === 'mw1-holding').draft.reply_id === 'mw1-held', 'rejected and still-awaiting drafts both owed after 2 days');

  tables.Replies.forEach((r) => { r.alerted_at = r.alerted_at || 'earlier'; }); // other drafts already shown
  sent = [];
  ok(await sendUrgentAlerts(settings, false) === 2, 'owed emails trigger an action email on their own');
  const mail = sent[0];
  owedMail = mail;
  ok(/still owed a reply/.test(mail.subject) && mail.html.indexOf('Still owed a reply') < mail.html.indexOf('Buttons open a confirm page'), `owed subject (${mail.subject})`);
  ok(mail.html.includes('Close, no reply needed') && mail.html.includes('>Redraft<') && mail.html.includes('Reply myself: answer them from website@'), 'owed cards: Redraft, Close and the reply-myself note');
  ok(mail.html.includes('You rejected the draft below') && mail.text.includes('STILL OWED A REPLY'), 'owed card says the draft was rejected');
  ok((mail.html.match(/>Approve</g) || []).length === 1, 'Approve only on the owed draft still awaiting');
  sent = [];
  ok(await sendUrgentAlerts(settings, false) === 0 && !sent.length, 'not reminded again within a day');

  // Redraft of a rejected draft for an owed email.
  redraftFor = { draft: 'Thanks for raising this. We are sorry for the trouble and the team is looking at it.' };
  const r = await replies.redraftReply('mw1-held', 'Say sorry');
  ok(r && r.status === 'awaiting' && find('mw1-held').status === 'skipped', 'a rejected owed draft can be redrafted');
  ok(fbRow('mw1-held').outcome === 'redrafted' && /^Rejected \(will reply myself\), then redraft: Say sorry$/.test(fbRow('mw1-held').reason), 'feedback keeps the reject reason before the redraft');
  ok(replies.owedReplies(rowsNow()).find((o) => o.holding.reply_id === 'mw1-holding').draft.reply_id === r.reply_id, 'owed card now shows the redraft');

  // Close, no reply needed: stops it and closes the waiting draft.
  await replies.closeOwed('mw1-holding');
  ok(!replies.owedReplies(rowsNow()).some((o) => o.holding.reply_id === 'mw1-holding'), 'closed: no longer owed');
  ok(find(r.reply_id).status === 'skipped' && fbRow(r.reply_id).outcome === 'closed', 'closed: waiting draft closed, feedback "closed"');
  ok(await replies.closeOwed('mw1-holding') === 0, 'close is single use');

  // A real reply sent stops it.
  await replies.decideReply('mw2-held', 'send');
  ok(replies.owedReplies(rowsNow()).length === 0, 'real reply sent: no longer owed');
}

// The Actions log may be public: what a sender wrote, Claude's summary of it, Jon's
// redraft instruction and addresses stay in the Sheet, never in console output.
async function testLogsPrivate() {
  const said = (c) => replies.stripQuoted(c.msg.text).replace(/\s+/g, ' ');
  ok(replies.logNotes('question (0.9): when the PC meets | They wrote: "a | b secret" | Redraft of x-answer, as you asked: "be | kind" | Couldn\'t use: Jo Smith CV.docx, b.pub | Bad recipient "a@b.c"')
    === 'question (0.9) | Redraft of x-answer, as you asked | Couldn\'t use: 2 attachment(s) | Bad recipient "…"', 'logNotes keeps only the non-personal parts');
  const out = [];
  const saved = { log: console.log, warn: console.warn, error: console.error };
  const capture = (...a) => out.push(a.map(String).join(' '));
  Object.assign(console, { log: capture, warn: capture, error: capture });
  try {
    reset();
    settings = LIVE;
    const ctx = { settings, holiday: false, replies: [], existing: [] };
    let n = 0;
    for (const c of fixtures) { n += 1; await plan(c, `p${n}`, false, ctx); }
    const sig = caseNamed('question with a signature and quoted history');
    const [a] = await plan(sig, 'p0', false, ctx);
    redraftFor = { draft: 'Shorter: it is Monday 9 November (https://thelenches.org.uk/living-here/council/).' };
    await replies.redraftReply(a.reply_id, 'Mention the zebra crossing');
    await replies.sendDueReplies(settings, false);
  } finally {
    Object.assign(console, saved);
  }
  const logged = out.join('\n');
  ok(tables.Replies.some((r) => r.notes.includes(`They wrote: "${said(caseNamed('question with a signature and quoted history'))}"`)), 'Sheet notes keep the They wrote quote');
  ok(tables.Replies.some((r) => r.notes.includes('as you asked: "Mention the zebra crossing"')), 'Sheet notes keep the redraft instruction');
  ok(logged.includes('Reply ') && !logged.includes('They wrote') && !logged.includes('zebra crossing'), 'no They wrote quote or redraft instruction logged');
  for (const c of fixtures) {
    const s = said(c);
    if (s.length >= 12) ok(!logged.includes(s.slice(0, 40)), `sender's text never logged (${c.name})`);
    if (c.result.request) ok(!logged.includes(c.result.request), `Claude's request summary never logged (${c.name})`);
  }
  ok(!/@example\.com/.test(logged), 'no sender address logged');
}

// Several items from one email (27 Oct, Vale Golf): one list with dates, shared venue
// dropped, no "on its way" for held items, each shared note said once.
function testManyItems() {
  const V = ' — The Vale Golf & Country Club';
  const items = [['Festive Paint and Pud', '2026-11-26'], ['Wreath Workshop', '2026-11-29'], ['Wreath Workshop', '2026-12-03']]
    .map(([t, d], n) => ({ title: t + V, event_date: d, policy: ['too_early', 'political_commercial', ...(n ? ['people_in_image'] : [])] }));
  const body = replies.buildBody({ items, name: 'Charlie' });
  ok(body.includes("on their way to the website. We include events in the newsletter") && !body.includes("Thursday's newsletter"), 'all held: website now, newsletter later');
  ok(body.includes('- Wreath Workshop (Sunday 29 November), in the newsletter from Thursday 19 November'), 'held list shows date and start date');
  ok(!body.includes('Golf & Country Club'), 'shared venue ending dropped');
  ok((body.match(/Quick one about the photo/g) || []).length === 1, 'photo note said once');
  ok((body.match(/in touch shortly/g) || []).length === 1, 'held note said once');
  ok((body.match(/on its way to the website too/g) || []).length === 0, 'no separate too-early notes when all are held');
  const mixed = replies.buildBody({ items: [
    { title: 'Quiz', event_date: '2026-11-04', policy: [] },
    { title: 'Fair', event_date: '2026-12-05', policy: ['too_early'] }] });
  ok(/on their way[^]*- Quiz \(Wednesday 4 November\)\n\n/.test(mixed) && !/on their way[^]*- Fair[^]*little way off/.test(mixed.split('\n\n')[1]),
    'mixed: thanks lists only what is on its way');
  ok(mixed.includes('"Fair (Saturday 5 December)" is on its way to the website too, and will go in the newsletter from Thursday 26 November'), 'mixed: the held one gets its note');
  const one = replies.buildBody({ items: [{ title: 'Fair', event_date: '2026-12-05', policy: ['too_early'] }] });
  ok(one.includes("it's on its way to the website. We include events in the newsletter up to two weeks ahead, so it'll go in from Thursday 26 November") && !one.includes("Thursday's newsletter"), 'single held item: website now, newsletter from the date');
}

(async () => {
  testManyItems();
  await testLogsPrivate();
  await testClassify();
  await testSignaturesAndLinks();
  await testDates();
  await testFollowupLists();
  await testAutoResponders();
  await testRedraft();
  await testHolidaySendsWaiting();
  await testOwed();
  await testChangeRequest();
  await testRouting();
  await testSending();
  await testActionEmail(process.argv[2]);
  // 15 Nov: Holly asks only for an event's date or place.
  ok(replies.askCodes({ missing: 'where,date,time,cost,contact' }).join() === 'where,date', 'asks only where and date');
  ok(replies.askCodes({ missing: 'cost,time,contact' }).length === 0, 'cost, time and contact are never asked for');
  ok(replies.askCodes({ missing: 'date', category: 'notice' }).length === 0, 'notices get no questions');
  ok(replies.askCodes({ missing: 'date', category: 'event' }).join() === 'date', 'an event with no date is asked');
  console.log(`All reply tests passed (${checks} checks, ${fixtures.length} fixtures x 2 modes).`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
