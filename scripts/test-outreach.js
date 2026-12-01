// scripts/test-outreach.js
// Offline test of outreach (Contacts phase 3) on the GitHub side: scripts/outreach draftNudge
// as scripts/approve runs it for a Draft nudge tap (the panel's rules re-checked, the
// awaiting Replies row with greeting, opt-out line and Holly's signature), then the usual
// Approve (a new thread: no threading or Auto-Submitted headers), Redraft (opt-out kept
// once) and the card. Google, Gmail and Claude are mocked; nothing leaves the machine.
// Run: node scripts/test-outreach.js
'use strict';

const assert = require('assert');

process.env.ANTHROPIC_API_KEY = 'test';
process.env.GMAIL_USER = 'owner@thelenches.org.uk';

let answer = '';      // Claude's next reply text
const prompts = [];
const sdkPath = require.resolve('@anthropic-ai/sdk');
class FakeAnthropic {
  constructor() {
    this.messages = {
      create: async (req) => {
        prompts.push(req);
        return { content: [{ type: 'text', text: typeof answer === 'function' ? answer(req) : answer }], stop_reason: 'end_turn', usage: {} };
      },
    };
  }
}
require.cache[sdkPath] = { id: sdkPath, filename: sdkPath, loaded: true, exports: FakeAnthropic };

const g = require('./ingest/google');
const fbHeaders = require('./ingest/feedback').HEADERS;
const HEADERS = {
  Replies: ['reply_id', 'message_id', 'thread_id', 'to', 'type', 'status', 'policy_codes', 'subject', 'body',
    'notes', 'created_at', 'sent_at', 'sent_gmail_id', 'decided_at', 'alerted_at', 'class', 'class_confidence', 'hold_reason'],
  Contacts: ['email', 'name', 'organisation', 'village', 'role', 'profile', 'contributions', 'contribution_count',
    'first_contact', 'last_contact', 'message_count', 'status', 'notes', 'profile_source', 'updated_at', 'next_nudge'],
  'Reply feedback': fbHeaders,
};
let tables;
let sent;
let inbox = {}; // Gmail messages by id, for contact emails in the person's conversation
const searches = [];
let settings;
const pick = (tab, o) => Object.fromEntries(HEADERS[tab].map((h) => [h, o[h] === undefined || o[h] === null ? '' : String(o[h])]));
Object.assign(g, {
  readSettings: async () => ({ sources: [], settings }),
  readTable: async (tab) => tables[tab].map((r, i) => ({ ...r, _row: i + 2 })),
  appendRows: async (tab, objs) => { tables[tab].push(...objs.map((o) => pick(tab, o))); },
  updateRow: async (tab, n, fields) => { Object.assign(tables[tab][n - 2], fields); },
  ensureTab: async () => false,
  sendAsAddresses: async () => ['owner@thelenches.org.uk', 'website@thelenches.org.uk'],
  sendMail: async (m) => { sent.push(m); return `sent-${sent.length}`; },
  getMessage: async (id) => {
    if (id.startsWith('sent-')) return { fromAddress: sent[Number(id.slice(5)) - 1].from || 'owner@thelenches.org.uk' };
    if (inbox[id]) return inbox[id];
    throw new Error(`no message ${id}`);
  },
  searchMessageIds: async (q) => { searches.push(q); return Object.keys(inbox).filter((k) => q.includes(`from:${inbox[k].fromAddress} `)); },
  threadMessageIds: async (t) => Object.keys(inbox).filter((k) => inbox[k].threadId === t),
  getSheetGid: async () => 0,
  spreadsheetId: () => 'sheet',
});

const outreach = require('./outreach');
const replies = require('./ingest/replies');
const { sendReplyCard } = require('./ingest/urgent');

