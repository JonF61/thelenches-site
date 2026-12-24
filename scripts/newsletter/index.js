// scripts/newsletter/index.js
// Builds the weekly issue "The Lenches Newsletter" and sends ONLY:
//   - a test copy, exactly as subscribers would see it, to Settings test_to
//   - a preview copy (banner with signed Send / Rebuild / Approve / Reject buttons, then
//     the issue) to Settings preview_to
// Nothing goes to subscribers from this script; the Send button runs send.js.
// Env: GOOGLE_SA_KEY, SHEET_ID, GMAIL_USER, APPROVAL_SIGNING_KEY, WORKER_URL; optional
// ISSUE_DATE (YYYY-MM-DD, default the coming Thursday, UK time) and SHADOW ("true" marks
// the issue "shadow", which counts like "sent" for the appearance limits).
// Deadline: Pending items received after Wednesday 18:00 UK are held for next week,
// unless this run came from the Rebuild button (client_payload.rebuild), which lets
// late items in deliberately.
// Frozen content: the selected issue is saved (deflated JSON, base64) in the Issues
// "snapshot" column. send.js sends exactly that, so nothing ingested, published or
// edited after the build changes the issue; only a Rebuild does.
// Issues tab: one row per issue; a rebuild of the same issue updates its row.
// Admin panel (client_payload.step): "build" rebuilds and saves the snapshot (status built)
// but sends nothing; "preview" builds nothing and sends only the preview (with its Send
// button) of the issue exactly as last built, to preview_to, then marks it tested.
'use strict';

const { SITE_REL, siteConfig, shortName } = require('../../lib/site.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const g = require('../ingest/google');
const { select, deadlineFor } = require('./select');
const { loadWhatson } = require('../../lib/whatson');
const { render, wrapPreview } = require('./render');
const { personalise, forPreview } = require('./unsub');
const { buttons } = require('./actions');
const { sharedPending } = require('./shared');

const TZ = 'Europe/London';
const ROOT = path.join(__dirname, '..', '..');
// The site's address and sending address (site.json; Harvington stage 5a).
const SITE = String(siteConfig().url || 'https://thelenches.org.uk').replace(/\/+$/, '');
const FROM = String(siteConfig().email || 'website@thelenches.org.uk');
const SNAPSHOT_MAX = 45000; // a Sheets cell holds 50,000 characters
// Hard limits: a Sheet edit can never point a test or preview at anyone else.
// The one test address, as its SHA-256: this repo is public, so the address itself is only in the
// Sheet (Settings test_to). To change it: printf %s new@address | sha256sum
const TEST_ALLOWED_SHA256 = 'cc6054ff611f54131f52f7f6c0e977a81864cbbec11eddad7fc9ab7cde63f442';
// The team inbox only (repo secret GMAIL_USER, so the address isn't in the public repo or logs).
const PREVIEW_ALLOWED = [String(process.env.GMAIL_USER || '').trim().toLowerCase()].filter(Boolean);

const str = (v) => String(v ?? '').trim();
const londonDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ms);

