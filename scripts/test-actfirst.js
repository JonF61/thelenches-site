// scripts/test-actfirst.js
// Offline test of "act first" (Jon, 18 Dec 2026: Holly writes a submission's thanks only once
// its items are decided and live): the outcome wording (replies.buildOutcomeBody), which waiting
// thanks are ready (scripts/livenotice/release.js), the live-notice run writing one (page checked,
// Pending marked, no separate "now on the website" email), and scripts/approve's reject writing one
// straight away. Google and the live pages are mocked; no Claude call is made.
// Run: node scripts/test-actfirst.js
'use strict';

const { SITE_REL } = require('../lib/site.js');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

process.env.LIVE_CHECKS = '2';
process.env.LIVE_WAIT_MS = '1';

const g = require('./ingest/google');
let tables = {};
Object.assign(g, {
  readSettings: async () => ({ sources: [], settings: { replies_mode: 'live', reply_max_per_run: '50', reply_max_per_day: '50' } }),
  readTable: async (tab) => {
    if (!tables[tab]) throw new Error(`Unable to parse range: ${tab}`);
    return tables[tab].map((r, i) => ({ ...r, _row: i + 2 }));
  },
  appendRows: async (tab, objs) => { (tables[tab] = tables[tab] || []).push(...objs.map((o) => ({ ...o }))); },
  ensureTab: async (tab) => { if (tables[tab]) return false; tables[tab] = []; return true; },
  ensureColumn: async () => false,
  updateRow: async (tab, row, fields) => { Object.assign(tables[tab][row - 2], fields); },
});

const replies = require('./ingest/replies');
const release = require('./livenotice/release');
const live = require('./livenotice');

let checks = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); checks += 1; };
const URL1 = 'https://thelenches.org.uk/events/#ev-2026-12-20-carols-rous-lench';
const URL2 = 'https://thelenches.org.uk/notices/#hall-closed';

