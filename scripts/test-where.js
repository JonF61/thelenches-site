// Offline test for "Where in the Lenches?" (11 Nov 2026): select.js whereFor gives this issue's close-up
// and the answer to the latest earlier puzzle (last 14 days); render.js shows them after Notices.
// Usage: node scripts/test-where.js [preview-dir]   (writes where-first.html and where-second.html)
'use strict';

const { SITE_REL, siteConfig } = require('../lib/site.js');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { select } = require('./newsletter/select');
const { render } = require('./newsletter/render');

const ROOT = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, `${SITE_REL}/_data/wherelenches.json`), 'utf8'));
let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };

// Puzzle entries (a note-only entry, 3 Dec 2026, is checked below). Harvington's are on hold
// (onHold, 3 Dec 2026): checked the same way, though the newsletter never reads them.
const puzzles = Object.fromEntries(Object.entries(data.entries).filter(([, e]) => !e.note));
for (const [k, e] of Object.entries({ ...puzzles, ...(data.onHold || {}) })) {
  ok(/^\d{4}-\d{2}-\d{2}$/.test(k), `key ${k}`);
  for (const f of ['puzzle', 'photo']) {
    ok(/^\/images\/[\w./-]+\.jpe?g$/i.test(e[f] || '') && fs.existsSync(path.join(ROOT, SITE_REL, e[f])), `${f} file for ${k}`);
  }
  ok(typeof e.answer === 'string' && e.answer.trim().length > 10, `answer for ${k}`);
}

const SITE = 'https://thelenches.org.uk';
const jpegFor = (u) => (fs.existsSync(path.join(ROOT, SITE_REL, u)) ? `${SITE}${u}` : '');
const base = { pending: [], whatson: { events: [], notices: [{ title: 'Hall car park', body: 'Closed.' }] }, bins: {}, siteupdates: { entries: [] },
  issues: [], settings: {}, sources: [], onthisday: { entries: {} }, wherelenches: data, jpegFor };

// Each site's own first two entries (2 Dec: Harvington has its own puzzles).
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const pool = Object.keys(puzzles).length >= 2 ? puzzles : (data.onHold || {});
const [d1, d2] = Object.keys(pool).sort();
const e1 = pool[d1];
base.wherelenches = { entries: pool };
const first = select({ ...base, issueDate: d1 });
ok(first.where && first.where.puzzle && !first.where.answer, `${d1}: puzzle only`);
const next = select({ ...base, issueDate: d2 });
ok(next.where && next.where.answer && next.where.puzzle && next.where.answer.text === e1.answer, `${d2}: new puzzle and last week's answer`);
const only1 = { entries: { [d1]: e1 } };
const answerOnly = select({ ...base, wherelenches: only1, issueDate: addDays(d1, 7) });
ok(answerOnly.where && answerOnly.where.answer && !answerOnly.where.puzzle, 'no puzzle that week: answer only');
ok(select({ ...base, wherelenches: only1, issueDate: addDays(d1, 21) }).where === null, 'answer not shown after 14 days');
ok(select({ ...base, issueDate: d1, wherelenches: undefined }).where === null, 'no file = null');
ok(select({ ...base, issueDate: d1, jpegFor: () => '' }).where === null, 'missing image = null');

const TITLE = `Where in ${siteConfig().areaName}?`;
ok(/^Where in (the Lenches|Harvington)\?$/.test(TITLE), `heading ${TITLE}`);
const a = render(first);
const b = render(next);
const at = a.html.indexOf(TITLE);
ok(at > a.html.indexOf('>Notices<') && at < a.html.indexOf('>Bins<'), 'after Notices, before Bins');
ok(a.html.includes(path.basename(e1.puzzle)) && !a.html.includes(e1.answer), 'puzzle never gives the answer away');
ok(!/reply/i.test(a.html.slice(at, a.html.indexOf('>Bins<'))), 'no replies asked for');
ok(b.html.includes("LAST WEEK'S ANSWER") && b.html.includes(path.basename(e1.photo)), 'answer with photo');
ok(a.text.includes('See this week\'s close-up:') && b.text.includes(`Last week's answer: ${e1.answer.slice(0, 12)}`), 'text version');
ok(at > 0 && (TITLE === 'Where in the Lenches?' || !/Where in the Lenches/.test(a.html + a.text)), 'heading per site');

// Note instead of a puzzle (3 Dec 2026): shown after last week's answer, never with a puzzle.
const NOTE = 'Would you like more puzzles? Reply Yes to puzzles or No to puzzles.';
const noted = select({ ...base, wherelenches: { entries: { [d1]: e1, [addDays(d1, 7)]: { note: NOTE } } }, issueDate: addDays(d1, 7) });
ok(noted.where && noted.where.answer && !noted.where.puzzle && noted.where.note === NOTE, 'note week: answer and note');
const nr = render(noted);
ok(nr.html.indexOf(NOTE) > nr.html.indexOf("LAST WEEK'S ANSWER") && nr.text.includes(NOTE), 'note rendered after the answer');
ok(!select({ ...base, wherelenches: { entries: { [d1]: { ...e1, note: NOTE } } }, issueDate: d1 }).where.note, 'no note beside a puzzle');
for (const [k, e] of Object.entries(data.entries).filter(([, x]) => x.note)) ok(!e.puzzle && e.note.length > 10, `note entry ${k}`);
if (data.onHold) ok(!Object.keys(data.entries).length, 'Harvington puzzles on hold: none in entries');

const dir = process.argv[2];
if (dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'where-first.html'), a.html);
  fs.writeFileSync(path.join(dir, 'where-second.html'), b.html);
}
console.log(`test-where: ${checks} checks passed`);
