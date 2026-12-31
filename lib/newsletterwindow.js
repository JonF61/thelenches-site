'use strict';
// The last event date an issue's Coming up covers: 14 days from the issue date, or later for a quiet
// issue named in newsletterwindow.json (31 Dec 2026, Jon: "very few events, extend to the end of
// Jan"). Shared by newsletter/select.js and ingest/nlissues.js (what Holly tells a sender); the
// panel's Summary (worker/src/admin/summary.js) reads the same JSON. Roadworks keep the 14 days.
const { eventsUntil } = require('./newsletterwindow.json');

const WINDOW_DAYS = 14;

function eventsEnd(issueDate, extended = eventsUntil) {
  const d = new Date(`${issueDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + WINDOW_DAYS - 1);
  const usual = d.toISOString().slice(0, 10);
  const longer = String((extended || {})[issueDate] || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(longer) && longer > usual ? longer : usual;
}

module.exports = { WINDOW_DAYS, eventsEnd };
