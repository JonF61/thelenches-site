// scripts/newsletter/render.js
// Turns an issue model (select.js) into subject, HTML and plain text. Pure and
// deterministic: no clock, no randomness; the content hash covers all three.
// Layout: the mock-up agreed 2 Oct 2026. 600px table, inline CSS, site palette
// (src/style.css :root), JPEG images hosted on the site.
// The footer's unsubscribe link is UNSUB_MARK in the hashed content; unsub.js swaps in
// each recipient's own link at send time (step 5b part 3).
'use strict';

const crypto = require('crypto');
const { anchorUrl, eventPageUrl, calendarUrl, googleCalendarLink, isCancelled } = require('../../lib/anchors');
const { siteConfig } = require('../../lib/site');
const { roadKind } = require('../../lib/roads');
const { mapUrl, daysLeftText } = require('../../lib/planning');

// The site's own name, address, contributions address and colours (site.json; Harvington stage 5a,
// 16 Nov 2026). The Lenches' issue is unchanged: these are its old fixed values.
const CFG = siteConfig();
// Event titles link to their own pages on a site with "eventPages" (SEO step 1, 26 Nov 2026).
const EVENT_PAGES = CFG.eventPages === true;
const SITE = String(CFG.url || 'https://thelenches.org.uk').replace(/\/+$/, '');
const DOMAIN = String(CFG.domain || 'thelenches.org.uk');
const NAME = String(CFG.newsletterName || 'The Lenches Newsletter');
const TAGLINE = String(CFG.newsletterTagline || '');
const AREA = String(CFG.areaName || 'the Lenches');
const UNSUB_MARK = '%%UNSUBSCRIBE_URL%%';
const LINKS = {
  site: `${SITE}/`,
  privacy: `${SITE}/privacy/`,
  bins: `${SITE}/bins/`,
  submit: String(CFG.email || 'website@thelenches.org.uk'),
};
// The Website update paragraph: each entry's text, joined with spaces.
// Website update texts, one per entry (each its own paragraph; Jon, 3 Nov: the joined block was too dense).
const siteTexts = (site) => site.map((u) => String(u.text || '').trim()).filter(Boolean);
// Since 25 Nov (model siteUpdateLinks): each entry ends with a link to its own page, shown as the
// address without https:// or a trailing slash. Older snapshots: one home-page link after the last.
const siteEntries = (site) => site.filter((u) => String(u.text || '').trim());
const shortUrl = (url) => String(url).replace(/^https?:\/\//, '').replace(/\/$/, '');

// Regular activities, grouped by day since 30 Oct (Jon): [{ day, items }] in list order (lib/whatson.js
// sorts Monday first, then by time), each line "What · 7pm (1st of the month) · where"; site-relative
// links made absolute.
const regularTime = (r) => [r.time, r.frequency ? `(${r.frequency})` : ''].filter(Boolean).join(' ');
function regularDays(regs) {
  const out = [];
  for (const r of regs) {
    const last = out[out.length - 1];
    if (last && last.day === r.day) last.items.push(r);
    else out.push({ day: r.day, items: [r] });
  }
  return out;
}
const REGULARS_MORE = 'Who runs them, costs, contacts and flyers are on our';
// Since 11 Nov (Jon): an intro, a button to the page and only the recently listed entries.
const REGULARS_INTRO = `Classes, clubs and groups that meet every week or month in and around ${AREA}: when and where, who runs them, costs and contacts.`;
const REGULARS_BUTTON = (n) => `See all ${n} regular activities`;
const FRESH_LABEL = { new: 'New activity', listed: 'Newly listed' };
// New activities first, then newly listed; each "What · Day time (frequency) · where".
const freshRegulars = (regs) => (Array.isArray(regs) ? ['new', 'listed'].flatMap((k) => regs.filter((r) => (r.fresh || 'listed') === k)) : []);
const freshWhen = (r) => [r.day, regularTime(r)].filter(Boolean).join(' ');
const siteUrl = (u) => (/^\//.test(String(u || '')) ? `${SITE}${u}` : String(u || ''));

// The site palette (src/style.css :root); a site.json palette's vars override it, as on the site.
const PALETTE = (CFG.palette && CFG.palette.vars) || {};
const C = {
  green: '#3F5233', greenDark: '#2E3D26', greenLight: '#EFE7D3', ink: '#2E2A1F',
  muted: '#5B5240', accentText: '#9A5312', cream: '#F6F1E4', paper: '#FBF8F1',
  card: '#ffffff', line: '#DCCFAE', accent: '#C0703A', red: '#A33B2B',
};
for (const [k, v] of Object.entries({ green: 'green', greenDark: 'green-dark', greenLight: 'green-light', ink: 'ink', muted: 'muted',
  accentText: 'accent-text', cream: 'cream', paper: 'paper', line: 'line', accent: 'accent' })) {
  if (/^#[0-9a-f]{6}$/i.test(String(PALETTE[v] || ''))) C[k] = PALETTE[v];
}
const SANS = 'Arial,Helvetica,sans-serif';
const SERIF = 'Georgia,\'Times New Roman\',serif';
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// Paragraphs at blank lines ("\n\n"), as the site's paras filter (.eleventy.js).
const paras = (s) => String(s ?? '').split(/\r?\n\s*\r?\n/).map((p) => p.trim()).filter(Boolean);
const para = (s) => paras(s)
  .map((p, i) => `<p style="margin:${i ? '8px' : '0'} 0 0;">${esc(p)}</p>`).join('');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function dateParts(ymd) {
  const d = new Date(`${ymd}T12:00:00Z`);
  const day = DAYS[d.getUTCDay()];
  const month = MONTHS[d.getUTCMonth()];
  return {
    dow: day.slice(0, 3).toUpperCase(),
    dayShort: day.slice(0, 3),
    date: d.getUTCDate(),
    mon: month.slice(0, 3),
    long: `${day} ${d.getUTCDate()} ${month} ${d.getUTCFullYear()}`,
    short: `${day.slice(0, 3)} ${d.getUTCDate()} ${month.slice(0, 3)}`,
    subject: `${day} ${d.getUTCDate()} ${month}`,
  };
}

function binList(bins) {
  const names = bins.map((b) => b.toLowerCase());
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
}

function binLines(bins) {
  if (bins.expired || !bins.groups.length) return [];
  return bins.groups.slice().sort((x, y) => String(x.date).localeCompare(String(y.date))).map((g) => {
    const note = g.note ? ` (${g.note})` : '';
    return `${g.names.join(', ')}: ${dateParts(g.date).short}, ${binList(g.bins)}${note}`;
  });
}

function summaryLine(m) {
  const parts = [];
  if (m.events.length) parts.push(plural(m.events.length, 'event', 'events'));
  if ((m.news || []).length) parts.push(plural(m.news.length, 'news story', 'news stories'));
  if (m.notices.length) parts.push(plural(m.notices.length, 'notice', 'notices'));
  if (m.roads.length) parts.push(plural(m.roads.length, 'roadworks item', 'roadworks items'));
  if (!parts.length) return 'A quiet week: nothing new to report.';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `This week: ${list}.`;
}

/* ----------------------------------------------------------------- HTML -- */

// Regular activities band (11 Nov): intro, a bulletproof button (table cell with bgcolor, so classic
// Outlook keeps it) and the recently listed entries.
function regularsBand(m) {
  const url = siteUrl('/regulars/');
  const btn = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 2px;"><tr>`
    + `<td bgcolor="${C.green}" style="background:${C.green};border-radius:4px;padding:10px 18px;">`
    + `<a href="${esc(url)}" style="color:#ffffff;font-family:${SANS};font-size:15px;font-weight:bold;text-decoration:none;">${esc(REGULARS_BUTTON(m.regularsCount))} &rarr;</a>`
    + `</td></tr></table>`;
  const fresh = freshRegulars(m.regulars || []).map((r) => `<div style="margin:6px 0 0;"${entryAttrs(r, 'Regular activity')}${TAGS && TAGS[r.key] ? fieldAttr('time frequency where note') : ''}>`
    + `<span style="font-weight:bold;color:${C.accentText};">${esc(FRESH_LABEL[r.fresh] || FRESH_LABEL.listed)}:</span> ${esc(r.what)}`
    + `${freshWhen(r) ? ` · ${esc(freshWhen(r))}` : ''}`
    + `${r.where ? ` · <span style="color:${C.muted};">${esc(r.where)}</span>` : ''}`
    + `${r.note ? ` <span style="color:${C.muted};">(${esc(r.note)})</span>` : ''}`
    + `${r.more ? ` · ${a(r.more, 'More', C.accentText)}` : (r.link ? ` · ${a(siteUrl(r.link.url), r.link.text, C.accentText)}` : '')}</div>`).join('');
  return sectionHead('Regular activities')
    + `<tr><td class="px" style="padding:6px 24px 0;font-family:${SANS};font-size:14px;line-height:1.5;color:${C.ink};">`
    + `${esc(REGULARS_INTRO)}${btn}${fresh}</td></tr>`;
}

// "Forward this" band above Coming up (24 Nov, Jon; Harvington's site.json forwardBand): a heading,
// a paragraph and a bulletproof button to the sign-up page. Only when the model has it.
function forwardBand(f) {
  const url = f.url ? siteUrl(f.url) : '';
  const btn = url && f.button ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:10px 0 2px;"><tr>`
    + `<td bgcolor="${C.green}" style="background:${C.green};border-radius:4px;padding:10px 18px;">`
    + `<a href="${esc(url)}" style="color:#ffffff;font-family:${SANS};font-size:15px;font-weight:bold;text-decoration:none;">${esc(f.button)} &rarr;</a>`
    + `</td></tr></table>` : '';
  // line (24 Nov, Jon): its own paragraph; the words in [square brackets] link to url, bold and underlined.
  const lm = f.line && url ? /^(.*?)\[([^\]]+)\](.*)$/.exec(f.line) : null;
  const line = f.line ? `<div style="margin:8px 0 2px;">${lm
    ? `${esc(lm[1])}<a href="${esc(url)}" style="color:${C.green};font-weight:bold;text-decoration:underline;">${esc(lm[2])}</a>${esc(lm[3])}`
    : esc(f.line.replace(/[\[\]]/g, ''))}</div>` : '';
  return `<tr><td class="px" style="padding:16px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td style="background:${C.cream};border:1px solid ${C.line};border-radius:4px;padding:12px 16px;font-family:${SANS};font-size:14px;line-height:1.5;color:${C.ink};">`
    + `<div style="font-family:${SERIF};font-size:17px;font-weight:bold;color:${C.green};margin:0 0 4px;">${esc(f.heading)}</div>`
    + `${esc(f.body)}${line}${btn}</td></tr></table></td></tr>`;
}

// A one-off feature (24 Dec 2026, Jon; select.js featureFor): a boxed message under the masthead, and
// at the end a picture and button that both open the full file.
function featureTop(f) {
  return `<tr><td class="px" style="padding:16px 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td style="background:${C.cream};border:2px solid ${C.green};border-radius:4px;padding:14px 18px;font-family:${SERIF};font-size:15px;line-height:1.55;color:${C.ink};">`
    + `<div style="font-family:${SERIF};font-size:20px;font-weight:bold;color:${C.green};margin:0 0 6px;">${esc(f.heading)}</div>${esc(f.text)}</td></tr></table></td></tr>`;
}

function featureBottom(f) {
  const url = siteUrl(f.url);
  return [sectionHead(f.heading),
    `<tr><td class="px" align="center" style="padding:12px 24px 0;font-family:${SERIF};font-size:15px;line-height:1.55;color:${C.ink};text-align:left;">${esc(f.text)}`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0;"><tr>`
    + `<td bgcolor="${C.green}" style="background:${C.green};border-radius:4px;padding:10px 18px;">`
    + `<a href="${esc(url)}" style="color:#ffffff;font-family:${SANS};font-size:15px;font-weight:bold;text-decoration:none;">${esc(f.button)} &rarr;</a></td></tr></table>`
    + `<a href="${esc(url)}"><img src="${esc(f.src)}" width="552" alt="${esc(f.alt)}" style="display:block;width:100%;max-width:552px;height:auto;border:0;outline:none;text-decoration:none;"></a>`
    + (f.credit ? `<div style="font-family:${SANS};font-size:12px;color:${C.muted};padding-top:6px;">${esc(f.credit)}</div>` : '')
    + `</td></tr>`];
}

// Planning this week (25 Nov 2026, Jon; select.js planningFor, lib/planning.js): Wychavon's weekly
// list for the site's parishes, one line each (address, proposal, the reference linking to
// Wychavon), in three parts. A part with nothing says so; a list Wychavon hasn't published yet says
// that instead. After Where in…?, before Bins.
const PLANNING_PAGE = '/living-here/planning/';
const PLANNING_PARTS = [['applications', 'New applications'], ['decisions', 'Decisions'], ['appeals', 'Appeals']];
const PLANNING_NONE = 'None this week.';
const PLANNING_NOT_YET = 'Not yet published by Wychavon.';
const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] || '');
function planningRange(from, to) {
  const a = new Date(`${from}T12:00:00Z`);
  const b = new Date(`${to}T12:00:00Z`);
  const same = a.getUTCMonth() === b.getUTCMonth();
  return `${a.getUTCDate()}${same ? '' : ` ${MONTHS[a.getUTCMonth()]}`} to ${b.getUTCDate()} ${MONTHS[b.getUTCMonth()]}`;
}
function planningIntro(p) {
  const n = (p.parishes || []).length;
  if (!p.from) return `Planning applications in ${andList(p.parishes || [])} ${n === 1 ? 'parish' : 'parishes'}. This week's list from Wychavon isn't out yet.`;
  return `From Wychavon's weekly list for ${andList(p.parishes || [])} ${n === 1 ? 'parish' : 'parishes'}, ${planningRange(p.from, p.to)}.`;
}
const planningExtra = (e, kind) => [
  kind === 'decisions' && e.decision ? e.decision : '',
  kind === 'appeals' && e.date ? `appeal started ${dateParts(e.date).date} ${dateParts(e.date).mon}` : '',
].filter(Boolean);
// New homes badge (25 Nov 2026, Jon; select.js puts homes on the entry): a small filled label after
// the address. Entries without homes (and older snapshots) render as before.
const homesText = (e) => (e.homes ? String(e.homesLabel || (e.homes === 1 ? '1 new home' : `${e.homes} new homes`)) : '');
const homesBadge = (e) => (e.homes ? ` <span style="background:#b5471b;color:#ffffff;font-size:11px;font-weight:bold;padding:1px 6px;border-radius:3px;white-space:nowrap;">${esc(homesText(e))}</span>` : '');
// Comments close soon (28 Nov 2026, Jon; select.js puts closing on the band): first in the band, in a
// pale box. Older snapshots without closing render as before.
const closingWhen = (e) => `By ${dateParts(e.consultationEnd).short} (${daysLeftText(e.daysLeft)})`;
function planningClosing(p) {
  if (!p.closing || !p.closing.length) return '';
  return `<div style="background:#fff8ea;border-left:4px solid #c58a12;padding:8px 10px 4px;margin:8px 0 4px;">`
    + `<div style="font-weight:bold;color:${C.green};margin:0 0 2px;">Comments close soon</div>`
    + `<div style="color:${C.muted};font-size:13px;margin:0 0 6px;">Want to have your say? These stop taking comments in the next 10 days.</div>`
    + p.closing.map((e) => `<div style="margin:0 0 6px;"><span style="color:#8a5a00;font-weight:bold;">${esc(closingWhen(e))}</span><br><b>${esc(e.location)}</b>${homesBadge(e)}: ${esc(e.proposal)}`
      + ` · ${aNew(e.link, 'See the plans and comment', C.accentText)}</div>`).join('')
    + `</div>`;
}
// Going to planning committee (28 Nov 2026, Jon; select.js committee): a pale blue box after Comments close soon.
const committeeWhen = (e) => `Committee ${dateParts(e.committee).short}`;
function planningCommittee(p) {
  if (!p.committee || !p.committee.length) return '';
  return `<div style="background:#eef4fa;border-left:4px solid #4d7ea8;padding:8px 10px 4px;margin:8px 0 4px;">`
    + `<div style="font-weight:bold;color:${C.green};margin:0 0 2px;">Going to planning committee</div>`
    + `<div style="color:${C.muted};font-size:13px;margin:0 0 6px;">Wychavon's planning committee will decide these at its meeting on the date shown.</div>`
    + p.committee.map((e) => `<div style="margin:0 0 6px;"><span style="color:#2f5d85;font-weight:bold;">${esc(committeeWhen(e))}</span><br><b>${esc(e.location)}</b>${homesBadge(e)}: ${esc(e.proposal)}`
      + ` · ${aNew(e.link, 'See the application', C.accentText)}</div>`).join('')
    + `</div>`;
}
function planningBand(p) {
  // A band with only Comments close soon (no weekly list for this issue yet, select.js) skips the weekly parts.
  const weekly = p.from ? PLANNING_PARTS.map(([kind, label], i) => {
    const list = p[kind] || [];
    const head = `<div style="font-weight:bold;color:${C.green};margin:${i ? 10 : 8}px 0 2px;">${esc(label)}</div>`;
    if (!list.length) return `${head}<div style="color:${C.muted};">${esc(p.lists && p.lists[kind] ? PLANNING_NONE : PLANNING_NOT_YET)}</div>`;
    return head + list.map((e) => `<div style="margin:0 0 5px;"><b>${esc(e.location)}</b>${homesBadge(e)}: ${esc(e.proposal)}`
      + planningExtra(e, kind).map((x, j) => ` · ${j === 0 && kind === 'decisions' ? `<b>${esc(x)}</b>` : esc(x)}`).join('')
      + ` · ${aNew(e.link, e.ref, C.accentText)} · ${aNew(mapUrl(e.location), 'Map', C.accentText)}</div>`).join('');
  }).join('') : '';
  const body = planningClosing(p) + planningCommittee(p) + weekly;
  // Rule straight under the title, the intro below it (Jon, 25 Nov).
  return sectionHead('Planning this week')
    + `<tr><td class="px" style="padding:6px 24px 0;font-family:${SANS};font-size:13px;line-height:1.5;color:${C.muted};">${esc(planningIntro(p))} ${a(siteUrl(PLANNING_PAGE), 'Last 8 weeks on our Planning page', C.accentText)}.</td></tr>`
    + `<tr><td class="px" style="padding:2px 24px 0;font-family:${SANS};font-size:14px;line-height:1.5;color:${C.ink};">${body}</td></tr>`;
}

