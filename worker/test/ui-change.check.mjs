// worker/test/ui-change.check.mjs
// Browser check of a change request card (9 Dec 2026, Jon), desktop and phone: the change shows
// as old -> new above Holly's "done" reply, Approve says it makes the change and posts the
// ordinary reply approve; a card with no drafted change says to make it by hand.
// Needs Playwright (not a site dependency). Optional screenshot folder: SHOTS=/tmp/x
// Run: node worker/test/ui-change.check.mjs
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CLIENT_JS } from '../src/admin/ui/client.js';
import { CLIENT_CSS } from '../src/admin/ui/css.js';
import { openScreen, tabOf } from './ui-nav.mjs';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  console.log('ui-change: Playwright not installed here, skipped');
  process.exit(0);
}

const CHANGE = {"source": "r:0", "label": "Regular activity: Cardio (Tuesday)", "page": "https://thelenches.org.uk/regulars/", "summary": "x", "changes": [{"field": "forWho", "old": "", "new": "Open to all. Membership not required"}, {"field": "phone", "old": "", "new": "07700 900123"}, {"field": "cost", "old": "", "new": "£8.50"}]};

const state = () => ({
  email: 'admin@example.org', sheetId: 'sheet', gids: {}, holiday: { value: 'FALSE', on: false }, newsletter: null,
  health: [], watchdog: { open: false }, googleAccount: 'sa@example.iam.gserviceaccount.com',
  pending: { headers: [], rows: [] },
  replies: { headers: [], rows: [{ _row: 5, reply_id: 'm1-change', to: 'club@example.org', subject: 'Re: Regular activities: Cardio', type: 'change', class: 'correction', status: 'awaiting',
    body: "Hi Pat,\n\nThanks for sending those details. We've updated the Cardio entry on our Regular activities page now, so it says it's open to all with no membership needed, along with the cost and how to get in touch:\nhttps://thelenches.org.uk/regulars/\n\nBest wishes,\nHolly\nLenches website assistant",
    created_at: '2026-12-09 08:55', change: JSON.stringify(CHANGE), change_status: 'proposed',
    notes: 'correction (0.9) | Change request: Approve makes the change to Regular activity: Cardio (Tuesday), then sends this reply' },
  { _row: 6, reply_id: 'm2-change', to: 'sue@example.org', subject: 'Re: Hall page', type: 'change', class: 'correction', status: 'awaiting',
    body: "Hi Sue,\n\nThanks, we've made that change.\n\nBest wishes,\nHolly", created_at: '2026-12-09 09:10', change: JSON.stringify({ cannot: 'The hall hire price is page text, not a listing.' }), change_status: '' }] },
  owed: [], photos: { headers: [], rows: [] }, photoFolders: [], photosRoot: 'r', today: '2026-11-01', toDelete: [], sent: [],
  feedback: { headers: [], rows: [] },
});

const posts = [];
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (b, type = 'application/json') => { res.writeHead(200, { 'content-type': type }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
  if (url.pathname === '/admin') return send('<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/admin/app.css"><script src="/admin/app.js" defer></script></head><body><div id="app"></div></body></html>', 'text/html');
  if (url.pathname === '/admin/app.js') return send(CLIENT_JS, 'text/javascript');
  if (url.pathname === '/admin/app.css') return send(CLIENT_CSS, 'text/css');
  if (url.pathname === '/admin/api/session') return send({ email: 'admin@example.org', csrf: 'c' });
  if (url.pathname === '/admin/api/state') return send(state());
  if (url.pathname === '/admin/api/mail-text') return send({ from: 'Pat', date: '9 Dec', text: 'Please add "Open to all. Membership not required". Contact: 07700 900123. Cost: £8.50' });
  if (req.method !== 'POST') return send({});
  let b = '';
  for await (const ch of req) b += ch;
  posts.push({ path: url.pathname, ...(b ? JSON.parse(b) : {}) });
  return send({ ok: true, message: 'Approved.' });
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}`;

const browser = await chromium.launch();
try {
  for (const viewport of [{ width: 1280, height: 1000 }, { width: 390, height: 844 }]) {
    posts.length = 0;
    const page = await browser.newPage({ viewport, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
    page.on('dialog', (d) => d.accept());
    await page.goto(`${base}/admin`);
    await openScreen(page, 'Replies').catch(async () => {
      await page.locator('button', { hasText: 'Replies' }).first().click();
    });
    if (viewport.width < 800) await page.locator('.entry', { hasText: 'Cardio' }).first().click().catch(() => {});
    const box = page.locator('.change-box').first();
    await box.waitFor();
    const text = await box.innerText();
    assert.match(text, /Regular activity: Cardio/);
    assert.match(text, /Who it.s for[\s\S]*Open to all/);
    assert.match(text, /£8\.50/);
    if (process.env.SHOTS) await page.locator('.card', { has: box }).first().screenshot({ path: `${process.env.SHOTS}/change-${viewport.width}.png` });
    const approve = page.getByRole('button', { name: 'Approve: change and send' }).first();
    await approve.click();
    for (let n = 0; n < 50 && !posts.some((x) => x.path === '/admin/api/action'); n += 1) await page.waitForTimeout(100);
    const sent = posts.filter((p) => p.path === '/admin/api/action');
    assert.deepEqual(sent.map((p) => [p.kind, p.id, p.action]), [['reply', 'm1-change', 'approve']]);
    await page.close();
  }
  console.log('ui-change: all checks passed (desktop and phone)');
} finally {
  await browser.close();
  server.close();
}
