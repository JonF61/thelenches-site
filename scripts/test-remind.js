// The Thursday reminder's words and build button (remind.js wording, actions.js unbuilt, render.js actionsBlock).
// Run: node scripts/test-remind.js
'use strict';

const assert = require('assert');
process.env.APPROVAL_SIGNING_KEY = 'test-key-test-key-test-key-test-key';
process.env.WORKER_URL = 'https://worker.example';
const { wording } = require('./newsletter/remind');
const { buttons } = require('./newsletter/actions');
const { actionsBlock } = require('./newsletter/render');

const none = wording('', '7 Jan');
assert.match(none.headline, /hasn't been built yet/);
assert.match(none.subject, /not built yet/);
assert.match(wording('tested', '7 Jan').headline, /hasn't been sent yet/);
assert.match(wording('failed', '7 Jan').headline, /didn't finish building \(status: failed\)/);

const base = { issueDate: '2027-01-07', hash: '', settings: { newsletter_mode: 'live' }, subscribers: [], dns: [], pending: [{ id: 'a', title: 'Quiz', status: 'pending' }] };
const b = buttons({ ...base, unbuilt: true });
assert.equal(b.send, null);
assert.equal(b.rebuild.label, 'Build the newsletter');
assert.equal(buttons(base).rebuild.label, 'Rebuild with approvals');
assert.match(actionsBlock({ ...b, unbuilt: true }).text, /approve before you Build[\s\S]*Build the newsletter: https:/);
assert.match(actionsBlock(buttons(base)).html, /Approvals reach this issue only when you Rebuild\./);
console.log('remind: all passed');