// Planning links open in a new window (Jon, 25 Nov), as on the website.
const aNew = (url, text, color) => `<a href="${esc(url)}" target="_blank" rel="noopener" style="color:${color};text-decoration:underline;">${esc(text)}</a>`;
const a = (url, text, color) => `<a href="${esc(url)}" style="color:${color};text-decoration:underline;">${esc(text)}</a>`;

// sub (HTML, optional): a short line under the title, above the rule (Regular activities, Jon 30 Oct).
function sectionHead(title, sub = '') {
  const rule = `border-bottom:1px solid ${C.line};padding-bottom:4px;`;
  return `<tr><td class="px" style="padding:20px 24px 0;">`
    + `<div style="font-family:${SANS};font-size:17px;font-weight:bold;color:${C.green};${sub ? '' : rule}">${esc(title)}</div>`
    + (sub ? `<div style="font-family:${SANS};font-size:13px;line-height:1.5;color:${C.muted};margin-top:2px;${rule}">${sub}</div>` : '')
    + `</td></tr>`;
}

// The picture links to the item on the site (lib/anchors.js), when there is one.
// A suggested image's credit (img.credit) goes underneath in small muted type, as on the site.
function imageRow(img, width, href) {
  const tag = `<img src="${esc(img.src)}" width="${width}" alt="${esc(img.alt)}" `
    + `style="display:block;width:100%;max-width:${width}px;height:auto;border:0;outline:none;text-decoration:none;">`;
  const pic = href ? `<a href="${esc(href)}" style="display:block;text-decoration:none;">${tag}</a>` : tag;
  if (!img.credit) return pic;
  const credit = img.creditUrl ? a(img.creditUrl, img.credit, C.muted) : esc(img.credit);
  return `${pic}<div style="font-family:${SANS};font-size:11px;line-height:1.4;color:${C.muted};padding-top:3px;">${credit}</div>`;
}

