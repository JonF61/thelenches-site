// scripts/newsletter/select.js
// Chooses what goes into a weekly issue. Pure: no I/O and no clock. Everything is
// computed from the issue date and the inputs, so the same inputs give the same issue.
//
// Rules (plan: "Newsletter send", agreed 2 Oct 2026):
//   Events      every event dated issue date to +13 days (approved/auto Pending + whatson), or to the
//               later date lib/newsletterwindow.json gives a quiet issue (31 Dec 2026, Jon),
//               each at most 3 issues (showings in that extra range not counted); a flyer image at most 2 issues, then text only.
//               A whatson event with "saveTheDate": "YYYY-MM-DD" also appears early, once,
//               in that one issue (after the in-window events, as its date is later).
//               "promoteFrom": "YYYY-MM-DD" + "highlight": "<label>" (15 Dec 2026, Jon): in every
//               issue from that date to the event's own, first in Coming up, outlined with the label.
//   Notices     Pending: never shown and live since the day before the last issue, once.
//               whatson notices: up to 3 issues. There is no News section (21 Oct 2026):
//               Pending rows categorised "news" and any whatson "news" are notices, and a
//               whatson notice already shown once as news (old key) is not repeated.
//               Evesham Journal signposts (lib/sources.js) are notices too: title, one
//               line, link, and the source as meta.
//   (model.news is always empty; render.js keeps it only so older snapshots still render.)
//   Roads       one.network Pending rows (and feed road closure stories) starting in the 14-day window (up to 3 issues),
//               or new as for Notices (once).
//   Bins        each area's next collection on or after the issue date, within 7 days.
//   Elsewhere   other RSS signposts, new as for Notices, links only, once.
//   Site        sites/<site>/_data/siteupdates.json: a linked line under the header from its
//               "from" date (to "until", if set) until one issue carrying it is sent
//               live. Shadow, canary and test copies don't count, so it stays due.
//   Cartoon     sites/<site>/_data/cartoons.json: the entry keyed by the issue date, picture (its file
//               must be in the repo) and caption, just before Notices; none = nothing (11 Nov 2026).
//   Subject     (11 Nov 2026, Jon) subjectTeaser: the short names (title before " — ") of up to
//               two lead events, the broadest appeal first (16 Dec, Jon: subjectAppeal; highlighted
//               and own-village events up), then those in the issue's first 7 days, then by date; subjectMore when the issue has anything else. render.js puts them in the
//               subject. Older snapshots have no subjectTeaser and keep the date-only subject.
//               subjectOverride (16 Dec, Jon): Settings newsletter_subject for this issue, set from
//               the panel's Subject line card, replaces the names (render.js subjectFor).
//   On this day sites/<site>/_data/onthisday.json: the entry keyed by the issue's MM-DD (any year),
//               one italic line under the header; none = no line (28 Oct 2026).
//   Images      Pending and whatson items: the JPEG copy of an /images/items/*.webp
//               (publish.js makes it; classic Outlook can't show WebP); an event with no
//               image of its own: its Lenches Photos picture (photos.json event: target,
//               as the Events page), else text only.
//   Wording     item text is the rewrite or the submitter's own wording (lib/wording.js).
//   Holiday     items flagged people_in_image or political_commercial are left out.
//   Deadline    with a cutoff (the scheduled Thursday build: Wednesday 18:00 UK), Pending
//               rows received after it are held for next week, automated ones included.
//               A Rebuild passes no cutoff, so late items can be let in deliberately.
// "Shown" counts come from Issues rows with status sent or shadow dated before this
// issue, and for Pending rows also from newsletter_count / flyer_count (whichever is higher).
// Site update keys (s:<key>) count from status sent only.
'use strict';

const crypto = require('crypto');
const { inLenches: inLenchesArea } = require('../../lib/lenches');
const { SITE: THIS_SITE, siteConfig } = require('../../lib/site');
// The "Lenches" badge marks Lenches events in the Lenches' issue only (every event in another
// site's issue is its own; Harvington stage 5a).
const inLenches = (x) => THIS_SITE === 'lenches' && inLenchesArea(x);
const { bodyOf } = require('../../lib/wording');
const { localSource } = require('../../lib/sources');
const { isRoadNews } = require('../../lib/roads');
const anchors = require('../../lib/anchors');
const { isCancelled } = anchors;
const { weekForIssue, closingSoon, atCommittee } = require('../../lib/planning');
const { WINDOW_DAYS, eventsEnd } = require('../../lib/newsletterwindow');

const MAX_APPEARANCES = 3;
const MAX_IMAGE = 2;
// Bingo nights, but not the Christmas hamper callers card (Jon, 11 Nov).
const TEXT_ONLY_TITLES = [/^(?!.*\bhamper\b).*\bbingo\b/i];
const BINS_DAYS = 7;
const DEADLINE_HM = '18:00'; // Wednesday before the issue, UK time (submission guidelines)
const COUNTED = new Set(['sent', 'shadow']);
const SITE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,60}$/i;
const LIVE = new Set(['approved', 'auto']);
const WYCHAVON_LOOKUP = 'https://selfservice.wychavon.gov.uk/wdcroundlookup/';

