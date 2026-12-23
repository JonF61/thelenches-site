// The newsletter's Bins this week line: each collection day gets its own note at Christmas
// (`notes`, offset -> text), else the collection's shared `note` (Rimmer, 23 Dec 2026).
// Run: node scripts/test-bin-notes.js
const assert = require('assert');
const { select } = require('./newsletter/select.js');

const bins = {
  areas: [{ name: 'Church Lench', offset: 0 }, { name: 'Rous Lench', offset: 4 }],
  collections: [
    { date: '2026-12-21', bins: ['green'], moved: { 0: '2026-12-19', 4: '2026-12-24' }, note: 'Shared note' },
    { date: '2026-12-28', bins: ['black'], moved: { 4: '2027-01-02' }, notes: { 0: 'Monday as normal', 4: 'Friday to Saturday' } },
    { date: '2027-01-04', bins: ['green'] },
    { date: '2027-01-11', bins: ['black'] },
  ],
};
const lines = (issueDate) => select({
  issueDate, bins, pending: [], whatson: { events: [], notices: [] }, siteupdates: {},
  onthisday: { entries: {} }, issues: [], settings: {}, sources: [], jpegFor: () => '', cutoff: `${issueDate} 06:00`, photos: [],
}).bins.groups.map((g) => `${g.names.join(', ')} ${g.date} ${g.note}`);

assert.deepStrictEqual(lines('2026-12-24'), ['Church Lench 2026-12-28 Monday as normal', 'Rous Lench 2026-12-24 Shared note']);
assert.deepStrictEqual(lines('2026-12-31'), ['Church Lench 2027-01-04 ', 'Rous Lench 2027-01-02 Friday to Saturday']);
console.log('ok: bin notes');