// "Lenches" badge (site: .lenches-badge in src/_includes/pages/events.njk). A table cell, not a styled
// span, so classic Outlook keeps the padding and background.
function titleWithBadge(titleHtml, style) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td valign="middle" style="${style}">${titleHtml}</td>`
    + `<td valign="middle" style="padding-left:6px;">`
    + `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + `<td bgcolor="#fbe6d6" style="background:#fbe6d6;color:#8a3e0c;font-family:${SANS};font-size:11px;font-weight:bold;`
    + `line-height:16px;mso-line-height-rule:exactly;padding:1px 7px;border-radius:4px;white-space:nowrap;">Lenches</td>`
    + `</tr></table></td></tr></table>`;
}

// The item's link and its optional second link (link2) on one line.
// Edit tags (4 Nov, "edit everything"): only the panel's Newsletter draft passes render(model,
// { entries }) (draft.js): { item key -> entry key as in scripts/rimmer/fix.js sources() }. Then each
// editable item gets data-entry / data-label and its body and links data-field, so the panel's
// draft editor (/admin/draft-edit) can find them. Sent copies never carry them (no entries given).
let TAGS = null;
const attr = (v) => esc(v).replace(/"/g, '&quot;');
function entryAttrs(it, label) {
  const key = TAGS && it && TAGS[it.key];
  return key ? ` data-entry="${attr(key)}" data-label="${attr(`${label}: ${it.title || it.what || ''}`)}"` : '';
}
const fieldAttr = (name) => (TAGS ? ` data-field="${name}"` : '');
const fieldLink = (html, name) => (TAGS ? html.replace(/^<a /, `<a data-field="${name}" `) : html);

// "Read more on the website" under a shortened body (select.js shortened; 24 Nov).
function moreLine(it) {
  return it && it.more ? `<div style="margin-top:4px;font-family:${SANS};font-size:13px;">${a(it.more, 'Read more on the website', C.accentText)}</div>` : '';
}

function linkLine(link, link2) {
  const parts = [link, link2].map((l, i) => (l ? fieldLink(a(l.url, l.text, C.accentText), i ? 'link2' : 'link') : '')).filter(Boolean);
  return parts.length ? `<div style="margin-top:6px;font-family:${SANS};font-size:13px;">${parts.join(' &nbsp;&middot;&nbsp; ')}</div>` : '';
}

// The event's own link (if any) and "Add to calendar" on one line, as on the Events page.
function eventLinks(ev) {
  // A cancelled event gets no calendar links (10 Dec 2026, Rimmer).
  const cal = isCancelled(ev.title) ? '' : calendarUrl(ev);
  const gcal = isCancelled(ev.title) ? '' : googleCalendarLink(ev);
  // Two calendar links (5 Nov 2026): Google's own page, and the .ics for Outlook / Apple.
  const parts = [ev.link ? fieldLink(a(ev.link.url, ev.link.text, C.accentText), 'link') : '', ev.link2 ? fieldLink(a(ev.link2.url, ev.link2.text, C.accentText), 'link2') : ''].filter(Boolean);
  // "Add to: Google Calendar · Other calendar" (Jon, 5 Nov).
  const calLinks = [gcal ? a(gcal, 'Google Calendar', C.accentText) : '', cal ? a(cal, 'Other calendar', C.accentText) : ''].filter(Boolean);
  if (calLinks.length) parts.push(`Add to: ${calLinks.join(' &nbsp;&middot;&nbsp; ')}`);
  return parts.length ? `<div style="margin-top:6px;font-family:${SANS};font-size:13px;">${parts.join(' &nbsp;&middot;&nbsp; ')}</div>` : '';
}

function eventCard(ev) {
  const p = dateParts(ev.date);
  const tile = `<table role="presentation" width="50" cellpadding="0" cellspacing="0" border="0" style="background:${C.greenLight};">`
    + `<tr><td align="center" style="padding:6px 0;font-family:${SANS};">`
    + `<div style="font-size:11px;color:${C.accentText};">${p.dow}</div>`
    + `<div style="font-size:20px;font-weight:bold;color:${C.greenDark};line-height:1.2;">${p.date}</div>`
    + `<div style="font-size:11px;color:${C.muted};">${p.mon}</div>`
    + `</td></tr></table>`;
  const meta = ev.meta ? `<div style="font-family:${SANS};font-size:12px;color:${C.muted};margin-top:2px;">${esc(ev.meta)}</div>` : '';
  const body = ev.body ? `<div style="margin-top:4px;"${fieldAttr('body')}>${para(ev.body)}</div>` : '';
  const img = ev.image
    ? `<tr><td colspan="2" style="padding:0 12px 12px;">${imageRow(ev.image, 528, eventPageUrl(ev))}</td></tr>`
    : '';
  const titleStyle = `font-family:${SANS};font-weight:bold;font-size:15px;`;
  // The title links to the event's own page where the site has them (SEO step 1, 26 Nov 2026),
  // in the title's own colour so the card looks as before.
  const page = EVENT_PAGES ? eventPageUrl(ev) : '';
  const titleText = page ? `<a href="${esc(page)}" style="color:${C.ink};text-decoration:none;">${esc(ev.title)}</a>` : esc(ev.title);
  const title = ev.lenches
    ? titleWithBadge(titleText, `${titleStyle}color:${C.ink};`)
    : `<div style="${titleStyle}">${titleText}</div>`;
  // Highlighted event (15 Dec 2026, Jon): a red outline and a label bar across the top
  // (site: .ev-highlight in src/_includes/event-card-css.njk). Table cells, for Outlook.
  const hl = ev.highlight ? String(ev.highlight) : '';
  const flag = hl
    ? `<tr><td colspan="2" bgcolor="${C.red}" style="background:${C.red};color:#ffffff;font-family:${SANS};font-size:12px;font-weight:bold;`
      + `letter-spacing:.06em;text-transform:uppercase;padding:6px 12px;">${esc(hl)}</td></tr>`
    : '';
  const box = hl ? `background:#FFF6EC;border:2px solid ${C.red};` : `background:${C.card};`;
  return `<tr><td class="px" style="padding:10px 24px 0;">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="${box}"${entryAttrs(ev, 'Event')}>`
    + flag
    + `<tr><td width="62" valign="top" style="padding:12px 0 12px 12px;">${tile}</td>`
    + `<td valign="top" style="padding:12px;font-family:${SERIF};font-size:14px;line-height:1.5;color:${C.ink};">`
    + `${title}${meta}${body}${moreLine(ev)}${eventLinks(ev)}</td></tr>${img}</table></td></tr>`;
}

function storyBlock(it, titleSize, kind) {
  const meta = it.meta ? `<div style="font-family:${SANS};font-size:12px;color:${C.muted};">${esc(it.meta)}</div>` : '';
  const img = it.image ? `<div style="margin-top:8px;">${imageRow(it.image, 552, kind === 'event' ? eventPageUrl(it) : anchorUrl(kind, it))}</div>` : '';
  return `<tr><td class="px" style="padding:12px 24px 0;font-family:${SERIF};font-size:14px;line-height:1.55;color:${C.ink};"${entryAttrs(it, kind === 'news' ? 'News' : 'Notice')}>`
    + `<div style="font-weight:bold;font-size:${titleSize}px;">${esc(it.title)}</div>${meta}`
    + (it.body ? `<div style="margin-top:4px;"${fieldAttr('body')}>${para(it.body)}</div>` : '')
    + `${moreLine(it)}${linkLine(it.link, it.link2)}${img}</td></tr>`;
}

// The cartoon's rows: the picture and its caption, with a rule above when it stands on its own.
function cartoonRows(c, rule) {
  const rows = [];
  if (rule) {
    rows.push(`<tr><td class="px" style="padding:28px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>`
      + `<td height="1" bgcolor="${C.line}" style="height:1px;background:${C.line};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`);
  }
  rows.push(`<tr><td class="px" align="center" style="padding:${rule ? 24 : 16}px 24px 4px;text-align:center;">`
    + `<img src="${esc(c.src)}" width="460" alt="${esc(c.alt)}" `
    + `style="display:block;margin:0 auto;width:100%;max-width:460px;height:auto;border:1px solid ${C.line};outline:none;text-decoration:none;">`
    + `<div style="font-family:${SERIF};font-size:16px;font-style:italic;line-height:1.45;color:${C.ink};padding:10px 16px 0;max-width:460px;margin:0 auto;">${esc(c.caption)}</div>`
    + `</td></tr>`);
  return rows;
}

// Bins first, in a box of their own (Jon, 28 Oct): one line per collection day, date in bold.
function binsBox(m) {
  const b = m.bins || {};
  const groups = b.expired || !(b.groups || []).length ? [] : b.groups.slice().sort((x, y) => String(x.date).localeCompare(String(y.date)));
  const body = groups.length
    ? groups.map((g) => `<div style="margin:2px 0;">${esc(g.names.join(', '))}: <strong>${esc(dateParts(g.date).short)}</strong> · ${esc(binList(g.bins))}${g.note ? ` (${esc(g.note)})` : ''}</div>`).join('')
      + `<div style="margin-top:4px;font-size:13px;">${a(LINKS.bins, 'Check your day on our Bins page', C.accentText)}</div>`
    : `<div>Check your collection day on ${a(b.lookup, 'Wychavon\'s lookup', C.accentText)}</div>`;
  return `<tr><td class="px" style="padding:12px 24px 0;">`
    + `<div style="background:${C.cream};border-left:4px solid ${C.green};padding:10px 14px;font-family:${SANS};font-size:15px;line-height:1.5;color:${C.ink};">`
    + `<div style="font-size:11px;font-weight:bold;letter-spacing:1px;color:${C.accentText};margin-bottom:2px;">BINS THIS WEEK</div>${body}</div>`
    + `</td></tr>`;
}

function roadsAndBins(m) {
  const lines = [];
  for (const r of m.roads) {
    const when = r.date ? ` (from ${dateParts(r.date).short})` : '';
    lines.push(`<div style="margin-bottom:8px;"${entryAttrs(r, 'Road item')}><span style="color:${C.accentText};">${roadKind(r)}</span> · `
      + `<strong>${esc(r.title)}</strong>${esc(when)}`
      + (r.body ? (TAGS ? `<div${fieldAttr('body')}>${para(r.body)}</div>` : para(r.body)) : '')
      + (r.link ? `<div>${a(r.link.url, r.link.text, C.accentText)}</div>` : '') + `</div>`);
  }
  if (!lines.length) return '';
  return `<tr><td class="px" style="padding:12px 24px 0;font-family:${SANS};font-size:13px;line-height:1.6;color:${C.ink};">${lines.join('')}</td></tr>`;
}

function renderHtml(m, subject) {
  const p = dateParts(m.issueDate);
  const rows = [];

  rows.push(`<tr><td class="px" style="background:${C.cream};padding:18px 24px;border-bottom:3px solid ${C.accent};">`
    + `<div style="font-family:${SANS};font-size:22px;font-weight:bold;color:${C.green};">${esc(NAME)}</div>`
    + (TAGLINE ? `<div style="font-family:${SANS};font-size:12px;color:${C.muted};">${esc(TAGLINE)}</div>` : '')
    + `<div style="font-family:${SANS};font-size:13px;color:${C.accentText};margin-top:8px;">${esc(p.long)} · ${a(LINKS.site, DOMAIN, C.accentText)}</div>`
    // Contributions line at the top (Jon, 11 Nov; the footer keeps its own).
    + `<div style="font-family:${SANS};font-size:13px;line-height:1.5;color:${C.ink};margin-top:8px;"><strong>Got something for the newsletter?</strong> Email ${a(`mailto:${LINKS.submit}`, LINKS.submit, C.accentText)} by 6pm Wednesday for the next issue.</div>`
    + `</td></tr>`);
  if (m.feature) rows.push(featureTop(m.feature.top));
  // "On this day" line (select.js onThisDay); no row when there is none, as for site updates.
  if (m.onThisDay) {
    rows.push(`<tr><td class="px" style="background:${C.cream};padding:10px 24px;border-bottom:1px solid ${C.line};">`
      + `<div style="font-family:${SANS};font-size:11px;font-weight:bold;letter-spacing:1px;color:${C.accentText};">ON THIS DAY</div>`
      + `<div style="font-family:${SERIF};font-size:14px;font-style:italic;line-height:1.5;color:${C.ink};">${esc(m.onThisDay.text)}</div>`
      + `</td></tr>`);
  }
  // "Website update" (select.js siteUpdates): each due entry as its own short paragraph, the
  // last ending with one link to the site (Jon, 28 Oct; separate paragraphs 3 Nov); no row when none.
  const site = m.siteUpdates || [];
  if (site.length) {
    rows.push(`<tr><td class="px" style="background:${C.cream};padding:10px 24px;border-bottom:1px solid ${C.line};">`
      + `<div style="font-family:${SANS};font-size:11px;font-weight:bold;letter-spacing:1px;color:${C.accentText};">WEBSITE AND NEWSLETTER UPDATE</div>`
      + (m.siteUpdateLinks
        ? siteEntries(site).map((u, i) => `<div style="font-family:${SANS};font-size:13px;line-height:1.5;color:${C.ink};padding-top:${i ? 8 : 2}px;">${esc(String(u.text).trim())}`
          + ` Have a look at ${a(u.url || LINKS.site, shortUrl(u.url || LINKS.site), C.accentText)}.</div>`).join('')
        : siteTexts(site).map((t, i, all) => `<div style="font-family:${SANS};font-size:13px;line-height:1.5;color:${C.ink};padding-top:${i ? 8 : 2}px;">${esc(t)}`
          + (i === all.length - 1 ? ` Have a look at ${a(LINKS.site, DOMAIN, C.accentText)}.` : '') + `</div>`).join(''))
      + `</td></tr>`);
  }
  rows.push(`<tr><td class="px" style="padding:16px 24px 0;font-family:${SERIF};font-size:15px;line-height:1.6;color:${C.ink};">${esc(summaryLine(m))}</td></tr>`);

  if (m.forward) rows.push(forwardBand(m.forward));
  const oldRegulars = typeof m.regulars === 'string' ? m.regulars : '';
  if (m.events.length || oldRegulars) {
    rows.push(sectionHead('Coming up'));
    for (const ev of m.events) rows.push(eventCard(ev));
    // Snapshots from before 28 Oct: the one-paragraph footnote.
    if (oldRegulars) {
      rows.push(`<tr><td class="px" style="padding:10px 24px 0;font-family:${SANS};font-size:13px;line-height:1.5;color:${C.muted};">${para(oldRegulars)}</td></tr>`);
    }
  }
  // Regular activities (weekly regulars until 30 Oct): their own section, one line each, Monday
  // first (lib/whatson.js sorts them); the link to the full /regulars/ page sits under the heading.
  const regs = Array.isArray(m.regulars) ? m.regulars : [];
  if (Number.isFinite(m.regularsCount) && m.regularsCount > 0) {
    rows.push(regularsBand(m));
  } else if (regs.length) {
    rows.push(sectionHead('Regular activities', `${esc(REGULARS_MORE)} ${a(siteUrl('/regulars/'), 'Regular activities page', C.accentText)}.`));
    rows.push(`<tr><td class="px" style="padding:6px 24px 0;font-family:${SANS};font-size:14px;line-height:1.5;color:${C.ink};">`
      + regularDays(regs).map((g) => `<div style="font-weight:bold;color:${C.green};margin:8px 0 2px;">${esc(g.day)}</div>`
        + g.items.map((r) => `<div style="margin:0 0 3px;"${entryAttrs(r, 'Regular activity')}${TAGS && TAGS[r.key] ? fieldAttr('time frequency where note') : ''}>${esc(r.what)}${regularTime(r) ? ` · ${esc(regularTime(r))}` : ''}`
          + `${r.where ? ` · <span style="color:${C.muted};">${esc(r.where)}</span>` : ''}`
          + `${r.note ? ` <span style="color:${C.muted};">(${esc(r.note)})</span>` : ''}`
          + `${r.link ? ` · ${a(siteUrl(r.link.url), r.link.text, C.accentText)}` : ''}`
          + `${r.more ? ` · ${a(r.more, 'More', C.accentText)}` : ''}</div>`).join('')).join('')
      + `</td></tr>`);
  }
  // No News section since 21 Oct 2026 (select.js gives news: []); kept for older snapshots.
  if ((m.news || []).length) {
    rows.push(sectionHead('News'));
    for (const it of m.news) rows.push(storyBlock(it, 16, 'news'));
  }
  // The week's cartoon (select.js cartoonFor; 11 Nov, Jon): no heading, just the picture and its
  // caption, just before Notices. A rule above it keeps it apart from the section before (Jon, 11 Nov:
  // it read as part of Regular activities). With `after` naming a notice in this issue, it sits just
  // below that notice instead (Jon, 9 Dec); if that notice isn't in the issue, the usual place.
  const toonAfter = m.cartoon && m.cartoon.after ? m.notices.findIndex((it) => it.title === m.cartoon.after) : -1;
  if (m.cartoon && toonAfter < 0) rows.push(...cartoonRows(m.cartoon, true));
  if (m.notices.length) {
    rows.push(sectionHead('Notices'));
    m.notices.forEach((it, i) => {
      rows.push(storyBlock(it, 15, 'notice'));
      if (i === toonAfter) rows.push(...cartoonRows(m.cartoon, false));
    });
  }
  if (m.planning) rows.push(planningBand(m.planning));
  rows.push(sectionHead(m.roads.length ? 'Bins and roads' : 'Bins'));
  rows.push(binsBox(m));
  const roadRows = roadsAndBins(m);
  if (roadRows) rows.push(roadRows);
  if (m.elsewhere.length) {
    rows.push(sectionHead('Elsewhere'));
    rows.push(`<tr><td class="px" style="padding:12px 24px 0;font-family:${SANS};font-size:13px;line-height:1.6;color:${C.ink};">`
      + m.elsewhere.map((e) => `<div style="margin-bottom:4px;">${esc(e.title)} · ${a(e.link.url, e.link.text, C.accentText)}</div>`).join('')
      + `</td></tr>`);
  }

  if (m.feature) rows.push(...featureBottom(m.feature.bottom));

  const cream = C.cream;
  rows.push(`<tr><td style="padding:20px 0 0;"></td></tr>`);
  rows.push(`<tr><td class="px" style="background:${C.greenDark};color:${cream};padding:16px 24px;font-family:${SANS};font-size:12px;line-height:1.6;">`
    + `Got news for next week? Email ${a(`mailto:${LINKS.submit}`, LINKS.submit, cream)} by 6pm Wednesday.<br>`
    + `To stop receiving this newsletter, ${a(UNSUB_MARK, 'unsubscribe here', cream)} or reply with UNSUBSCRIBE.<br>`
    + `${a(LINKS.site, DOMAIN, cream)} · ${a(LINKS.privacy, 'Privacy', cream)}`
    + `</td></tr>`);

  return '<!DOCTYPE html>\n<html lang="en-GB"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="x-apple-disable-message-reformatting">'
    + `<title>${esc(subject)}</title>`
    + '<style>@media only screen and (max-width:620px){.wrap{width:100%!important}.px{padding-left:16px!important;padding-right:16px!important}}</style>'
    + `</head><body style="margin:0;padding:0;background:${C.greenLight};">\n<!--PREVIEW-->\n`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.greenLight};"><tr><td align="center" style="padding:16px 8px;">`
    + `<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:${C.paper};border:1px solid ${C.line};">\n`
    + rows.join('\n')
    + '\n</table></td></tr></table>\n</body></html>\n';
}

