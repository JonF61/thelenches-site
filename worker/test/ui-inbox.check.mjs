// worker/test/ui-inbox.check.mjs
// Browser check of the one Inbox (18 Dec 2026, Jon: Submissions and Replies merged): one card per
// email with its items (step 1) and Holly's reply (step 2); a thanks still to be written says so;
// a question shows its reply alone, a feed item its item alone; emails whose items are all decided
// wait under "Waiting to go live"; Approve on an item and on a reply post the usual actions.
// Run: node worker/test/ui-inbox.check.mjs   (SHOTS=<dir> saves screenshots)
import http from 'node:http';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { CLIENT_JS } from '../src/admin/ui/client.js';
import { CLIENT_CSS } from '../src/admin/ui/css.js';
import { openScreen } from './ui-nav.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  console.log('ui-inbox: Playwright not installed here, skipped');
  process.exit(0);
}
const SHOTS = process.env.SHOTS || '';

const HEADERS = ['id', 'status', 'received', 'category', 'title', 'summary', 'event_date', 'event_time', 'village', 'source', 'message_id', 'gmail_link',
  'policy_flags', 'urgent', 'people_ok', 'from'];
const item = (o) => ({ status: 'pending', category: 'event', policy_flags: '', urgent: '', source: 'email', ...o });
const state = () => ({
  email: 'admin@example.org', sheetId: 'sheet', gids: {}, holiday: { value: 'FALSE', on: false }, newsletter: null,
  health: [], watchdog: { open: false }, googleAccount: 'sa@example.iam.gserviceaccount.com',
  pending: { headers: HEADERS, rows: [
    item({ _row: 2, id: 'aaa111-1', received: '2026-12-18 09:12', title: 'Carols by candlelight — St Peter\'s, Rous Lench', event_date: '2026-12-21', event_time: '6pm',
      village: 'Rous Lench', summary: 'Carols by candlelight from 6pm, with mince pies afterwards. All welcome.', message_id: 'aaa111', from: 'Sue Smith <sue@example.org>',
      gmail_link: 'https://mail.google.com/mail/u/0/#search/rfc822msgid:x', urgent: 'TRUE' }),
    item({ _row: 3, id: 'aaa111-2', received: '2026-12-18 09:12', category: 'notice', title: 'Christmas raffle tickets on sale', summary: 'Raffle tickets are on sale after the service.',
      message_id: 'aaa111', from: 'Sue Smith <sue@example.org>', gmail_link: 'https://mail.google.com/mail/u/0/#search/rfc822msgid:x' }),
    item({ _row: 4, id: 'rss:road9', received: '2026-12-18 07:00', category: 'notice', title: 'A435 overnight closure', summary: 'The A435 is closed overnight for resurfacing.',
      source: 'Worcestershire County Council', message_id: 'rss:road9', gmail_link: 'https://www.worcestershire.gov.uk/news/a435' }),
  ] },
  replies: { headers: [], rows: [
    { _row: 5, reply_id: 'bbb222-answer', message_id: 'bbb222', to: 'tom@example.org', subject: 'Re: Bins over Christmas', type: 'answer', status: 'awaiting',
      body: 'Hi Tom,\n\nYes, the bins are collected as usual on Boxing Day.\n\nBest wishes,\nHolly\nLenches website assistant', created_at: '2026-12-18 08:00' },
  ] },
  waiting: [
    { reply_id: 'aaa111-ack', message_id: 'aaa111', to: 'sue@example.org', subject: 'Re: Carol concert', created_at: '2026-12-18 09:12' },
    { reply_id: 'ccc333-ack', message_id: 'ccc333', to: 'ann@example.org', subject: 'Re: Quiz night', created_at: '2026-12-17 10:00' },
  ],
  owed: [], photos: { headers: [], rows: [] }, photoFolders: [], photosRoot: 'r', today: '2026-12-18', toDelete: [], sent: [],
});

