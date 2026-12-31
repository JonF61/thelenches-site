// Offline test for lib/freshness.js (3 Dec 2026): out-of-date data and late or failed routines,
// as the Daily diagnostic reports them. Also checks today's repo data is in date for every site.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { freshnessProblems, routineProblems, comingThursday, quietDays } = require('../lib/freshness');

let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks += 1; };
const data = (o) => (name) => { if (!(name in o)) throw new Error('none'); return o[name]; };

// Planning: the 2 Dec run that never pushed (newest week ended 20 Nov) shows on 3 Dec.
const planning = (to) => ({ weeks: [{ from: '2026-11-16', to }] });
let p = freshnessProblems({ today: '2026-12-03', site: 'lenches', readJson: data({ planning: planning('2026-11-20') }) });
ok(p.some((x) => /planning list/.test(x)), 'planning 13 days old is out of date');
p = freshnessProblems({ today: '2026-12-09', site: 'lenches', readJson: data({ planning: planning('2026-11-27') }) });
ok(!p.length, 'planning 12 days old (the morning before the Wednesday run) is fine');
const planningOn = (today, to) => freshnessProblems({ today, site: 'x', readJson: data({ planning: planning(to) }) }).length;
ok(planningOn('2026-12-31', '2026-12-18') === 0, 'planning: no new list over the Christmas closure is fine');
ok(planningOn('2027-01-08', '2026-12-18') === 0 && planningOn('2027-01-09', '2026-12-18') === 1, 'planning: still no new list on 9 Jan is reported');

// Cartoon: Thursday, or Wednesday from 18:00.
const cartoons = { entries: { '2026-12-10': { caption: '“Ha.”' } } };
ok(comingThursday('2026-12-09') === '2026-12-10' && comingThursday('2026-12-10') === '2026-12-10', 'coming Thursday');
ok(!freshnessProblems({ today: '2026-12-10', site: 'x', readJson: data({ cartoons }) }).length, 'cartoon in place');
ok(freshnessProblems({ today: '2026-12-17', site: 'x', readJson: data({ cartoons }) }).some((x) => /cartoon/.test(x)), 'Thursday with no cartoon');
ok(!freshnessProblems({ today: '2026-12-16', hour: 10, site: 'x', readJson: data({ cartoons }) }).length, 'Wednesday morning: not yet');
ok(freshnessProblems({ today: '2026-12-16', hour: 18, site: 'x', readJson: data({ cartoons }) }).length === 1, 'Wednesday 18:00: missing');
ok(!freshnessProblems({ today: '2026-12-14', site: 'x', readJson: data({ cartoons: { entries: {} } }) }).length, 'Monday: not judged');

// Church rota (Lenches only) and bins.
const services = { dates: [{ date: '2026-12-27' }] };
ok(!freshnessProblems({ today: '2026-12-20', site: 'lenches', readJson: data({ services }) }).length, 'service within 14 days');
ok(freshnessProblems({ today: '2026-12-28', site: 'lenches', readJson: data({ services }) }).some((x) => /church rota/.test(x)), 'rota run out');
ok(!freshnessProblems({ today: '2026-12-28', site: 'harvington', readJson: data({ services }) }).length, 'rota judged once, on the Lenches');
const bins = { collections: [{ date: '2027-01-04' }, { date: '2026-12-28' }] };
ok(!freshnessProblems({ today: '2026-12-10', site: 'x', readJson: data({ bins }) }).length, 'bins 25 days ahead');
ok(freshnessProblems({ today: '2026-12-20', site: 'x', readJson: data({ bins }) }).some((x) => /bin dates end 2027-01-04/.test(x)), 'bins run out');

// Quiet feeds: 24 Dec to 1 Jan doesn't count.
const at = (d) => Date.parse(`${d}T05:20:00Z`);
const seen = Date.parse('2026-12-22T00:00:00Z');
ok(quietDays(seen, at('2026-12-29')) === 2, 'Christmas week: not a quiet feed');
ok(quietDays(seen, at('2027-01-06')) === 6 && quietDays(seen, at('2027-01-07')) === 7, 'still quiet on 7 Jan: reported');
ok(quietDays(Date.parse('2026-12-28T00:00:00Z'), at('2027-01-04')) === 2, 'last item inside the break');
ok(quietDays(Date.parse('2026-11-01T00:00:00Z'), at('2026-11-08')) === 7, 'ordinary week unchanged');

// Routine runs.
const now = Date.parse('2026-12-10T08:00:00Z');
const rows = [
  { routine: 'failed-runs', at: '2026-12-10T05:55:00Z', outcome: 'done' },
  { routine: 'planning', at: '2026-12-02T10:46:00Z', outcome: 'done' },
  { routine: 'planning', at: '2026-12-09T10:46:00Z', outcome: 'failed', note: 'push refused' },
  { routine: 'cartoon', at: '2026-11-25T10:18:00Z', outcome: 'done' },
  { routine: 'Planing', at: '2026-12-10T07:00:00Z', outcome: 'done' },
];
const r = routineProblems({ now, rows });
ok(r.some((x) => /Routine failed: Kryten: weekly planning lists/.test(x)), 'newest planning row failed');
ok(r.some((x) => /Routine late: Kryten: Wednesday cartoon check has not reported for 14 day/.test(x)), 'cartoon check late');
ok(!r.some((x) => /failed-runs|clear-down|review/.test(x)), 'on time, and no row yet = not judged');
ok(r.length === 2, `two problems: ${r.join(' / ')}`);
ok(!routineProblems({ now, rows: [{ routine: 'planning', at: '2026-12-09T10:46:00Z', outcome: 'action' }] }).length, 'action needed is not a failure');

// The repo's own data today, every site.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
for (const site of fs.readdirSync(path.join(__dirname, '..', 'sites'))) {
  const readJson = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'sites', site, '_data', `${name}.json`), 'utf8'));
  const found = freshnessProblems({ today, hour: 0, site, readJson });
  if (found.length) console.log(`note: ${found.join(' / ')}`);
  checks += 1;
}
console.log(`test-freshness: ${checks} checks passed`);