/* ----------------------------------------------------------------- Text -- */

function renderText(m) {
  const p = dateParts(m.issueDate);
  const out = [];
  const head = (t) => { out.push('', t.toUpperCase(), '-'.repeat(t.length), ''); };
  const item = (title, meta, body, link, link2, more) => {
    out.push(title);
    if (meta) out.push(meta);
    if (body) out.push(paras(body).join('\n\n'));
    if (more) out.push(`Read more on the website: ${more}`);
    if (link) out.push(`${link.text}: ${link.url.replace(/^mailto:/i, '')}`);
    if (link2) out.push(`${link2.text}: ${link2.url.replace(/^mailto:/i, '')}`);
    out.push('');
  };

  out.push(NAME.toUpperCase(), ...(TAGLINE ? [TAGLINE] : []), `${p.long} · ${LINKS.site}`, '', `Got something for the newsletter? Email ${LINKS.submit} by 6pm Wednesday for the next issue.`, '');
  if (m.feature) out.push(m.feature.top.heading.toUpperCase(), m.feature.top.text, '');
  if (m.onThisDay) out.push(`On this day: ${m.onThisDay.text}`, '');
  if ((m.siteUpdates || []).length) {
    if (m.siteUpdateLinks) out.push('Website and newsletter update:', ...siteEntries(m.siteUpdates).flatMap((u) => [`${String(u.text).trim()} Have a look at ${u.url || LINKS.site}`, '']));
    else out.push('Website and newsletter update:', ...siteTexts(m.siteUpdates).flatMap((t) => [t, '']), `Have a look at ${LINKS.site}`, '');
  }
  out.push(summaryLine(m));
  if (m.forward) out.push('', m.forward.heading.toUpperCase(), m.forward.body,
    ...(m.forward.line ? [m.forward.line.replace(/\[([^\]]+)\]/, '$1'), ...(m.forward.url ? [siteUrl(m.forward.url)] : [])] : []),
    ...(m.forward.url && m.forward.button ? [`${m.forward.button}: ${siteUrl(m.forward.url)}`] : []));
  const oldRegs = typeof m.regulars === 'string' ? m.regulars : '';
  if (m.events.length || oldRegs) {
    head('Coming up');
    for (const ev of m.events) {
      item(`${ev.highlight ? `*** ${String(ev.highlight).toUpperCase()} *** ` : ''}${dateParts(ev.date).short} · ${ev.title}${ev.lenches ? ' [Lenches]' : ''}`, ev.meta, ev.body, ev.link, ev.link2, ev.more);
      const cal = calendarUrl(ev);
      if (cal) out.splice(out.length - 1, 0, `Add to calendar: ${cal}`);
    }
    if (oldRegs) out.push(paras(oldRegs).join('\n\n'), '');
  }
  if (Number.isFinite(m.regularsCount) && m.regularsCount > 0) {
    head('Regular activities');
    out.push(REGULARS_INTRO, `${REGULARS_BUTTON(m.regularsCount)}: ${siteUrl('/regulars/')}`);
    const fresh = freshRegulars(m.regulars || []);
    if (fresh.length) out.push('');
    for (const r of fresh) {
      out.push(`${FRESH_LABEL[r.fresh] || FRESH_LABEL.listed}: ${[r.what, freshWhen(r), r.where].filter(Boolean).join(' · ')}`
        + (r.note ? ` (${r.note})` : '') + (r.more ? ` · More: ${r.more}` : (r.link ? ` · ${r.link.text}: ${siteUrl(r.link.url)}` : '')));
    }
    out.push('');
  } else if (Array.isArray(m.regulars) && m.regulars.length) {
    head('Regular activities');
    out.push(`${REGULARS_MORE} Regular activities page: ${siteUrl('/regulars/')}`, '');
    regularDays(m.regulars).forEach((g, i) => {
      out.push(...(i ? [''] : []), g.day);
      for (const r of g.items) {
        out.push([r.what, regularTime(r), r.where].filter(Boolean).join(' · ')
          + (r.note ? ` (${r.note})` : '') + (r.link ? ` · ${r.link.text}: ${siteUrl(r.link.url)}` : '')
          + (r.more ? ` · More: ${r.more}` : ''));
      }
    });
    out.push('');
  }
  if ((m.news || []).length) {
    head('News');
    for (const it of m.news) item(it.title, it.meta, it.body, it.link);
  }
  const toonText = m.cartoon ? ['', `This week's cartoon: ${m.cartoon.caption}`, `See it here: ${m.cartoon.src}`, ''] : [];
  const toonAt = m.cartoon && m.cartoon.after ? m.notices.findIndex((it) => it.title === m.cartoon.after) : -1;
  if (m.cartoon && toonAt < 0) out.push(...toonText);
  if (m.notices.length) {
    head('Notices');
    m.notices.forEach((it, i) => {
      item(it.title, it.meta, it.body, it.link, it.link2, it.more);
      if (i === toonAt) out.push(...toonText.slice(1));
    });
  }
  if (m.planning) {
    head('Planning this week');
    out.push(planningIntro(m.planning), `Last 8 weeks on our Planning page: ${siteUrl(PLANNING_PAGE)}`, '');
    if (m.planning.closing && m.planning.closing.length) {
      out.push('Comments close soon:');
      for (const e of m.planning.closing) out.push(`- ${closingWhen(e)}: ${e.location}${e.homes ? ` [${homesText(e).toLowerCase()}]` : ''}: ${e.proposal} · See the plans and comment: ${e.link}`);
      out.push('');
    }
    if (m.planning.committee && m.planning.committee.length) {
      out.push('Going to planning committee:');
      for (const e of m.planning.committee) out.push(`- ${committeeWhen(e)}: ${e.location}${e.homes ? ` [${homesText(e).toLowerCase()}]` : ''}: ${e.proposal} · See the application: ${e.link}`);
      out.push('');
    }
    for (const [kind, label] of (m.planning.from ? PLANNING_PARTS : [])) {
      const list = m.planning[kind] || [];
      out.push(`${label}:`);
      if (!list.length) out.push(m.planning.lists && m.planning.lists[kind] ? PLANNING_NONE : PLANNING_NOT_YET);
      for (const e of list) out.push(`- ${e.location}${e.homes ? ` [${homesText(e).toLowerCase()}]` : ''}: ${e.proposal}${planningExtra(e, kind).map((x) => ` · ${x}`).join('')} · ${e.ref}: ${e.link} · Map: ${mapUrl(e.location)}`);
      out.push('');
    }
  }
  head(m.roads.length ? 'Bins and roads' : 'Bins');
  const bl = binLines(m.bins);
  if (bl.length) out.push('Bins this week:', ...bl, `Check your day on our Bins page: ${LINKS.bins}`, '');
  else out.push(`Bins: check your collection day: ${m.bins.lookup}`, '');
  for (const r of m.roads) item(`${roadKind(r)} · ${r.title}${r.date ? ` (from ${dateParts(r.date).short})` : ''}`, '', r.body, r.link);
  if (m.elsewhere.length) {
    head('Elsewhere');
    for (const e of m.elsewhere) out.push(`${e.title} · ${e.link.text}: ${e.link.url}`);
  }
  if (m.feature) {
    const f = m.feature.bottom;
    head(f.heading);
    out.push(f.text, '', `${f.button}: ${siteUrl(f.url)}`, ...(f.credit ? [f.credit] : []));
  }
  out.push('', '--', `Got news for next week? Email ${LINKS.submit} by 6pm Wednesday.`,
    `To unsubscribe: ${UNSUB_MARK} (or reply with UNSUBSCRIBE).`,
    `Website: ${LINKS.site}`, `Privacy: ${LINKS.privacy}`, '');
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