const posts = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (body, type = 'application/json') => { res.writeHead(200, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (url.pathname === '/admin') return send('<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/admin/app.css"><script src="/admin/app.js" defer></script></head><body><div id="app"></div></body></html>', 'text/html');
  if (url.pathname === '/admin/app.js') return send(CLIENT_JS, 'text/javascript');
  if (url.pathname === '/admin/app.css') return send(CLIENT_CSS, 'text/css');
  if (url.pathname === '/admin/api/session') return send({ email: 'admin@example.org', csrf: 'c' });
  if (url.pathname === '/admin/api/state') return send(state());
  if (url.pathname === '/admin/api/mail-text') {
    return send(url.searchParams.get('m') === 'aaa111'
      ? { from: 'Sue Smith <sue@example.org>', date: '18 Dec, 09:12', text: 'Hello, could you put our carol concert on the website? It\'s at St Peter\'s, Rous Lench on Sunday 21 December at 6pm, with mince pies afterwards. All welcome.\n\nWe\'re also selling raffle tickets after the service.\n\nThanks, Sue' }
      : { from: 'Tom <tom@example.org>', date: '18 Dec, 08:00', text: 'Do you know if the bins are still being collected on Boxing Day?' });
  }
  if (req.method !== 'POST') return send({});
  let body = '';
  for await (const ch of req) body += ch;
  posts.push({ path: url.pathname, ...(body ? JSON.parse(body) : {}) });
  return send({ ok: true, message: 'Done' });
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;

const browser = await chromium.launch();
try {
  for (const [name, viewport] of [['desktop', { width: 1280, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
    posts.length = 0;
    const page = await browser.newPage({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
    page.on('dialog', (d) => d.accept());
    await page.goto(`${base}/admin`);
    // The menu's Inbox count: three entries (the email, the question, the feed item).
    await page.locator('nav.side button', { hasText: /^Inbox\s*3/ }).first().waitFor({ state: 'attached' });
    await openScreen(page, 'Inbox');
    const tabs = await page.locator('.group-tabs button').allInnerTexts();
    assert.deepEqual(tabs.map((t) => t.replace(/\s*(\d+|!)$/, '').trim()), ['Inbox', 'Suggestions'], `${name}: Inbox and Suggestions tabs`);
    const list = page.locator('.list');
    await list.getByText('Carols by candlelight').first().waitFor();
    const cards = page.locator(name === 'desktop' ? '.list > .card[role=button]' : '.list > .card');
    assert.equal(await cards.count(), 3, `${name}: one entry per email or feed item`);
    assert.match(await cards.nth(0).innerText(), /Carols by candlelight/, `${name}: urgent first`);
    const conv = name === 'desktop' ? page.locator('.detail .card.conv') : cards.nth(0);
    const text = await conv.innerText();
    assert.match(text, /THEIR EMAIL[\s\S]*could you put our carol concert[\s\S]*What goes on the website[\s\S]*Carols by candlelight[\s\S]*Christmas raffle tickets[\s\S]*Holly's reply[\s\S]*Holly writes her reply once everything above is decided and live/i,
      `${name}: their email, both items, then the reply to come`);
    if (SHOTS) {
      await page.screenshot({ path: path.join(SHOTS, `inbox-${name}.png`), fullPage: name !== 'desktop' });
      if (name === 'desktop') await conv.screenshot({ path: path.join(SHOTS, `inbox-email-card-${name}.png`) });
    }
    // Approve the first item: the usual pending action.
    await conv.locator('.step .card').first().getByRole('button', { name: 'Approve', exact: true }).click();
    await page.locator('.toast').first().waitFor();
    assert.deepEqual(posts.filter((p) => p.path === '/admin/api/action').map((p) => [p.kind, p.id, p.action]), [['pending', 'aaa111-1', 'approve']], `${name}: item approved`);

    // The question: Holly's reply on its own.
    const q = name === 'desktop' ? page.locator('.list > .card', { hasText: 'Re: Bins over Christmas' }) : page.locator('.list > .card', { hasText: 'Re: Bins over Christmas' });
    if (name === 'desktop') await q.click();
    const qbox = name === 'desktop' ? page.locator('.detail .card').first() : q;
    await qbox.getByText('collected as usual on Boxing Day').waitFor();
    assert.equal(await qbox.locator('.step').count(), 0, `${name}: a question has no steps`);
    if (SHOTS && name === 'desktop') await page.screenshot({ path: path.join(SHOTS, `inbox-question-${name}.png`) });
    // The feed item: nobody to reply to.
    const f = page.locator('.list > .card', { hasText: 'A435 overnight closure' });
    if (name === 'desktop') await f.click();
    const fbox = name === 'desktop' ? page.locator('.detail .card.conv') : f;
    assert.match(await fbox.innerText(), /From a website feed: nobody to reply to/, `${name}: feed item`);
    // Waiting to go live: folded, one email.
    const later = page.locator('details', { hasText: 'Waiting to go live (1)' });
    await later.locator('summary').click();
    assert.match(await later.innerText(), /Re: Quiz night[\s\S]*To ann@example\.org/, `${name}: waiting to go live`);
    await page.close();
  }
  console.log('ui-inbox: all checks passed (desktop and phone)');
} finally {
  await browser.close();
  server.close();
}
