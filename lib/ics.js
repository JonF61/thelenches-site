// lib/ics.js
// "Add to calendar" files for the Events page (30 Oct 2026). lib/calendarpage.js (each site's calendar.11ty.js) writes one
// /calendar/<event id>.ics per upcoming event at build; events.njk links to it under each event.
// Events have no time field, so startTime() reads the first clear time from the body text
// ("from 7.30pm", "10am to noon", "2 to 4pm", "6.30 for 7pm"); with none, or for a multi-day
// event, the entry is all-day. A start with no end time shows the start only (Jon, 28 Dec 2026; was one hour). Times are floating
// (local, no time zone), which every calendar app shows as UK time for UK readers.

// The site's own name and domain in calendar entries (site.json; Harvington stage 5a): "The Lenches
// Website" and thelenches.org.uk for the Lenches, as before.
const CFG = require('./site').siteConfig();
const WEBSITE = `${/^the\s/i.test(String(CFG.name || '')) ? CFG.name : `The ${CFG.name || 'Lenches'}`} Website`;
const DOMAIN = String(CFG.domain || 'thelenches.org.uk');
const NUM = String.raw`(\d{1,2})(?:[.:](\d{2}))?`;
const MER = String.raw`(am|pm|noon|midday|midnight)`;
// Separator: a dash, "to", "and" (only in "between X and Y"), or "for" ("7.30 for 8pm": start X, no end).
const RANGE = new RegExp(String.raw`(between\s+)?\b${NUM}\s*(am|pm)?\s*(-|–|—|to|and|for(?: an?)?)\s*(?:${NUM})?\s*${MER}`, 'i');
const SINGLE = new RegExp(String.raw`\b${NUM}\s*(am|pm)\b|\b(noon|midday)\b`, 'i');
// "until midnight" (20 Dec 2026, Rimmer: the New Year's Eve party's calendar entry ended at 8.30pm)
// is 24:00, written as 00:00 on the next day; a bare "midnight" is never taken as a start.
// A finish time written apart from the start ("eyes down is at 8pm, finishing at 11pm"; 16 Dec 2026,
// from Rimmer's finding: the Christmas bingo's calendar entry ended an hour after 7.15pm).
const FINISH = new RegExp(String.raw`\b(?:finish(?:es|ing)?|ends?|ending|until|till|closes?|closing)\s+(?:at\s+)?(?:about\s+|around\s+)?(?:${NUM}\s*)?${MER}`, 'gi');
function finishAfter(t, start) {
  for (const f of t.matchAll(FINISH)) {
    if (!f[1] && !/^(noon|midday|midnight)$/i.test(f[3])) continue; // "until pm" is no time
    const end = toMinutes(f[1] || 12, f[2], f[3]);
    if (end > start && end <= 24 * 60) return end;
  }
  return null;
}

function toMinutes(h, m, mer) {
  mer = (mer || '').toLowerCase();
  if (mer === 'noon' || mer === 'midday') return 12 * 60 + (m || 0);
  if (mer === 'midnight') return 24 * 60;
  h = Number(h) % 12;
  if (mer === 'pm') h += 12;
  return h * 60 + Number(m || 0);
}

// { start, end } in minutes after midnight, end may be null; null if no clear time.
function startTime(text) {
  const t = String(text || '');
  const r = RANGE.exec(t);
  if (r) {
    const [, between, h1, m1, mer1, sep, h2, m2, mer2] = r;
    const endMer = mer2.toLowerCase();
    const end = h2 ? toMinutes(h2, m2, endMer) : toMinutes(12, 0, endMer);
    // "2 to 4pm" takes pm from the end; "10 to 2pm" (start later on the clock) takes am.
    let start = toMinutes(h1, m1, mer1 || (endMer === 'noon' || endMer === 'midday' ? 'am' : endMer === 'midnight' ? 'pm' : endMer));
    if (!mer1 && start > end) start -= 12 * 60;
    const word = sep.toLowerCase();
    const joined = word !== 'and' || between; // "and" only joins a range after "between"
    if (joined && start >= 0 && start < 24 * 60 && end > start && end <= 24 * 60) return { start, end: word.startsWith('for') ? finishAfter(t, start) : end };
  }
  const s = SINGLE.exec(t);
  if (!s) return null;
  const start = s[4] ? 12 * 60 : toMinutes(s[1], s[2], s[3]);
  return { start, end: finishAfter(t, start) };
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (iso) => iso.replace(/-/g, '');
const hhmm = (min) => pad(Math.floor(min / 60)) + pad(min % 60) + '00';
function nextDay(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// Fold lines at 75 octets (RFC 5545), not splitting a UTF-8 character.
function fold(line) {
  const out = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

// The venue is the part of the title after " — " (titles are "What — Where").
const locationOf = (title) => (String(title).split(' — ')[1] || '').trim();

// The event's times, as the .ics and the Google Calendar link both use them: timed (start and end
// as YYYYMMDDTHHMMSS, local UK time; end = start when no finish is given, never a made-up one) or all-day (YYYYMMDD, end the day after the last day).
function eventTimes(e) {
  const time = e.endDate && e.endDate !== e.date ? null : startTime(e.body);
  if (time) {
    const end = time.end != null ? time.end : time.start;
    const endAt = end >= 24 * 60 ? `${ymd(nextDay(e.date))}T000000` : `${ymd(e.date)}T${hhmm(end)}`;
    return { allDay: false, start: `${ymd(e.date)}T${hhmm(time.start)}`, end: endAt };
  }
  return { allDay: true, start: ymd(e.date), end: ymd(nextDay(e.endDate || e.date)) };
}

const describe = (e, url) => String(e.body || '') + (e.link && e.link.url ? `\n\n${e.link.text || 'More'}: ${e.link.url}` : '') + `\n\n${WEBSITE}: ${url}`;

// "Google Calendar" link (5 Nov 2026): a downloaded .ics opens in the PC's own calendar app,
// never in Google Calendar on the web, so this opens Google's new-event page already filled in.
// Times are UK time (ctz). The description is cut short so the link stays a sensible length.
function googleCalendarUrl(e, { url }) {
  const t = eventTimes(e);
  let details = describe(e, url);
  if (details.length > 1200) details = String(e.body || '').slice(0, 1000).replace(/\s+\S*$/, '') + `…\n\n${WEBSITE}: ${url}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: String(e.title || ''), dates: `${t.start}/${t.end}`, details });
  const loc = locationOf(e.title);
  if (loc) q.set('location', loc);
  if (!t.allDay) q.set('ctz', 'Europe/London');
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

function eventIcs(e, { id, url, stamp = new Date() }) {
  const t = eventTimes(e);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${WEBSITE}//Events//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${id}@${DOMAIN}`,
    `DTSTAMP:${stamp.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
  ];
  // No DTEND when no finish is given: the entry is then just its start time (RFC 5545).
  if (!t.allDay) lines.push(`DTSTART:${t.start}`, ...(t.end !== t.start ? [`DTEND:${t.end}`] : []));
  else lines.push(`DTSTART;VALUE=DATE:${t.start}`, `DTEND;VALUE=DATE:${t.end}`);
  lines.push(`SUMMARY:${esc(e.title)}`);
  const loc = locationOf(e.title);
  if (loc) lines.push(`LOCATION:${esc(loc)}`);
  lines.push(`DESCRIPTION:${esc(describe(e, url))}`);
  lines.push(`URL:${url}`, 'END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { startTime, eventIcs, googleCalendarUrl, locationOf };