/* ------------------------------------------------------------ Render API -- */

// Subject line (11 Nov 2026, Jon): "The Lenches Newsletter – 12 Nov: Liz's Quiz, Christmas Fayre and
// more" from select.js subjectTeaser; snapshots from before it (no subjectTeaser) or an issue with no
// events keep "The Lenches Newsletter – Thursday 12 November".

// The words after the date: "A, B and more" / "A and B" / "A".
function teaserText(names, more) {
  // A name with its own "and" (e.g. "Liz's Quiz and pub night") gets a comma before the next "and".
  const hasAnd = names.some((n) => /\sand\s/i.test(n));
  return more ? `${names.join(', ')}${hasAnd ? ',' : ''} and more` : names.join(hasAnd ? ', ' : ' and ');
}

// The start "The Lenches Newsletter – 17 Dec: " always stays (the panel's Messages filter matches it);
// Jon's own words (subjectOverride, 16 Dec) replace only what follows.
function subjectStart(issueDate) {
  const p = dateParts(issueDate);
  return `${NAME} – ${p.date} ${p.mon}: `;
}

function subjectFor(model) {
  const p = dateParts(model.issueDate);
  const own = String(model.subjectOverride || '').trim();
  if (own) return `${subjectStart(model.issueDate)}${own}`;
  const names = Array.isArray(model.subjectTeaser) ? model.subjectTeaser.filter(Boolean) : [];
  if (!names.length) return `${NAME} – ${p.subject}`;
  return `${subjectStart(model.issueDate)}${teaserText(names, model.subjectMore)}`;
}