let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(Date.now());
const shift = (days) => new Date(Date.parse(`${today}T12:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
const lastYear = (days) => shift(days - 365);

const contact = (email, extra) => ({
  email, name: '', organisation: '', village: '', role: '', profile: '', contributions: '', contribution_count: '0',
  first_contact: shift(-400), last_contact: shift(-200), message_count: '3', status: 'contributor', notes: 'PRIVATE NOTE',
  profile_source: 'auto', updated_at: '', next_nudge: '', ...extra,
});

function reset() {
  tables = {
    Replies: [],
    'Reply feedback': [],
    Contacts: [
      contact('jane@example.org', { name: 'Jane Smith', organisation: 'Lenches Club', role: 'Secretary', status: 'organiser',
        profile: 'Sends quiz-night flyers as PDF.', contributions: `${lastYear(14)} Quiz night (event, approved)`, contribution_count: '1',
        last_contact: lastYear(14) }),
      contact('snoozed@example.org', { name: 'Sam Snooze', next_nudge: shift(30) }),
      contact('quiet@example.org', { name: 'Quinn Quiet', last_contact: shift(-150) }),
    ],
  };
  sent = [];
  settings = { approval_emails: 'TRUE', replies_mode: 'live', from_name: 'The Lenches Website and Newsletter Team' };
  prompts.length = 0;
}

const GOOD = JSON.stringify({
  subject: 'Quiz night again this year?',
  draft: "We loved having the Lenches Club quiz night in last year. If there's one planned this year, just reply with the date and details, or a flyer.\n\nhttps://thelenches.org.uk/contact/#submit",
});

async function main() {
  const { idFor } = await import('../worker/src/admin/outreach.mjs');
  const id = (e) => idFor(e);

  // Draft nudge: a seasonal contact.
  reset();
  answer = GOOD;
  const fresh = await outreach.draftNudge(await id('jane@example.org'));
  const row = tables.Replies[0];
  ok(fresh && row.type === 'outreach' && row.status === 'awaiting' && row.to === 'jane@example.org', 'awaiting outreach row');
  ok(row.message_id === '' && row.thread_id === '' && /^out-c[0-9a-f]{16}-\d{12}$/.test(row.reply_id), 'no message or thread; id carries no address');
  ok(row.subject === 'Quiz night again this year?' && row.policy_codes === 'outreach_seasonal', 'subject and kind');
  ok(row.body.startsWith('Hi Jane,\n\n') && row.body.endsWith("Best wishes,\nHolly\nLenches website assistant\n\nIf you'd rather we didn't get in touch like this, just say and we won't."),
    'greeting, Holly sign-off, then the opt-out line');
  ok(/^Outreach \(seasonal\), as you asked in the panel: Last year: /.test(row.notes), 'note says why');
  const input = JSON.parse(prompts[0].messages[0].content);
  ok(input.reason === 'seasonal' && input.contact.organisation === 'Lenches Club' && input.last_year.title === 'Quiz night', 'Claude sees the contact');
  ok(!JSON.stringify(input).includes('PRIVATE NOTE') && !JSON.stringify(input).includes('@'), 'never Jon\'s notes or the address');
  ok(tables['Reply feedback'].some((r) => r.reply_id === row.reply_id && r.type === 'outreach'), 'logged in Reply feedback');

  // A second tap does nothing: a draft is waiting.
  ok(await outreach.draftNudge(await id('jane@example.org')) === null && tables.Replies.length === 1, 'replayed tap: nothing');

  // Never sent by the end-of-run sender, even in holiday mode.
  await replies.sendDueReplies({ ...settings, holiday_mode: 'TRUE' }, true);
  ok(sent.length === 0 && tables.Replies[0].status === 'awaiting', 'never sent without Jon');

  // Card to Jon.
  await sendReplyCard(row.reply_id, settings, { title: 'Outreach draft', subject: 'Outreach draft ready: x (Lenches)' });
  ok(sent[0].subject === 'Outreach draft ready: x (Lenches)' && sent[0].text.includes('Outreach draft') && sent[0].text.includes('Outreach: a new email from Holly'), 'card');
  sent.length = 0;

  // Redraft keeps the opt-out line once.
  answer = JSON.stringify({ draft: "Is the Lenches Club quiz night happening again this year? Just reply with the details if so.\n\nhttps://thelenches.org.uk/contact/#submit" });
  const re = await replies.redraftReply(row.reply_id, 'shorter please');
  const redraftIn = JSON.parse(prompts[prompts.length - 1].messages[0].content);
  ok(!redraftIn.previous_draft.includes("rather we didn't") && redraftIn.reply_type === 'outreach', 'redraft input without the opt-out');
  ok(re.type === 'outreach' && re.body.split("If you'd rather").length === 2 && re.body.endsWith("just say and we won't.") && re.body.includes('Lenches website assistant\n\nIf you'), 'redraft keeps opt-out once');

  // Approve: a new thread, no automatic-reply headers.
  await replies.decideReply(re.reply_id, 'send');
  ok(sent.length === 1 && sent[0].to === 'jane@example.org' && sent[0].from === 'website@thelenches.org.uk', 'sent from website@');
  ok(sent[0].threadId === undefined && !sent[0].headers['In-Reply-To'] && !sent[0].headers['Auto-Submitted'], 'new thread, not marked automatic');
  ok(tables.Replies.find((r) => r.reply_id === re.reply_id).status === 'sent', 'row sent');

  // Refused: snoozed, not due, unknown id, weekly cap, shadow mode, bad Claude output.
  ok(await outreach.draftNudge(await id('snoozed@example.org')) === null, 'snoozed: nothing');
  ok(await outreach.draftNudge('c0000000000000000') === null, 'unknown id: nothing');
  reset();
  for (let i = 0; i < 5; i += 1) tables.Replies.push(pick('Replies', { reply_id: `x${i}`, type: 'outreach', to: `p${i}@example.org`, status: 'skipped', created_at: `${today} 09:0${i}` }));
  ok(await outreach.draftNudge(await id('quiet@example.org')) === null && tables.Replies.length === 5, 'weekly cap');
  reset();
  settings.replies_mode = 'shadow';
  answer = GOOD;
  const sh = await outreach.draftNudge(await id('quiet@example.org'));
  ok(sh.status === 'shadow' && JSON.parse(prompts[0].messages[0].content).reason === 'quiet', 'shadow mode: logged only');
  reset();
  answer = JSON.stringify({ subject: 'Hi', draft: 'Email jo@example.com with your news please, thank you.' });
  await assert.rejects(outreach.draftNudge(await id('quiet@example.org')), /failed the checks/);
  ok(tables.Replies.length === 0, 'unusable draft: nothing written');

  // Draft email in their conversation (1 Dec): the newest email from them under this site's
  // label is answered in its thread, subject "Re: …", with threading headers when sent.
  {
    const contactMail = require('./outreach/contactmail');
    reset();
    tables.Contacts.push(contact('wendy@example.org', { name: 'Wendy', status: 'official' }));
    inbox = {
      old1: { id: 'old1', threadId: 't-old', fromAddress: 'wendy@example.org', subject: 'Earlier', internalDate: Date.now() - 5 * 864e5, rfcMessageId: '<old1@x>' },
      new1: { id: 'new1', threadId: 't-link', fromAddress: 'wendy@example.org', subject: 'Re: A link to us?', internalDate: Date.now() - 864e5, rfcMessageId: '<new1@x>', references: '<first@x>' },
    };
    answer = JSON.stringify({ subject: 'Thank you', draft: 'No need to apologise at all, and thank you for passing it on.' });
    const th = await contactMail.draftContactEmail(await id('wendy@example.org'), 'Thank her warmly and say there is no need to apologise.');
    ok(th && th.thread_id === 't-link' && th.subject === 'Re: A link to us?', 'contact email: in their newest thread, Re: subject');
    ok(/Goes as a reply to their email of \d{4}-\d{2}-\d{2}/.test(th.notes), 'contact email: notes say it is a reply');
    ok(searches.some((q) => /label:"[^"]+\/2 Pipeline" newer_than:21d/.test(q)), 'contact email: only this site\'s Pipeline label, last 21 days');
    ok(contactMail.reSubject('re: Hello') === 're: Hello' && contactMail.reSubject('Hello') === 'Re: Hello', 'contact email: no double Re:');
    await replies.decideReply(th.reply_id, 'send');
    const m = sent[sent.length - 1];
    ok(m && m.threadId === 't-link' && m.headers['In-Reply-To'] === '<new1@x>' && m.headers.References === '<first@x> <new1@x>'
      && !m.headers['Auto-Submitted'], 'contact email: sent in the thread, answering its newest message');
    // Thread gone by the time it is approved: a new email.
    reset();
    tables.Replies.push(pick('Replies', { reply_id: 'out-gone', type: 'outreach', policy_codes: 'contact_email', thread_id: 't-gone',
      to: 'wendy@example.org', status: 'awaiting', subject: 'Re: Old', body: 'Hi Wendy,\n\nThanks again.' }));
    await replies.decideReply('out-gone', 'send');
    const m2 = sent[sent.length - 1];
    ok(m2 && !m2.threadId && !m2.headers['In-Reply-To'], 'contact email: thread gone, sent as a new email');
    // Nothing from them recently: a new email, as before.
    reset();
    inbox = {};
    tables.Contacts.push(contact('wendy@example.org', { name: 'Wendy', status: 'official' }));
    const fresh = await contactMail.draftContactEmail(await id('wendy@example.org'), 'Thank her warmly and say there is no need to apologise.');
    ok(fresh && fresh.thread_id === '' && fresh.subject === 'Thank you', 'contact email: no recent email, new email');
  }

  // Draft email (contactmail): from Jon's brief, to any contact; not on the nudge lists.
  const contactMail = require('./outreach/contactmail');
  reset();
  tables.Contacts.push(contact('sophie@example.org', { name: 'Sophie', organisation: 'Zumba with Sophie', status: 'organiser',
    first_contact: '', last_contact: '', profile_source: 'manual' }));
  const BRIEF = "Tell her Zumba is now on our Regular activities page https://thelenches.org.uk/regulars/ and she'll get the weekly newsletter.";
  answer = JSON.stringify({ subject: 'Zumba is on the Lenches website',
    draft: "Your Tuesday Zumba class is now on our Regular activities page:\n\nhttps://thelenches.org.uk/regulars/\n\nYou'll also get our weekly newsletter." });
  const cm = await contactMail.draftContactEmail(await id('sophie@example.org'), BRIEF);
  const cmRow = tables.Replies[0];
  ok(cm && cmRow.type === 'outreach' && cmRow.status === 'awaiting' && cmRow.policy_codes === 'contact_email' && cmRow.to === 'sophie@example.org', 'contact email: awaiting outreach row');
  ok(cmRow.body.startsWith('Hi Sophie,\n\n') && cmRow.body.endsWith("Lenches website assistant\n\nIf you'd rather we didn't get in touch like this, just say and we won't."), 'contact email: greeting, sign-off, then opt-out');
  ok(cmRow.notes.startsWith('Email you asked for in the panel: Tell her Zumba'), 'contact email: brief in notes');
  const cmIn = JSON.parse(prompts[0].messages[0].content);
  ok(cmIn.brief === BRIEF && cmIn.contact.organisation === 'Zumba with Sophie' && cmIn.links.includes('https://thelenches.org.uk/regulars/'), 'contact email: Claude sees brief, contact, links');
  ok(!JSON.stringify(cmIn).includes('PRIVATE NOTE'), 'contact email: never Jon\'s notes');
  ok(await contactMail.draftContactEmail(await id('sophie@example.org'), BRIEF) === null && tables.Replies.length === 1, 'contact email: one waiting draft per contact');
  // Raw line breaks inside Claude's JSON strings are read; an unreadable answer is retried once.
  reset();
  tables.Contacts.push(contact('sophie@example.org', { name: 'Sophie', status: 'organiser' }));
  let calls = 0;
  answer = () => { calls += 1; return calls === 1 ? 'Sorry, here is my thinking first.' : '{"subject": "Zumba listed", "draft": "Your Zumba class is listed now.\n\nhttps://thelenches.org.uk/regulars/"}'; };
  answer = ((f) => (req) => f(req).replace(/\\n/g, '\n'))(answer);
  const loose = await contactMail.draftContactEmail(await id('sophie@example.org'), BRIEF);
  ok(loose && calls === 2 && loose.body.includes('Your Zumba class is listed now.\n\nhttps://thelenches.org.uk/regulars/'), 'contact email: retry, then raw line breaks read');
  reset();
  tables.Contacts.push(contact('sophie@example.org', { name: 'Sophie', status: 'organiser' }));
  answer = 'no json at all';
  await assert.rejects(contactMail.draftContactEmail(await id('sophie@example.org'), BRIEF), /no usable draft \(stop end_turn, 14 characters\)/);
  reset();
  tables.Contacts.push(contact('sophie@example.org', { name: 'Sophie', organisation: 'Zumba with Sophie', status: 'organiser' }));
  tables.Replies.push(cmRow);
  // It doesn't use up the nudge cap.
  const { weekCount } = await import('../worker/src/admin/outreach.mjs');
  ok(weekCount(tables.Replies, today) === 0, 'contact email: not in the nudge cap');
  // A link Claude invents is refused; a short brief does nothing.
  reset();
  tables.Contacts.push(contact('sophie@example.org', { name: 'Sophie', status: 'organiser' }));
  answer = JSON.stringify({ subject: 'x', draft: 'See https://thelenches.org.uk/made-up/ for your listing, thank you so much.' });
  await assert.rejects(contactMail.draftContactEmail(await id('sophie@example.org'), BRIEF), /failed the checks/);
  ok(tables.Replies.length === 0, 'contact email: invented link refused');
  ok(await contactMail.draftContactEmail(await id('sophie@example.org'), 'hi') === null, 'contact email: short brief refused');
  // Naming the team is fine since 1 Nov; their own address is not.
  answer = JSON.stringify({ subject: 'From owner@thelenches.org.uk', draft: 'Thanks for your Zumba class, it is now listed on the site.' });
  await assert.rejects(contactMail.draftContactEmail(await id('sophie@example.org'), BRIEF), /own address/);
  // Approval emails off (the default): the card is not emailed.
  reset();
  tables.Replies.push(pick('Replies', { reply_id: 'card-1', type: 'outreach', to: 'p@example.org', status: 'awaiting', body: 'Hi P,\n\nHello.' }));
  ok(await sendReplyCard('card-1', { replies_mode: 'live' }) === null && sent.length === 0, 'approval emails off: no card emailed');

  console.log(`All outreach tests passed (${checks} checks).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
