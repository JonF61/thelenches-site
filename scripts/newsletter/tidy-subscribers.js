// scripts/newsletter/tidy-subscribers.js
// Deletes every Subscribers row whose address is on Do Not Send, which is untouched, so they stay
// off the newsletter. Safe to re-run. Run after each unsubscribe by the `tidy` job of
// unsubscribe.yml and ingest.yml (TIDY_QUIET: Holly has already emailed Jon about that person),
// and by unsubscribe.yml's manual run (14 Nov), which emails Jon the list. The only code that
// deletes Subscribers rows, and those jobs share one queue per site, because rows are deleted by
// number (22 Dec 2026). Logs counts only (the Actions logs are public).
// Env: GOOGLE_SA_KEY, SHEET_ID, GMAIL_USER, TIDY_QUIET.
'use strict';

const { siteConfig } = require('../../lib/site');

const g = require('../ingest/google');
const { planTidy } = require('../ingest/subscriptions');

const lc = (v) => String(v ?? '').trim().toLowerCase();

function tidyEmail(emails) {
  const text = [
    'Hi Jon,', '',
    `I've deleted ${emails.length} row${emails.length === 1 ? '' : 's'} from the Subscribers tab for people who had already unsubscribed (they're all on Do Not Send, which keeps them off the newsletter):`, '',
    ...emails.map((e) => `- ${e}`), '',
    'Best wishes,', ...String(siteConfig().hollySignoff || 'Holly / Lenches website assistant').split(' / '), '',
  ].join('\n');
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const html = text.trim().split('\n\n').map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n');
  return { subject: `Subscribers tidied: ${emails.length} unsubscribed ${emails.length === 1 ? 'person' : 'people'} removed`, text, html };
}

async function main() {
  const [subscribers, dns] = await Promise.all([g.readTable('Subscribers'), g.readTable('Do Not Send')]);
  if (!subscribers.some((r) => 'email' in r)) throw new Error('Subscribers has no "email" header');
  const rows = planTidy(subscribers, dns);
  if (!rows.length) { console.log('No Subscribers rows are on Do Not Send. Nothing to do.'); return; }
  const deleted = await g.deleteRows('Subscribers', rows.map((r) => r._row));
  console.log(`Deleted ${deleted} Subscribers row(s) on Do Not Send.`);
  if (/^true$/i.test(process.env.TIDY_QUIET || '')) return;
  const emails = [...new Set(rows.map((r) => lc(r.email)))];
  const { settings } = await g.readSettings();
  await g.sendMail({ to: process.env.ALERT_TO || process.env.GMAIL_USER, ...tidyEmail(emails), fromName: g.fromNameFor(settings) });
  console.log('Holly emailed Jon the list.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal:', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = { tidyEmail };