// Up to 3 other subjects for the panel (16 Dec, Jon): other pairs from the top few names.
function subjectOptions(model) {
  const c = Array.isArray(model.subjectChoices) ? model.subjectChoices.filter(Boolean) : [];
  const auto = teaserText((model.subjectTeaser || []).filter(Boolean), model.subjectMore);
  const pairs = [[0, 2], [1, 2], [0, 3], [2, 3], [1, 3], [0, 4]];
  const out = [];
  for (const idx of pairs) {
    if (out.length >= 3) break;
    if (idx.some((i) => i >= c.length)) continue;
    const t = teaserText(idx.map((i) => c[i]), true);
    if (t && t !== auto && !out.includes(t)) out.push(t);
  }
  return out;
}

function render(model, { entries = null } = {}) {
  const subject = subjectFor(model);
  TAGS = entries && typeof entries === 'object' ? entries : null;
  let html;
  try { html = renderHtml(model, subject); } finally { TAGS = null; }
  const text = renderText(model);
  const hash = crypto.createHash('sha256').update(`${subject}\n\u0000${html}\n\u0000${text}`, 'utf8').digest('hex');
  return { subject, html, text, hash };
}

// Under the email's Send button (4 Nov, Jon): it still works, but the panel is the usual way.
const SEND_NOTE = "You can send from here, but the usual way is Send to all on the admin panel's Newsletter draft screen, which shows when Rimmer last checked the issue.";