const str = (v) => String(v ?? '').trim();
// Long items (24 Nov, Jon, after a vicar's letter filled the issue): a body over LONG_BODY characters
// is cut at the end of a sentence near SHORT_BODY, ends "…", and gets `more` = its place on the
// website (lib/anchors.js anchorUrl), shown as "Read more on the website". Older snapshots have no
// `more` and render as before. The website keeps the whole text.
const LONG_BODY = 700;
const SHORT_BODY = 500;
function shortenBody(body) {
  const text = String(body || '');
  if (text.length <= LONG_BODY) return null;
  const head = text.slice(0, SHORT_BODY + 150);
  let cut = -1;
  const re = /[.!?]["'”’)]?(?=\s)|\n\n/g;
  let mm;
  while ((mm = re.exec(head))) {
    const end = mm.index + mm[0].length;
    if (end > SHORT_BODY + 150) break;
    if (end >= 200) { cut = end; if (end >= SHORT_BODY) break; }
  }
  if (cut < 0) {
    const sp = text.lastIndexOf(' ', SHORT_BODY);
    cut = sp > 200 ? sp : SHORT_BODY;
  }
  return `${text.slice(0, cut).trim().replace(/[.,;:]$/, '')}…`;
}
function shortened(item, kind) {
  const body = shortenBody(item.body);
  const more = body && (kind === 'event' ? anchors.eventPageUrl(item) : anchors.anchorUrl(kind, item));
  return more ? { ...item, body, more } : item;
}

function forwardBandFor(cfg) {
  const f = cfg && cfg.forwardBand;
  if (!f || !str(f.heading) || !str(f.body)) return null;
  return { heading: str(f.heading), body: str(f.body), ...(str(f.button) ? { button: str(f.button) } : {}),
    ...(str(f.line) ? { line: str(f.line) } : {}), url: str(f.url) };
}
const truthy = (v) => /^(true|yes|y|1)$/i.test(str(v));
const num = (v) => Number(str(v)) || 0;
const normTitle = (s) => str(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const safeUrl = (u) => (/^(https?:\/\/|mailto:)/i.test(str(u)) ? str(u) : '');
// Code-point comparison: unlike localeCompare it can't vary between machines.
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha1 = (s) => crypto.createHash('sha1').update(s, 'utf8').digest('hex');
const pad2 = (s) => String(s).padStart(2, '0');

// Accepts 2026-10-15, 2026-10-15 09:30 or 15/10/2026 (in case the Sheet reformats).
function ymd(value) {
  const v = str(value);
  let m = v.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}-${pad2(m[2])}-${pad2(m[1])}` : '';
}

// A Sheet timestamp as UK "YYYY-MM-DD HH:MM", or ''. Accepts UK "2026-10-07 18:05",
// "07/10/2026 18:05[:00]", ISO with a zone (converted to UK), or a bare date (00:00).
function minuteKey(value) {
  const v = str(value);
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(v) && /T/.test(v) && !Number.isNaN(Date.parse(v))) {
    const p = {};
    for (const x of new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(Date.parse(v))) p[x.type] = x.value;
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  }
  let m = v.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/);
  if (m) return `${m[1]} ${pad2(m[2])}:${m[3]}`;
  m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,]+(\d{1,2}):(\d{2})/);
  if (m) return `${m[3]}-${pad2(m[2])}-${pad2(m[1])} ${pad2(m[4])}:${m[5]}`;
  const d = ymd(v);
  return d ? `${d} 00:00` : '';
}

function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Submission deadline for an issue: the day before at 18:00 UK ("YYYY-MM-DD HH:MM").
// Regular activities first listed (added, YYYY-MM-DD) in the 7 days before the issue, list order.
// The window ends the day before the issue, so each date falls in exactly one weekly issue and an
// entry is shown as Newly listed / New activity once only (1 Dec, Jon; was 14 days up to the issue).
const REGULARS_NEW_DAYS = 7;
function recentRegulars(list, issueDate) {
  const from = addDays(issueDate, -REGULARS_NEW_DAYS);
  const to = addDays(issueDate, -1);
  return list.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(String(r.added || '')) && r.added >= from && r.added <= to);
}

// A submission's time cell as the site writes times (26 Nov 2026, Jon, after Rimmer read
// "16:00-18:00" in both issues): 24-hour "HH:MM", "HH:MM-HH:MM" or "HH:MM-" become "4pm",
// "4pm to 6pm", "7.30pm"; noon and midnight by name. Anything else is shown as typed.
// An end of 23:59 is a stand-in for "no finish time given", not a real one, so it is dropped
// (10 Dec 2026, Rimmer: "7pm to 11.59pm" for a Tennis Doo whose text says only "from 7pm").
function hm12(h, m) {
  const hh = Number(h); const mm = Number(m);
  if (!(hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59)) return null;
  if (mm === 0 && hh === 12) return 'noon';
  if (mm === 0 && hh === 0) return 'midnight';
  const n = hh % 12 || 12;
  return `${n}${mm ? `.${String(mm).padStart(2, '0')}` : ''}${hh < 12 ? 'am' : 'pm'}`;
}
function niceTime(t) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*(?:(?:-|–|to)\s*(?:(\d{1,2})[:.](\d{2}))?)?\s*$/i.exec(String(t || ''));
  if (!m) return String(t || '').trim();
  const a = hm12(m[1], m[2]);
  const b = m[3] && !(Number(m[3]) === 23 && Number(m[4]) === 59) ? hm12(m[3], m[4]) : '';
  if (!a || b === null) return String(t).trim();
  return b ? `${a} to ${b}` : a;
}

// A Pending notice's last day on the website (3 Dec 2026, Jon: a feed notice received 16 Oct and
// approved 28 Nov reached the 3 Dec draft though the site had hidden it). Mirrors scripts/publish
// windowFor for notices that aren't roadworks: at least 21 days from the decision (or its date if
// later), its end_date instead when it has one, and never past received + 27 (the 4-week shelf life).
// scripts/test-notice-until.js checks the two agree.
const SITE_NOTICE_DAYS = 21;
const SITE_SHELF_DAYS = 28;
function siteNoticeLastDay(row, issueDate) {
  const start = ymd(row.decided_at) || ymd(row.received) || issueDate;
  const date = ymd(row.event_date);
  const min = addDays(start, SITE_NOTICE_DAYS);
  let last = ymd(row.end_date) || (date > min ? date : min);
  const cap = addDays(ymd(row.received) || start, SITE_SHELF_DAYS - 1);
  if (last > cap) last = cap;
  return last;
}

function deadlineFor(issueDate) {
  return `${addDays(issueDate, -1)} ${DEADLINE_HM}`;
}

// whatson items have no ids: key on list + date + title (an edited title is a new item).
function whatsonKey(list, item) {
  return `w:${sha1(`${list}|${ymd(item.date)}|${str(item.title)}`).slice(0, 12)}`;
}

function linkOf(text, url) {
  const u = safeUrl(url);
  return u ? { text: str(text) || 'More details', url: u } : null;
}

// An item's optional second link as { link2 } (spread in), or nothing, so snapshots without one are unchanged.
function link2Of(it) {
  const l = linkOf(it.link2 && it.link2.text, it.link2 && it.link2.url);
  return l && !(it.link && safeUrl(it.link.url) === l.url) ? { link2: l } : {};
}

function binsFor(bins, issueDate) {
  const lookup = WYCHAVON_LOOKUP;
  const collections = ((bins && bins.collections) || [])
    .map((c) => ({ date: ymd(c.date), bins: (c.bins || []).map(str).filter(Boolean), note: str(c.note), notes: (c.notes && typeof c.notes === 'object') ? c.notes : {}, moved: (c.moved && typeof c.moved === 'object') ? c.moved : {} }))
    .filter((c) => c.date && c.bins.length)
    .sort((a, b) => cmp(a.date, b.date));
  const groups = [];
  for (const area of (bins && bins.areas) || []) {
    const offset = num(area.offset);
    // A collection's `moved` map (offset -> date) holds the council's holiday dates (Christmas);
    // `notes` (offset -> text) a note for one collection day only, else `note` goes on them all.
    const dayOf = (x) => ymd(x.moved[String(offset)]) || addDays(x.date, offset);
    const c = collections.find((x) => dayOf(x) >= issueDate);
    // Calendar run out (validTo passed): point to Wychavon instead of guessing.
    if (!c) return { groups: [], lookup, expired: true };
    const date = dayOf(c);
    const id = `${date}|${c.bins.join(',')}`;
    let grp = groups.find((x) => x.id === id);
    if (!grp) {
      grp = { id, date, bins: c.bins, names: [], note: str(c.notes[String(offset)]) || c.note };
      groups.push(grp);
    }
    grp.names.push(str(area.name));
  }
  const limit = addDays(issueDate, BINS_DAYS - 1);
  return {
    groups: groups.filter((x) => x.date <= limit).map(({ id, ...rest }) => rest),
    lookup,
    expired: false,
  };
}

// Due site updates: key s:<key>, never in an earlier issue sent live.
function siteUpdatesFor(siteupdates, issues, issueDate) {
  const sent = new Set();
  for (const r of issues || []) {
    if (str(r.status).toLowerCase() !== 'sent' || !ymd(r.issue_date) || ymd(r.issue_date) >= issueDate) continue;
    for (const k of str(r.item_keys).split(/\s+/)) if (k) sent.add(k);
  }
  const out = [];
  for (const e of (siteupdates && siteupdates.entries) || []) {
    const from = ymd(e.from);
    const until = ymd(e.until);
    const url = safeUrl(e.link);
    if (!SITE_KEY_RE.test(str(e.key)) || !from || !str(e.text) || !url) continue;
    const key = `s:${str(e.key)}`;
    if (from > issueDate || (until && until < issueDate) || sent.has(key)) continue;
    if (out.some((x) => x.key === key)) continue;
    out.push({ key, text: str(e.text), url, from });
  }
  out.sort((a, b) => cmp(a.from, b.from) || cmp(a.key, b.key));
  return out.map(({ from, ...rest }) => rest);
}

// The "On this day" line for the issue's date (MM-DD, any year), or null.
function onThisDayFor(onthisday, issueDate) {
  const e = onthisday && onthisday.entries && onthisday.entries[issueDate.slice(5)];
  const text = str(e && e.text);
  return text ? { text } : null;
}

// The issue's cartoon (sites/<site>/_data/cartoons.json, keyed YYYY-MM-DD): absolute image URL, alt and
// caption, or null when there is none, its caption is blank or its image isn't in the repo. Optional
// `after`: a notice's exact title; render.js then shows the cartoon just below that notice (Jon, 9 Dec).
function cartoonFor(cartoons, issueDate, jpegFor) {
  const e = cartoons && cartoons.entries && cartoons.entries[issueDate];
  const image = str(e && e.image);
  const caption = str(e && e.caption);
  if (!image || !caption || !/^\/images\/[\w./-]+\.jpe?g$/i.test(image) || typeof jpegFor !== 'function') return null;
  const src = jpegFor(image);
  if (!src) return null;
  const after = str(e.after);
  return after ? { src, alt: str(e.alt) || 'Cartoon', caption, after } : { src, alt: str(e.alt) || 'Cartoon', caption };
}

// A one-off feature for the issue (24 Dec 2026, Jon: the Christmas map; sites/<site>/_data/newsletterfeature.json,
// keyed YYYY-MM-DD): `top`, a short message under the masthead, and `bottom`, a picture with a button at the
// end of the issue. null when there is none or the picture isn't in the repo (then neither half shows,
// because the top points to the bottom).
function featureFor(features, issueDate, jpegFor) {
  const e = features && features.entries && features.entries[issueDate];
  const t = (e && e.top) || {};
  const b = (e && e.bottom) || {};
  if (!str(t.heading) || !str(t.text) || !str(b.heading) || !str(b.text)) return null;
  if (!/^\/images\/[\w./-]+\.jpe?g$/i.test(str(b.image)) || !/^\/[\w./-]+$/.test(str(b.url)) || !str(b.button) || typeof jpegFor !== 'function') return null;
  const src = jpegFor(str(b.image));
  if (!src) return null;
  return {
    top: { heading: str(t.heading), text: str(t.text) },
    bottom: { heading: str(b.heading), text: str(b.text), src, alt: str(b.alt) || str(b.heading), url: str(b.url), button: str(b.button), credit: str(b.credit) },
  };
}

// Short name for the subject line: the title before " — " / " – " / " - " (titles are "What — Where").
function shortName(title) {
  return str(String(title || '').split(/\s+[—–-]\s+/)[0]).replace(/[.:;,]+$/, '');
}
const SUBJECT_MAX_NAMES = 2;
const SUBJECT_NAME_MAX = 32; // longer names are left out, so the subject stays readable on a phone

// Broad appeal (16 Dec 2026, Jon, after "Tennis Get together" led the 17 Dec subject): the subject
// names the events that apply to the most people, never one for a small group when anything else is
// on. Each short name scores its words: BROAD +2 (whole-village occasions), MILD +1 (open to all but
// smaller), NICHE -2 (a club's members, a sport, a class or a meeting); +5 for a highlighted event, +3
// for one in this site's own villages. Highest score first, then this week first, then by date.
const BROAD = /\b(?:carols?|fairs?|fayres?|f[eê]tes?|festivals?|markets?|fireworks|bonfire|pantomimes?|panto|concerts?|part(?:y|ies)|celebrations?|re-?opening|opening|open days?|open gardens?|shows?|lights|switch-on|nativity|santa|referendum|elections?|remembrance|jubilee|safari supper|families|family|community|village)\b/gi;
const MILD = /\b(?:quiz|christmas|coffee morning|film|cinema|brass band|music|lunch|supper|dance|ceilidh|plant sale|book sale|jumble|tea|afternoon tea|auction|race night|walk|breakfast|carnival|exhibition|talk)\b/gi;
const NICHE = /\b(?:tennis|bowls|cricket|football|golf|darts|skittles|netball|rugby|badminton|yoga|pilates|zumba|circuits?|fitness|class(?:es)?|club night|members|agm|meetings?|committee|practice|rehearsals?|training|workshops?|stitch|knit(?:ting)?|sewing|crafts?|bridge|whist|toddlers?|baby|mums|u3a|wi|bingo|get[- ]together|group)\b/gi;
const hits = (re, s) => (String(s).match(re) || []).length;
function subjectAppeal(name) {
  return 2 * hits(BROAD, name) + hits(MILD, name) - 2 * hits(NICHE, name);
}
const ownVillages = (e) => (THIS_SITE === 'lenches' ? !!e.lenches : new RegExp(`\\b${THIS_SITE}\\b`, 'i').test(`${e.title} ${e.village || ''}`));

// A cancelled or postponed event never names the issue: "Cancelled: Christmas Fayre, Christmas Bingo
// and more" read as if the Bingo were cancelled too (10 Dec 2026, Rimmer).
function subjectTeaserFor(events, issueDate) {
  const weekEnd = addDays(issueDate, 6);
  const ranked = events.filter((e) => e.date && e.date >= issueDate && !isCancelled(e.title))
    .map((e) => ({ e, name: shortName(e.title) }))
    .filter((x) => x.name && x.name.length <= SUBJECT_NAME_MAX)
    .map((x) => ({ ...x, score: subjectAppeal(x.name) + (x.e.highlight ? 5 : 0) + (ownVillages(x.e) ? 3 : 0) }))
    .sort((a, b) => b.score - a.score
      || (a.e.date <= weekEnd ? 0 : 1) - (b.e.date <= weekEnd ? 0 : 1)
      || cmp(a.e.date, b.e.date) || cmp(a.name, b.name));
  const names = [];
  for (const x of ranked) {
    if (names.length >= SUBJECT_CHOICES) break;
    if (!names.some((n) => n.toLowerCase() === x.name.toLowerCase())) names.push(x.name);
  }
  return names;
}
const SUBJECT_CHOICES = 5; // the panel's Other options are made from the top few (16 Dec, Jon)

// Jon's own subject for one issue (16 Dec 2026, panel Subject line card): Settings newsletter_subject
// "YYYY-MM-DD|words after the date"; another issue's (or none) = the automatic subject.
function subjectOverrideFor(settings, issueDate) {
  const m = /^(\d{4}-\d{2}-\d{2})\|(.+)$/s.exec(str(settings && settings.newsletter_subject));
  return m && m[1] === issueDate ? str(m[2]).replace(/\s+/g, ' ') : '';
}

// Planning this week (25 Nov, Jon): the week's applications, decisions and appeals for the site's
// parishes (site.json planningParishes), from sites/<site>/_data/planning.json (scripts/planning).
// Not counted as items (keys, subject, empty): it is a band, like the bins.
function planningFor(data, issueDate) {
  const parishes = siteConfig().planningParishes;
  if (!data || !Array.isArray(parishes) || !parishes.length) return null;
  const w = weekForIssue(data, issueDate);
  // Comments close soon (28 Nov 2026, Jon): undecided applications whose comments close in the 10 days
  // from the issue date (lib/planning.js closingSoon); only the fields the band shows.
  const closing = closingSoon(data.open, issueDate).map((e) => ({
    ref: e.ref, location: e.location, proposal: e.proposal, link: e.link, consultationEnd: e.consultationEnd,
    daysLeft: e.daysLeft, ...(e.homes ? { homes: e.homes, homesLabel: e.homesLabel } : {}),
  }));
  // Going to planning committee (28 Nov 2026, Jon): committee dates in the 21 days from the issue date.
  const committee = atCommittee(data.open, issueDate).map((e) => ({
    ref: e.ref, location: e.location, proposal: e.proposal, link: e.link, committee: e.committee,
    ...(e.homes ? { homes: e.homes, homesLabel: e.homesLabel } : {}),
  }));
  const extra = { ...(closing.length ? { closing } : {}), ...(committee.length ? { committee } : {}) };
  // No weekly list for this issue yet: the band still carries those boxes on their own.
  if (!w) return Object.keys(extra).length ? { parishes: [...parishes], ...extra } : null;
  return { ...w, parishes: [...parishes], ...extra };
}

function select({ issueDate, pending, whatson, bins, siteupdates, onthisday, cartoons, features, planning, issues, settings, sources, jpegFor, cutoff, photos }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate || '')) throw new Error(`Bad issue date "${issueDate}"`);
  const deadline = str(cutoff);
  if (deadline && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(deadline)) throw new Error(`Bad cutoff "${cutoff}"`);
  const holiday = truthy(settings && settings.holiday_mode);
  const windowEnd = addDays(issueDate, WINDOW_DAYS - 1);
  const inWindow = (d) => d && d >= issueDate && d <= windowEnd;
  // Events only: roadworks keep the 14 days in an extended issue.
  const lastEventDay = eventsEnd(issueDate);
  const inEvents = (d) => d && d >= issueDate && d <= lastEventDay;

  // Earlier published issues only, so rebuilding this issue never counts itself.
  const past = (issues || []).filter((r) => COUNTED.has(str(r.status).toLowerCase())
    && ymd(r.issue_date) && ymd(r.issue_date) < issueDate);
  const shown = new Map();
  const imaged = new Map();
  const tally = (map, cell) => {
    for (const k of new Set(str(cell).split(/\s+/).filter(Boolean))) map.set(k, (map.get(k) || 0) + 1);
  };
  for (const r of past) {
    tally(shown, r.item_keys);
    tally(imaged, r.image_keys);
  }
  // An event's showings beyond its issue's usual 14 days (an extended issue, lib/newsletterwindow.json)
  // don't use up its 3 issues, or it would drop out of the issue just before it happens (2 Jan 2027).
  const extraShowings = (key, date) => past.filter((r) => date > addDays(ymd(r.issue_date), WINDOW_DAYS - 1)
    && date <= eventsEnd(ymd(r.issue_date)) && str(r.item_keys).split(/\s+/).includes(key)).length;
  const lastIssue = past.map((r) => ymd(r.issue_date)).sort(cmp).pop() || addDays(issueDate, -7);
  // From the day before the last issue, so items that missed its Wednesday deadline
  // (held then) still count as new now. Never-shown is what stops repeats.
  const newFrom = addDays(lastIssue, -1);

  const roadSources = new Set((sources || [])
    .filter((s) => /one\.network/i.test(s.match))
    .map((s) => str(s.source).toLowerCase()));
  const isRoad = (row) => roadSources.has(str(row.source).toLowerCase()) || /one\.network/i.test(str(row.from));
  const isRss = (row) => /^rss-/i.test(str(row.id)) || /^rss:/i.test(str(row.message_id));

  const events = [];
  const notices = [];
  const roads = [];
  const elsewhere = [];

  // credit: the caption for a suggested image (Pending image_credit / image.credit), if any.
  function emailImage(url, alt, key, flyerCount, credit, creditUrl) {
    if (!/^\/images\/items\/[A-Za-z0-9_-]{1,100}\.webp$/.test(str(url))) return null;
    if (Math.max(num(flyerCount), imaged.get(key) || 0) >= MAX_IMAGE) return null;
    const src = jpegFor ? jpegFor(str(url)) : '';
    if (!src) return null;
    const img = { src, alt: str(alt) };
    if (str(credit)) {
      img.credit = str(credit).slice(0, 120);
      if (/^https:\/\//i.test(str(creditUrl))) img.creditUrl = str(creditUrl);
    }
    return img;
  }
  // An event with no image of its own: the Lenches Photos picture tagged for it (photos.json
  // targets "event:<words in its title>"), as the Events page shows it (.eleventy.js eventImage).
  // Same appearance limit; its JPEG copy (made by the photos run) must be in the repo.
  const squash = (t) => str(t).toLowerCase().replace(/[^a-z0-9]+/g, '');
  function standingImage(title, key, flyerCount) {
    const t = squash(title);
    if (!t) return null;
    for (const ph of photos || []) {
      const hit = (ph.targets || []).some((x) => {
        const m = String(x).match(/^event:(.+)$/);
        return m && squash(m[1]) && t.includes(squash(m[1]));
      });
      if (!hit || !/^\/images\/photos\/[a-z0-9-]{1,100}\.webp$/.test(str(ph.src))) continue;
      if (Math.max(num(flyerCount), imaged.get(key) || 0) >= MAX_IMAGE) return null;
      const src = jpegFor ? jpegFor(str(ph.src)) : '';
      return src ? { src, alt: str(ph.alt) } : null;
    }
    return null;
  }
  // Text only in the newsletter (Jon, 11 Nov: the bingo posters are repetitive): items whose title
  // matches never carry a picture in the email; the website still shows it.
  const textOnly = (title) => TEXT_ONLY_TITLES.some((re) => re.test(str(title)));
  const imageFor = (row, key) => textOnly(row.title) ? null : emailImage(row.image_url, row.alt_text, key, row.flyer_count, row.image_credit, row.image_credit_url)
    || (str(row.image_url) || str(row.category).toLowerCase() !== 'event' ? null : standingImage(row.title, key, row.flyer_count));
  const whatsonImage = (it, key, isEvent) => textOnly(it.title) ? null : (it.image ? emailImage(it.image.url, it.image.alt, key, 0, it.image.credit, it.image.creditUrl)
    : (isEvent ? standingImage(it.title, key, 0) : null));

  // ---- Pending: approved/auto rows; later rows win, as on the site.
  const byKey = new Map();
  let held = 0;
  for (const r of pending || []) {
    if (!LIVE.has(str(r.status).toLowerCase()) || !str(r.title)) continue;
    if (holiday && (truthy(r.people_in_image) || truthy(r.political_commercial))) continue;
    if (deadline) {
      const rec = minuteKey(r.received);
      if (rec && rec > deadline) { held += 1; continue; }
    }
    byKey.set(`${normTitle(r.title)}|${ymd(r.event_date)}`, r);
  }
  const pendingEvents = new Set();

  for (const row of byKey.values()) {
    const key = `p:${str(row.id)}`;
    const date = ymd(row.event_date);
    const start = ymd(row.decided_at) || ymd(row.received) || issueDate;
    const cat = str(row.category).toLowerCase();
    const count = Math.max(num(row.newsletter_count), shown.get(key) || 0);
    const isNew = count === 0 && start >= newFrom && start <= issueDate;
    const meta = [str(row.village), niceTime(row.event_time), str(row.cost)].filter(Boolean).join(' · ');
    const base = {
      key, title: str(row.title), body: bodyOf(row), meta,
      link: linkOf(row.link_text, row.link_url), date, sortStart: start,
    };
    const link2 = linkOf(row.link2_text, row.link2_url);
    if (link2 && (!base.link || link2.url !== base.link.url)) base.link2 = link2;

    // A notice the website has already taken down (end_date or the 4-week shelf life) stays out.
    const goneFromSite = () => siteNoticeLastDay(row, issueDate) < issueDate;
    const local = localSource(row);
    if (local) {
      if (goneFromSite()) continue;
      if (isNew && base.link) notices.push({ ...base, meta: local, image: null });
      continue;
    }
    // A feed's road closure or roadworks story (e.g. Harvington PC's "Leys Road closure for tree
    // work") goes under Roads with its date and text, not as a bare link under Elsewhere
    // (10 Dec 2026, Jon, from Rimmer's finding).
    if (isRoadNews(row)) {
      if ((inWindow(date) && count < MAX_APPEARANCES) || isNew) roads.push(base);
      continue;
    }
    if (isRss(row)) {
      if (isNew && base.link) elsewhere.push({ key, title: base.title, link: base.link, source: str(row.from) });
      continue;
    }
    if (isRoad(row)) {
      // Works whose end_date is before the issue are over: left out even when new (16 Dec 2026,
      // from Rimmer's finding: one-day Gooms Hill lights on 15 Dec reached the 17 Dec draft).
      if (ymd(row.end_date) && ymd(row.end_date) < issueDate) continue;
      if ((inWindow(date) && count < MAX_APPEARANCES) || isNew) roads.push(base);
      continue;
    }
    if (cat === 'event' && date) {
      if (inEvents(date) && count - extraShowings(key, date) < MAX_APPEARANCES) {
        const lenches = inLenches({ title: row.title, body: base.body, village: row.village });
        // A place line that only says "Lenches" repeats the Lenches badge above it: left out (5 Nov, Jon).
        const meta = lenches ? base.meta.split(' · ').filter((x) => !/^(?:the\s+)?lenches$/i.test(x)).join(' · ') : base.meta;
        events.push({ ...base, meta, lenches, image: imageFor(row, key) });
        pendingEvents.add(`${normTitle(row.title)}|${date}`);
      }
      continue;
    }
    if (isNew && !goneFromSite()) notices.push({ ...base, image: imageFor(row, key) });
  }

  // ---- Hand-written items (sites/<site>/items/, assembled by lib/whatson.js; expired ones already left out).
  const w = whatson || {};
  for (const ev of w.events || []) {
    const date = ymd(ev.date);
    // Save the date: one early appearance in the named issue only.
    const early = ymd(ev.saveTheDate) === issueDate && date > lastEventDay;
    // Highlighted (15 Dec 2026, Jon: the Neighbourhood Plan referendum): "promoteFrom" puts the event
    // in every issue from that date to its own, past the 14-day window and the 3-issue limit.
    const promoted = !!ymd(ev.promoteFrom) && issueDate >= ymd(ev.promoteFrom) && date >= issueDate;
    if ((!inEvents(date) && !early && !promoted) || !str(ev.title)) continue;
    if (pendingEvents.has(`${normTitle(ev.title)}|${date}`)) continue;
    const key = whatsonKey('events', ev);
    if (!promoted && (shown.get(key) || 0) - extraShowings(key, date) >= MAX_APPEARANCES) continue;
    events.push({ key, title: str(ev.title), body: str(ev.body), meta: '', ...(ymd(ev.endDate) > date ? { endDate: ymd(ev.endDate) } : {}), link: linkOf(ev.link && ev.link.text, ev.link && ev.link.url), ...link2Of(ev), date, sortStart: '', lenches: inLenches(ev), image: whatsonImage(ev, key, true), ...(str(ev.highlight) ? { highlight: str(ev.highlight) } : {}) });
  }
  let pins = 0; // pinned notices keep the site's order (lib/whatson.js: "order", then file name)
  for (const it of [...(w.notices || []), ...(w.news || [])]) {
    if (!str(it.title)) continue;
    const key = whatsonKey('notices', it);
    if ((shown.get(key) || 0) >= MAX_APPEARANCES) continue;
    // Converted from news (shown once under its old key): not repeated.
    if (shown.get(whatsonKey('news', it))) continue;
    if (notices.some((x) => x.key === key)) continue;
    notices.push({ key, title: str(it.title), body: str(it.body), meta: '', link: linkOf(it.link && it.link.text, it.link && it.link.url), ...link2Of(it), date: '', sortStart: '', image: whatsonImage(it, key), ...(it.pinned ? { pinned: ++pins } : {}) });
  }

  // ---- Deterministic order.
  // Highlighted events lead Coming up (15 Dec 2026, Jon); the rest by date as before.
  events.sort((a, b) => (b.highlight ? 1 : 0) - (a.highlight ? 1 : 0) || cmp(a.date, b.date) || cmp(a.title, b.title) || cmp(a.key, b.key));
  // Newest Pending items first, then whatson items in title order.
  const newestFirst = (a, b) => cmp(b.sortStart, a.sortStart) || cmp(a.title, b.title) || cmp(a.key, b.key);
  // A hand-written notice with "pinned": true leads the Notices section, as on the site (10 Nov).
  // Several pinned: in the site's order.
  notices.sort((a, b) => ((a.pinned || Infinity) - (b.pinned || Infinity)) || newestFirst(a, b));
  roads.sort((a, b) => cmp(a.date || '9999', b.date || '9999') || cmp(a.title, b.title) || cmp(a.key, b.key));
  elsewhere.sort((a, b) => cmp(a.source, b.source) || cmp(a.title, b.title) || cmp(a.key, b.key));

  const all = [...events, ...notices, ...roads, ...elsewhere];
  const siteUpdates = siteUpdatesFor(siteupdates, issues, issueDate);
  // Site update keys ride in item_keys (Issues tab) so a live send retires them.
  const keys = [...all.map((x) => x.key), ...siteUpdates.map((x) => x.key)];
  const imageKeys = all.filter((x) => x.image).map((x) => x.key);
  const strip = (x) => {
    const { sortStart, pinned, ...rest } = x;
    return rest;
  };

  const subjectChoices = subjectTeaserFor(events, issueDate);
  const subjectTeaser = subjectChoices.slice(0, SUBJECT_MAX_NAMES);
  const subjectOverride = subjectOverrideFor(settings, issueDate);
  return {
    issueDate,
    subjectTeaser,
    subjectMore: all.length > subjectTeaser.length,
    // The next few names in order, for the panel's Other options (not used by render.js).
    subjectChoices,
    ...(subjectOverride ? { subjectOverride } : {}),
    holiday,
    siteUpdates,
    // Each website update links to its own page (25 Nov, Jon: the planning entry linked the home
    // page). Older snapshots lack the flag and keep the one home-page link after the last entry.
    siteUpdateLinks: true,
    onThisDay: onThisDayFor(onthisday, issueDate),
    cartoon: cartoonFor(cartoons, issueDate, jpegFor),
    // Absent without an entry for this issue, and in older snapshots, which render as before.
    ...(featureFor(features, issueDate, jpegFor) ? { feature: featureFor(features, issueDate, jpegFor) } : {}),
    // Planning this week (25 Nov, Jon): the Wychavon weekly list for this site's parishes
    // (lib/planning.js weekForIssue); absent without data, and in older snapshots, which render as before.
    ...(planningFor(planning, issueDate) ? { planning: planningFor(planning, issueDate) } : {}),
    lastIssue,
    // "Forward this" band above Coming up (24 Nov, Jon: Harvington only), from site.json
    // forwardBand; absent for a site without it and in older snapshots, which render as before.
    ...(forwardBandFor(siteConfig()) ? { forward: forwardBandFor(siteConfig()) } : {}),
    cutoff: deadline,
    held,
    events: events.map(strip).map((x) => shortened(x, 'event')),
    // Regular activities (11 Nov, Jon: the full list each week was repetitive): the newsletter shows
    // a button to /regulars/ with the page's count, plus the entries listed in the 7 days before the issue
    // (added), each marked new activity (newActivity) or newly listed. Only the one-line fields go in
    // the snapshot. Snapshots before 11 Nov have no regularsCount and hold the whole list (or, before
    // 28 Oct, a string).
    regularsCount: (w.regularsPage || w.regulars || []).length,
    regulars: recentRegulars(w.regularsPage || w.regulars || [], issueDate).map((r) => {
      const { day, time, what, where, note, link, frequency } = r;
      return { day, time, what, where, note, link, ...(frequency ? { frequency } : {}),
        fresh: r.newActivity ? 'new' : 'listed',
        ...(anchors.regularHasDetails(r) ? { more: anchors.regularUrl(r) } : {}) };
    }),
    news: [],
    notices: notices.map(strip).map((x) => shortened(x, 'notice')),
    roads: roads.map(strip),
    bins: binsFor(bins, issueDate),
    elsewhere,
    keys,
    imageKeys,
    empty: all.length === 0,
  };
}

module.exports = {
  subjectAppeal,
  niceTime, siteNoticeLastDay, forwardBandFor, shortenBody, LONG_BODY, shortName, select, whatsonKey, ymd, addDays, minuteKey, deadlineFor };