function comingThursday(today) {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((4 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
}

// A site's optional data file (cartoons, Where in…?, On this day, bins…): null when that site has
// none (Harvington stage 5a), so its section is simply left out.
function readJson(rel) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// client_payload of the repository_dispatch that started this run ({} otherwise).
function dispatchPayload() {
  try {
    const ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    return (ev && ev.client_payload) || {};
  } catch {
    return {};
  }
}

// Absolute URL of the JPEG copy publish.js makes, or '' if it isn't in the repo yet
// (the item then goes out text only).
function jpegFor(webpUrl) {
  const rel = webpUrl.replace(/\.webp$/, '.jpg');
  // This site's copy, or a shared item's picture from another site (copied into this build).
  return require('../../lib/whatson').imageFile(rel) ? `${SITE}${rel}` : '';
}

function testRecipient(value) {
  const addr = str(value).toLowerCase();
  if (crypto.createHash('sha256').update(addr).digest('hex') !== TEST_ALLOWED_SHA256) {
    throw new Error('Settings test_to is blank or not the allowed test address (scripts/newsletter/index.js TEST_ALLOWED_SHA256)');
  }
  return addr;
}

function recipient(value, allowed, name) {
  const addr = str(value || allowed[0]).toLowerCase();
  if (!allowed.includes(addr)) throw new Error(`${name} "${addr}" is not allowed (allowed: ${allowed.join(', ')})`);
  return addr;
}

// Same guard as replies.js: website@ must be a Send-mail-as address, and Gmail
// must not have rewritten the From on the sent message.
async function assertSendAs() {
  const allowed = await g.sendAsAddresses();
  if (!allowed.includes(FROM)) throw new Error(`${FROM} is not a "Send mail as" address on ${process.env.GMAIL_USER}; nothing sent`);
}

async function sendChecked(opts) {
  const id = await g.sendMail({ ...opts, from: FROM });
  const check = await g.getMessage(id);
  if (check.fromAddress !== FROM) throw new Error(`Gmail rewrote From to ${check.fromAddress} (message ${id}): stopping`);
  return id;
}

// Throws if the issue has been sent or is sending. Builds and sends have separate queues, so this
// is read again just before each write that would replace the issue or its status (22 Dec 2026).
async function stopIfSent(issueDate) {
  const rows = (await g.readTable('Issues')).filter((r) => str(r.issue_id) === issueDate);
  if (rows.some((r) => ['sent', 'sending'].includes(str(r.status).toLowerCase()))) {
    throw Object.assign(new Error(`Issue ${issueDate} has already been sent (or is sending); not rebuilding`), { sent: true });
  }
}

async function main() {
  const today = londonDate(Date.now());
  const issueDate = str(process.env.ISSUE_DATE) || comingThursday(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate)) throw new Error(`ISSUE_DATE must be YYYY-MM-DD, got "${issueDate}"`);
  const shadow = /^true$/i.test(str(process.env.SHADOW));
  const payload = dispatchPayload();
  const step = str(payload.step);
  if (step && !['build', 'preview'].includes(step)) throw new Error(`Unknown step "${step}"`);
  if (step === 'preview') return previewOnly(issueDate);
  const rebuild = payload.rebuild === true;
  const cutoff = rebuild ? '' : deadlineFor(issueDate);

  const [{ sources, settings }, pending, issues, subscribers, dns] = await Promise.all([
    g.readSettings(), g.readTable('Pending'), g.readTable('Issues'),
    g.readTable('Subscribers'), g.readTable('Do Not Send'),
  ]);
  const testTo = testRecipient(settings.test_to);
  const previewTo = recipient(settings.preview_to, PREVIEW_ALLOWED, 'preview_to');

  const existing = issues.filter((r) => str(r.issue_id) === issueDate);
  if (existing.some((r) => ['sent', 'sending'].includes(str(r.status).toLowerCase()))) {
    throw new Error(`Issue ${issueDate} has already been sent (or is sending); not rebuilding`);
  }

  const shared = await sharedPending(g, pending);
  const missingNote = shared.missing.length ? `items from the ${shared.missing.map(shortName).join(' and ')} Sheet are missing (it could not be read): Rebuild to include them` : '';
  const model = select({
    issueDate, pending: shared, issues, settings, sources, jpegFor, cutoff,
    whatson: loadWhatson(),
    bins: readJson(`${SITE_REL}/_data/bins.json`),
    siteupdates: readJson(`${SITE_REL}/_data/siteupdates.json`),
    onthisday: readJson(`${SITE_REL}/_data/onthisday.json`), cartoons: readJson(`${SITE_REL}/_data/cartoons.json`), features: readJson(`${SITE_REL}/_data/newsletterfeature.json`),
    planning: readJson(`${SITE_REL}/_data/planning.json`),
    photos: require('../../lib/photolibrary').eventPhotos(),
  });
  const issue = render(model);
  console.log(`Issue ${issueDate}: ${model.keys.length} items (${model.events.length} events, `
    + `${model.notices.length} notices, ${model.roads.length} roads, ${model.elsewhere.length} elsewhere, ${(model.siteUpdates || []).length} site updates${model.onThisDay ? ', on this day' : ''}), `
    + `${model.imageKeys.length} images, hash ${issue.hash.slice(0, 12)}${model.holiday ? ', holiday mode' : ''}.`);
  console.log(cutoff
    ? `Deadline ${cutoff} UK: ${model.held} late item(s) held for next week (Rebuild lets them in).`
    : 'Rebuild: no deadline cutoff, late items included.');
  if (model.empty) console.warn('Warning: the issue is empty.');

  const snapshot = zlib.deflateSync(Buffer.from(JSON.stringify(model), 'utf8'), { level: 9 }).toString('base64');
  if (snapshot.length > SNAPSHOT_MAX) throw new Error(`Content snapshot is ${snapshot.length} characters, over the ${SNAPSHOT_MAX} limit for one Sheet cell`);
  const cutoffNote = cutoff ? `deadline ${cutoff}${model.held ? `, ${model.held} held` : ''}` : 'rebuild: no deadline';

  const fields = {
    issue_id: issueDate,
    issue_date: issueDate,
    kind: 'weekly',
    status: 'built',
    content_hash: issue.hash,
    item_keys: model.keys.join(' '),
    image_keys: model.imageKeys.join(' '),
    item_count: model.keys.length,
    subject: issue.subject,
    built_at: new Date().toISOString(),
    tested_at: '',
    snapshot,
    notes: [model.holiday ? 'holiday mode' : '', model.empty ? 'EMPTY' : '', missingNote, cutoffNote].filter(Boolean).join('; '),
  };
  await stopIfSent(issueDate); // building took a while: a send may have started since
  if (existing.length) {
    await g.updateRow('Issues', existing[existing.length - 1]._row, fields);
  } else {
    await g.appendRows('Issues', [fields]);
  }
  // Read back: the row must exist and hold the snapshot (updateRow skips unknown headers).
  const again = (await g.readTable('Issues')).filter((r) => str(r.issue_id) === issueDate);
  if (!again.length) throw new Error('Issues row not found after writing: check the Issues tab headers');
  const written = again[again.length - 1];
  const rowNumber = written._row;
  if (str(written.snapshot) !== snapshot) {
    await g.updateRow('Issues', rowNumber, { status: 'failed', notes: 'failed: snapshot not saved (Issues needs a "snapshot" header)' });
    throw new Error('Content snapshot was not saved: add the header "snapshot" to the Issues tab (column Q)');
  }

  if (step === 'build') {
    await g.updateRow('Issues', rowNumber, { notes: [fields.notes, 'panel rebuild: nothing sent'].join('; ') });
    console.log(`Issues row ${rowNumber}: built. Nothing sent (use Test send in the admin panel for the preview).`);
    return;
  }

  try {
    await assertSendAs();
    const fromName = g.fromNameFor(settings);
    const test = personalise(issue, testTo);
    await sendChecked({
      to: testTo, subject: issue.subject, html: test.html, text: test.text, fromName,
      headers: { ...test.headers, 'Auto-Submitted': 'auto-generated', Precedence: 'bulk' },
    });
    console.log('Test copy sent.');

    const status = shadow ? 'shadow' : 'tested';
    const actions = buttons({ issueDate, hash: issue.hash, settings, subscribers, dns, pending });
    // Approval or publish runs still going after waitruns.js gave up: preview banner only.
    const warning = [str(process.env.BUILD_WAIT_NOTE), missingNote && `Warning: ${missingNote}.`].filter(Boolean).join(' ');
    const preview = wrapPreview(forPreview(issue), { testTo, status, warning, ...actions });
    await sendChecked({
      to: previewTo, subject: preview.subject, html: preview.html, text: preview.text, fromName,
      headers: { 'Auto-Submitted': 'auto-generated' },
    });
    console.log(`Preview sent to ${previewTo}${actions.send ? ` (button: ${actions.send.label})` : ' (no Send button)'}.`);

    await stopIfSent(issueDate);
    await g.updateRow('Issues', rowNumber, {
      status,
      tested_at: new Date().toISOString(),
      notes: [fields.notes, `test ${testTo}`, `preview ${previewTo}`].filter(Boolean).join('; '),
    });
    console.log(`Issues row ${rowNumber}: ${status}.`);
  } catch (err) {
    if (err.sent) throw err; // never write over a send
    await g.updateRow('Issues', rowNumber, {
      status: 'failed',
      notes: `failed: ${String((err && err.message) || err)}`.slice(0, 300),
    });
    throw err;
  }
}

// The admin panel's Test send: the preview of the issue exactly as built (its snapshot,
// which must still render to the saved hash), to preview_to only. Nothing is rebuilt and
// nothing goes to test_to or any subscriber.
async function previewOnly(issueDate) {
  const [{ settings }, pending, issues, subscribers, dns] = await Promise.all([
    g.readSettings(), g.readTable('Pending'), g.readTable('Issues'),
    g.readTable('Subscribers'), g.readTable('Do Not Send'),
  ]);
  const previewTo = recipient(settings.preview_to, PREVIEW_ALLOWED, 'preview_to');
  const row = issues.filter((r) => str(r.issue_id) === issueDate).pop();
  if (!row) throw new Error(`No Issues row for ${issueDate}: Rebuild first`);
  const status = str(row.status).toLowerCase();
  if (!['built', 'tested', 'shadow'].includes(status)) throw new Error(`Issue ${issueDate} is "${status || 'blank'}": Test send needs built, tested or shadow`);
  const model = JSON.parse(zlib.inflateSync(Buffer.from(str(row.snapshot), 'base64')).toString('utf8'));
  if (!model || model.issueDate !== issueDate) throw new Error('The Issues snapshot is for a different issue: Rebuild first');
  const issue = render(model);
  if (issue.hash !== str(row.content_hash)) throw new Error('The snapshot no longer renders to the built copy (the newsletter code changed): Rebuild first');

  await assertSendAs();
  const next = status === 'shadow' ? 'shadow' : 'tested';
  const actions = buttons({ issueDate, hash: issue.hash, settings, subscribers, dns, pending });
  const preview = wrapPreview(forPreview(issue), { testTo: '', status: next, warning: str(process.env.BUILD_WAIT_NOTE), ...actions });
  await sendChecked({
    to: previewTo, subject: preview.subject, html: preview.html, text: preview.text, fromName: g.fromNameFor(settings),
    headers: { 'Auto-Submitted': 'auto-generated' },
  });
  console.log(`Preview sent to ${previewTo}${actions.send ? ` (button: ${actions.send.label})` : ' (no Send button)'}; no test copy.`);
  await stopIfSent(issueDate);
  await g.updateRow('Issues', row._row, {
    status: next,
    tested_at: new Date().toISOString(),
    notes: [str(row.notes), `panel test send: preview ${previewTo}`].filter(Boolean).join('; ').slice(-500),
  });
  console.log(`Issues row ${row._row}: ${next}.`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = { testRecipient, stopIfSent };