// Signed buttons (actions.js) as HTML and text, for the preview and reminder emails.
// info: { send, rebuild, pending: [{ title, approve?, reject? }], pendingTotal, note }
function actionsBlock(info) {
  const btn = (link, bg) => (link
    ? `<a href="${esc(link.url)}" style="display:inline-block;margin:6px 8px 0 0;padding:10px 16px;background:${bg};color:#ffffff;font-family:${SANS};font-size:14px;font-weight:bold;border-radius:4px;text-decoration:none;">${esc(link.label)}</a>`
    : '');
  const pend = info.pending || [];
  const total = info.pendingTotal ?? pend.length;
  const item = (p) => esc(p.title) + (p.approve
    ? ` · <a href="${esc(p.approve)}" style="color:${C.green};font-weight:bold;">Approve</a>`
      + ` · <a href="${esc(p.reject)}" style="color:${C.red};font-weight:bold;">Reject</a>`
    : '');
  const html = (total
    ? `<div style="margin-top:8px;"><strong>Awaiting approval (${total}):</strong><br>${pend.map(item).join('<br>')}`
      + `<div style="color:${C.muted};font-size:12px;">${info.unbuilt ? 'Approve before you Build, or Rebuild afterwards.' : 'Approvals reach this issue only when you Rebuild.'}</div></div>`
    : '<div style="margin-top:8px;">Nothing awaiting approval.</div>')
    + `<div style="margin-top:10px;">${btn(info.send, C.green)}${btn(info.rebuild, C.accentText)}</div>`
    + (info.send ? `<div style="margin-top:6px;color:${C.muted};font-size:12px;">${esc(SEND_NOTE)}</div>` : '')
    + (info.note ? `<div style="margin-top:6px;color:${C.muted};font-size:12px;">${esc(info.note)}</div>` : '');
  const lines = [total ? `Awaiting approval (${total}; ${info.unbuilt ? 'approve before you Build, or Rebuild afterwards' : 'approvals reach this issue only when you Rebuild'}):` : 'Nothing awaiting approval.'];
  for (const p of pend) {
    lines.push(`- ${p.title}`);
    if (p.approve) lines.push(`  Approve: ${p.approve}`, `  Reject: ${p.reject}`);
  }
  if (info.send) lines.push('', `${info.send.label}: ${info.send.url}`, SEND_NOTE);
  if (info.rebuild) lines.push(`${info.rebuild.label}: ${info.rebuild.url}`);
  if (info.note) lines.push(info.note);
  return { html, text: lines.join('\n') };
}

