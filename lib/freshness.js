// lib/freshness.js
// "Check the result, not the run" (3 Dec 2026, Jon, after the 2 Dec planning routine reported
// success but never pushed): what must be up to date, and by when. Pure functions, no network:
// the Daily diagnostic (scripts/diagnostic) turns each returned string into a problem line, and
// Kryten's daily check works through those lines (fix it, or ACTION NEEDED to Jon).
//
// freshnessProblems({ today, hour, site, readJson }): data in the repo.
//   Planning   the newest Wychavon weekly list ended more than PLANNING_MAX_DAYS ago (the
//              Wednesday run adds the week that ended the Friday before: at most 12 days old),
//              leaving out 24 Dec to 1 Jan, when the council publishes no lists.
//   Cartoon    Wednesday from CARTOON_WED_HOUR and on Thursday: the coming issue has no cartoon.
//   Church     (Lenches only: services.json is read by both sites) no service date in the next
//              CHURCH_DAYS days.
//   Bins       the collections list ends within BINS_DAYS.
// routineProblems({ now, rows }): the Routine runs tab (routine, at, outcome, note), one row per
//   scheduled Claude session run, written by the session itself through /k. A routine is late when
//   its newest row is older than its cadence allows, and failed when that row's outcome is failed.
//   A routine with no row yet is not judged (so a new one doesn't alarm before its first run).
'use strict';

const PLANNING_MAX_DAYS = 12;
const CARTOON_WED_HOUR = 18;
const CHURCH_DAYS = 14;
const BINS_DAYS = 21;

// Scheduled Claude sessions (claude.ai scheduled tasks) and how stale their last row may be.
const ROUTINES = {
  'failed-runs': { hours: 27, what: 'Kryten: daily failed-runs check' },
  'clear-down': { hours: 27, what: 'Dev tasks clear-down' },
  'planning': { hours: 8 * 24 + 3, what: 'Kryten: weekly planning lists' },
  'cartoon': { hours: 8 * 24 + 3, what: 'Kryten: Wednesday cartoon check' },
  'review': { hours: 8 * 24 + 3, what: 'Kryten: weekly review' },
  'rimmer-fixes': { hours: 27, what: 'Kryten: Rimmer fixes' },
};
const ROUTINE_HEADERS = ['routine', 'at', 'outcome', 'note'];
const OUTCOMES = ['done', 'action', 'failed'];

const addDays = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday … 4 Thursday
const comingThursday = (day) => addDays(day, (4 - weekday(day) + 7) % 7);

function freshnessProblems({ today, hour = 0, site, readJson }) {
  const out = [];
  const read = (name) => { try { return readJson(name); } catch { return null; } };

  const planning = read('planning');
  if (planning && Array.isArray(planning.weeks)) {
    const newest = (planning.weeks[0] || {}).to || '';
    if (!newest || quietDays(Date.parse(`${newest}T00:00:00Z`), Date.parse(`${today}T00:00:00Z`)) > PLANNING_MAX_DAYS) {
      out.push(`Out of date (${site}): planning list, newest week ended ${newest || 'never'}; run scripts/planning from a cloud session`);
    }
  }

  const dow = weekday(today);
  if (dow === 4 || (dow === 3 && hour >= CARTOON_WED_HOUR)) {
    const issue = comingThursday(today);
    const cartoons = read('cartoons');
    const e = cartoons && cartoons.entries && cartoons.entries[issue];
    if (cartoons && cartoons.entries && (!e || !String(e.caption || '').trim())) out.push(`Out of date (${site}): no cartoon for the ${issue} issue`);
  }

  if (site === 'lenches') {
    const services = read('services');
    if (services && Array.isArray(services.dates)) {
      const until = addDays(today, CHURCH_DAYS);
      if (!services.dates.some((d) => d.date >= today && d.date <= until)) {
        out.push(`Out of date (lenches): church rota has no service in the next ${CHURCH_DAYS} days (arch-rota skill)`);
      }
    }
  }

  const bins = read('bins');
  if (bins && Array.isArray(bins.collections) && bins.collections.length) {
    const last = bins.collections.map((c) => c.date).sort().pop();
    if (last < addDays(today, BINS_DAYS)) out.push(`Out of date (${site}): bin dates end ${last}`);
  }
  return out;
}

function routineProblems({ now, rows }) {
  const out = [];
  const newest = {};
  for (const r of rows || []) {
    const name = String(r.routine || '').trim().toLowerCase();
    const at = Date.parse(String(r.at || '').trim());
    if (!ROUTINES[name] || Number.isNaN(at)) continue;
    if (!newest[name] || at >= newest[name].at) newest[name] = { at, outcome: String(r.outcome || '').trim().toLowerCase() };
  }
  for (const [name, cfg] of Object.entries(ROUTINES)) {
    const n = newest[name];
    if (!n) continue;
    const ageH = (now - n.at) / 3600000;
    if (ageH > cfg.hours) out.push(`Routine late: ${cfg.what} has not reported for ${Math.floor(ageH / 24)} day(s)`);
    else if (n.outcome === 'failed') out.push(`Routine failed: ${cfg.what} (see its Routine runs note)`);
  }
  return out;
}

// Whole days a news feed or the planning lists have been quiet, leaving out 24 Dec to 1 Jan, when
// council and other offices are shut (false alarms: 29 Dec 2026, the county council's feed, last
// item 22 Dec; 31 Dec 2026, Wychavon's planning lists, newest still 14-18 Dec).
const DAY_MS = 24 * 60 * 60 * 1000;
function quietDays(lastMs, nowMs) {
  let ms = nowMs - lastMs;
  for (let y = new Date(lastMs).getUTCFullYear(); y <= new Date(nowMs).getUTCFullYear() + 1; y += 1) {
    const from = Math.max(lastMs, Date.UTC(y - 1, 11, 24));
    const to = Math.min(nowMs, Date.UTC(y, 0, 2));
    if (to > from) ms -= to - from;
  }
  return Math.floor(ms / DAY_MS);
}

module.exports = { quietDays, freshnessProblems, routineProblems, ROUTINES, ROUTINE_HEADERS, OUTCOMES, comingThursday,
  PLANNING_MAX_DAYS, CARTOON_WED_HOUR, CHURCH_DAYS, BINS_DAYS };