function testWording() {
  const one = replies.buildOutcomeBody({ name: 'Sue', items: [{ title: 'Carols — Rous Lench', event_date: '2026-12-20', policy: [], outcome: 'live', url: URL1 }] });
  const p = one.split('\n\n');
  ok(p[0] === 'Hi Sue,' && p[1] === `Thanks for sending "Carols — Rous Lench", it's now on the website: ${URL1}\nIt'll be in Thursday's newsletter too. If you don't see it straight away, try refreshing the page.`
    && one.endsWith('Lenches website assistant'), 'one item live: link, Thursday\'s newsletter');
  ok(replies.buildOutcomeBody({ items: [{ title: 'Carols', event_date: '2026-12-20', policy: [], outcome: 'live', url: URL1 }], issueLate: true }).includes("in next week's newsletter"),
    'Wednesday evening to Thursday noon: next week\'s newsletter');
  ok(/so it'll go in from Thursday 11 February/.test(replies.buildOutcomeBody({ items: [{ title: 'Fete', event_date: '2027-02-20', policy: ['too_early'], outcome: 'live', url: URL1 }] })),
    'an event far ahead: when it goes in the newsletter');
  const many = replies.buildOutcomeBody({ items: [
    { title: 'Carols', event_date: '2026-12-20', policy: [], outcome: 'live', url: URL1 },
    { title: 'Fete', event_date: '2027-02-20', policy: ['too_early'], outcome: 'live', url: URL2 },
  ] });
  ok(many.includes("they're now on the website:\n- Carols (Sunday 20 December): " + URL1 + '\n- Fete (Saturday 20 February): ' + URL2 + ' (newsletter from Thursday 11 February)')
    && many.includes('apart from those with a later newsletter date beside them'), 'several, one far ahead: marked on its line');
  const mixed = replies.buildOutcomeBody({ items: [
    { title: 'Carols', event_date: '2026-12-20', policy: [], outcome: 'live', url: URL1 },
    { title: 'Raffle', policy: [], outcome: 'rejected' },
    { title: 'Bingo', policy: [], outcome: 'done', listed: 'https://thelenches.org.uk/events/#bingo' },
  ], joined: true });
  ok(mixed.includes(`"Carols", it's now on the website`) && mixed.includes('Sorry, we weren\'t able to use "Raffle" this time.')
    && mixed.includes('We already have "Bingo" on the website: https://thelenches.org.uk/events/#bingo') && mixed.includes("We've also added you"), 'live, not used and already listed together');
  const no = replies.buildOutcomeBody({ items: [{ title: 'Raffle', policy: [], outcome: 'rejected' }], joined: true });
  ok(no.includes('weren\'t able to use "Raffle"') && !no.includes("We've also added you") && !no.includes('guidelines'), 'all turned down: no newsletter line');
  ok(/we don't run classified adverts/.test(replies.buildOutcomeBody({ items: [{ title: 'Sofa', policy: ['classified'], outcome: 'rejected' }] }))
    && !/weren't able to use "Sofa"/.test(replies.buildOutcomeBody({ items: [{ title: 'Sofa', policy: ['classified'], outcome: 'rejected' }] })), 'a classified advert gets its own reason');
  ok(replies.buildOutcomeBody({ items: [{ title: 'Quiz', policy: [], outcome: 'done' }] }).includes('Thanks for sending "Quiz", we\'ve taken care of it.'), 'done already');
}

function testCandidates() {
  const pending = [
    { id: 'w1-1', message_id: 'w1', status: 'approved', title: 'Carols', decided_at: '2026-12-18 09:00' },
    { id: 'w1-2', message_id: 'w1', status: 'rejected', title: 'Raffle', decided_at: '2026-12-18 09:00' },
    { id: 'w2-1', message_id: 'w2', status: 'pending', title: 'Quiz' },
    { id: 'w3-1', message_id: 'w3', status: 'approved', title: 'Old', decided_at: '2026-12-01 09:00' },
  ];
  const acks = ['w1', 'w2', 'w3'].map((m) => ({ reply_id: `${m}-ack`, message_id: m, type: 'ack', status: 'waiting', held: '{"name":"Sue"}' }));
  const published = live.publishedById({ events: [{ id: 'w1-1', date: '2026-12-20', title: 'Carols — Rous Lench' }], notices: [] });
  const list = release.candidates(pending, [...acks, { ...acks[0], reply_id: 'x', status: 'sent' }], published);
  ok(list.length === 2 && list[0].ack.message_id === 'w1' && list[1].ack.message_id === 'w3', 'only waiting thanks with nothing still pending');
  ok(release.needs(list[0]).join() === URL1, 'waits on the approved item\'s place');
  ok(release.readyItems(list[0], new Set(), '2026-12-15 09:00') === null, 'not on the page yet: waits');
  const items = release.readyItems(list[0], new Set([URL1]), '2026-12-15 09:00');
  ok(items.length === 2 && items[0].outcome === 'live' && items[0].url === URL1 && items[0].title === 'Carols — Rous Lench' && items[1].outcome === 'rejected', 'shown: ready');
  const old = release.readyItems(list[1], new Set(), '2026-12-15 09:00');
  ok(old && old[0].outcome === 'done', 'never shown after 3 days: reported as done, not held for ever');
}

async function testRun() {
  const pipeline = { events: [{ id: 'w1-1', date: '2026-12-20', title: 'Carols — Rous Lench' }], notices: [] };
  const fsPipe = path.join(__dirname, '..', SITE_REL, '_data', 'pipeline.json');
  const realRead = fs.readFileSync;
  fs.readFileSync = (f, ...a) => (f === fsPipe ? JSON.stringify(pipeline) : realRead(f, ...a));
  const realSend = replies.sendDueReplies;
  let delivered = 0;
  replies.sendDueReplies = async () => { delivered += 1; return 1; };
  const held = JSON.stringify({ name: 'Sue', personal: 'Lovely to hear from the choir again.', joined: false, unusable: [], outOfScope: false, ackKind: 'personal' });
  const fresh = () => ({
    Pending: [
      { id: 'w1-1', message_id: 'w1', status: 'approved', title: 'Carols', event_date: '2026-12-20', policy_flags: '', decided_at: '2026-12-18 09:00', newsletter_count: '0', live_notified_at: '' },
      { id: 'w1-2', message_id: 'w1', status: 'pending', title: 'Raffle', policy_flags: '', newsletter_count: '0', live_notified_at: '' },
    ],
    Replies: [{ reply_id: 'w1-ack', message_id: 'w1', thread_id: 't1', to: 'sue@example.org', type: 'ack', class: 'submission', status: 'waiting', subject: 'Re: Carols', body: '', notes: '', held }],
  });
  let calls = 0;
  const fetchPage = async () => { calls += 1; return '<div id="ev-2026-12-20-carols-rous-lench"></div>'; };
  try {
    tables = fresh();
    ok(await live.run({ fetchPage }) === 0 && tables.Replies[0].status === 'waiting' && calls === 0, 'one item still to decide: nothing written, no page check');

    // Jon rejects the other item: scripts/approve writes the thanks at once (the approved one is live).
    const approve = require('./approve/index');
    const realFetch = global.fetch;
    global.fetch = async () => ({ ok: true, text: async () => '<div id="ev-2026-12-20-carols-rous-lench"></div>' });
    try { await approve.decideItem('w1-2', 'reject'); } finally { global.fetch = realFetch; }
    const r = tables.Replies[0];
    ok(r.status === 'awaiting' && r.body.startsWith('Hi Sue,') && r.body.includes(`it's now on the website: ${URL1}`)
      && r.body.includes('Lovely to hear from the choir again.') && r.body.includes('weren\'t able to use "Raffle"'), 'written once all is decided, with what happened');
    ok(/Written once everything was decided: 1 live, 1 not used/.test(r.notes), 'note for Jon');
    ok(/^in the thanks /.test(tables.Pending[0].live_notified_at), 'live item marked: no separate "now on the website" email');
    ok(!tables.Replies.some((x) => x.type === 'sorry' || x.type === 'live'), 'no sorry note, no live email');
    ok(tables['Reply feedback'] && tables['Reply feedback'].some((f) => f.reply_id === 'w1-ack' && f.class === 'personal' && f.draft === r.body), 'logged in Reply feedback as written');
    ok(await live.run({ fetchPage }) === 0 && tables.Replies.length === 1, 'never twice');
    ok(delivered === 0, 'waits for Jon outside holiday mode');

    // After a build: the item shows on its page, the run writes it.
    tables = fresh();
    tables.Pending[1].status = 'done';
    let n = 0;
    const lagging = async () => { n += 1; return n < 2 ? '<div>old</div>' : '<div id="ev-2026-12-20-carols-rous-lench"></div>'; };
    ok(await live.run({ fetchPage: lagging }) === 1 && n === 2 && tables.Replies[0].status === 'awaiting'
      && tables.Replies[0].body.includes('we\'ve taken care of it'), 'live run: waits for the page, then writes it');
  } finally {
    fs.readFileSync = realRead;
    replies.sendDueReplies = realSend;
  }
}

(async () => {
  testWording();
  testCandidates();
  await testRun();
  console.log(`All act-first tests passed (${checks} checks).`);
})().catch((err) => { console.error(err); process.exit(1); });