// Preview copy for Jon: a banner with the buttons above the issue. Never part of the hash.
// info: { testTo, status, ...actions.buttons() }; testTo blank = no test copy was sent
// (the admin panel's Test send).
// info.warning (optional): a line for the preview only, e.g. waitruns.js's note that
// approval or publish runs were still going; never in the subscriber copy or the hash.
function wrapPreview(rendered, info) {
  const block = actionsBlock(info);
  const sentLine = info.testTo ? `Test copy sent to ${info.testTo}.` : 'Test send from the admin panel: no test copy.';
  const banner = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:16px 8px 0;">`
    + `<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;background:#ffffff;border:2px solid ${C.accent};">`
    + `<tr><td style="padding:14px 18px;font-family:${SANS};font-size:13px;line-height:1.5;color:${C.ink};">`
    + `<div style="font-size:15px;font-weight:bold;color:${C.accentText};">PREVIEW: not sent to subscribers</div>`
    + `<div>${esc(sentLine)} Status: ${esc(info.status)}. Hash ${esc(rendered.hash.slice(0, 12))}.</div>`
    + (info.warning ? `<div style="margin-top:8px;padding:8px 10px;background:${C.cream};border-left:4px solid ${C.red};color:${C.red};font-weight:bold;">${esc(info.warning)}</div>` : '')
    + block.html
    + `</td></tr></table></td></tr></table>`;
  const textBanner = ['PREVIEW: not sent to subscribers',
    `${sentLine} Status: ${info.status}. Hash ${rendered.hash.slice(0, 12)}.`,
    ...(info.warning ? ['', `WARNING: ${info.warning}`] : []),
    block.text, '', '========', ''].join('\n');
  return {
    subject: `[Preview] ${rendered.subject}`,
    html: rendered.html.replace('<!--PREVIEW-->', banner),
    text: textBanner + rendered.text,
  };
}

module.exports = { subjectFor, subjectStart, subjectOptions, teaserText, render, wrapPreview, actionsBlock, dateParts, UNSUB_MARK };
