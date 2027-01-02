// worker/test/mcp.test.mjs: the Village panel's link (POST /mcp, src/mcp.js). Who gets in
// (its own Access audience, never the panel's), the MCP answers, that only the named columns
// leave, that look-ups only read, and that a decision needs the page's key and an unchanged row. Google and Access are mocked.
// Run: node --test worker/test/mcp.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import worker from '../src/index.js';
import { panelKey } from '../src/admin/csrf.js';
import { TABS, TOOLS, cleanPath, show } from '../src/mcp.js';

const TEAM = 'lenches.cloudflareaccess.com';
const MCP_AUD = 'aud-mcp';
const ADMIN = 'admin@example.org';
const enc = new TextEncoder();
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : new Uint8Array(x)).toString('base64url');
const rsa = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const good = await rsa();
const other = await rsa();
const jwk = { ...(await crypto.subtle.exportKey('jwk', good.publicKey)), kid: 'k1' };
const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey('pkcs8', good.privateKey)).toString('base64')}\n-----END PRIVATE KEY-----\n`;
const jwt = async (over = {}, key = good) => {
  const body = `${b64(JSON.stringify({ alg: 'RS256', kid: 'k1' }))}.${b64(JSON.stringify({ aud: [MCP_AUD], iss: `https://${TEAM}`, email: ADMIN, exp: Date.now() / 1000 + 600, ...over }))}`;
  return `${body}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key.privateKey, enc.encode(body)))}`;
};
const env = (over = {}) => ({
  ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'aud-panel', MCP_ACCESS_AUD: MCP_AUD, ADMIN_EMAILS: ADMIN, SHEET_ID: 'lenches-sheet', REPO: 'owner/repo', DISPATCH_TOKEN: 'gh', APPROVAL_SIGNING_KEY: 'sign', GMAIL_USER: 'team@example.org',
  GOOGLE_SA_KEY: JSON.stringify({ client_email: 'sa@example.iam.gserviceaccount.com', private_key: pem }), ...over,
});

const TABLES = {
  Pending: [['status', 'title', 'received', 'people_ok', 'own_text', 'from'],
    ['pending', 'Quiz night', '2027-01-01', 'secret-a', 'secret-b', 'a@example.org'],
    ['published', 'Old fair', '2026-12-01', '', '', 'b@example.org'],
    ['pending', 'Coffee morning', '2027-01-02', '', '', 'c@example.org']],
  Replies: [['status', 'to', 'subject', 'body', 'created_at', 'thread_id'], ['awaiting', 'a@example.org', 'Quiz', 'x'.repeat(3000), '2027-01-01', 'secret-t'], ['sent', 'b@example.org', 'Fair', 'Done', '2026-12-02', '']],
  Issues: [['issue_date', 'status', 'subject', 'snapshot'], ['2026-12-31', 'sent', 'New year', 'secret-s']],
  Health: [['date', 'status', 'summary'], ['2027-01-02', 'ok', 'All fine']],
  Subscribers: [['email', 'status'], ['s1@example.org', 'active'], ['s2@example.org', ''], ['s3@example.org', 'unsubscribed']],
  'Do Not Send': [['email'], ['s2@example.org']],
};
const INBOX_TABLES = {
  Pending: [['id', 'message_id', 'status', 'title', 'summary', 'own_text', 'official', 'people_in_image', 'people_ok', 'image_part_id', 'image_url', 'duplicate', 'notes', 'received', 'secret'],
    ['p1', 'mail0001', 'pending', 'Quiz night', 'A quiz.', '', '', '', '', '', '', '', '', '2027-01-01', 'secret-a'],
    ['p2', 'mail0002', 'pending', 'Council', 'Ours.', 'Theirs.', 'TRUE', '', '', '', '', '', '', '2027-01-02', ''],
    ['p3', 'mail0003', 'pending', 'Fair', 'x', '', '', 'TRUE', '', '2', '', '', '', '2027-01-03', ''],
    ['p4', 'mail0004', 'pending', 'Fete', 'x', '', '', '', '', '', '', '{"key":"k","title":"The fete"}', '', '2027-01-04', ''],
    ['p5', 'mail0005', 'pending', 'Walk', 'x', '', '', '', '', '', 'https://elsewhere.example/a.jpg', '', '', '2027-01-05', ''],
    ['p6', 'mail0006', 'approved', 'Gone', 'x', '', '', '', '', '', '', '', '', '2027-01-06', '']],
  Replies: [['reply_id', 'message_id', 'status', 'type', 'to', 'subject', 'body', 'created_at'],
    ['r1', 'mail0001', 'awaiting', 'question', 'a@example.org', 'Quiz', 'Thank you for this.', '2027-01-01'],
    ['r2', 'mail0002', 'awaiting', 'change', 'b@example.org', 'Change', 'We have changed it.', '2027-01-01'],
    ['r3', 'mail0003', 'waiting', 'question', 'c@example.org', 'Later', '', '2027-01-01']],
};
let tables = null;
const dispatched = [];
const google = [];
const github = [];
globalThis.fetch = async (input, init = {}) => {
  // As Cloudflare Workers do.
  if (init.redirect && !['follow', 'manual'].includes(init.redirect)) throw new TypeError('Invalid redirect value');
  const url = new URL(String(input));
  if (url.pathname === '/cdn-cgi/access/certs') return Response.json({ keys: [jwk] });
  if (url.href === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'goog', expires_in: 3600 });
  if (url.hostname === 'api.github.com') {
    if (url.pathname.endsWith('/dispatches')) { dispatched.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); }
    github.push({ method: init.method || 'GET', path: url.pathname });
    if (url.pathname.endsWith('/git/trees/main')) return Response.json({ tree: [{ type: 'blob', path: 'sites/lenches/items/events/quiz.json' }, { type: 'blob', path: 'lib/quiz.js' }, { type: 'tree', path: 'quiz' }] });
    if (url.pathname === '/search/code') { assert.ok(url.searchParams.get('q').includes('repo:owner/repo')); return new Response('', { status: 403 }); }
    if (url.pathname.includes('/contents/') && url.pathname.includes('/items/events/')) return Response.json({ type: 'file', sha: 's', content: Buffer.from(JSON.stringify({ title: 'Quiz', date: '2027-01-16', body: 'Old words.' })).toString('base64') });
    if (url.pathname.includes('/contents/')) return Response.json({ type: 'file', content: Buffer.from('é'.repeat(30000)).toString('base64') });
  }
  if (url.hostname === 'thelenches.org.uk') return new Response(url.pathname === '/a.jpg' ? 'PIC' : '<p>', { headers: { 'content-type': url.pathname === '/a.jpg' ? 'image/jpeg' : 'text/html' } });
  google.push({ method: init.method || 'GET', path: url.pathname });
  if (tables && url.hostname === 'gmail.googleapis.com') {
    if (url.pathname.includes('/attachments/')) return Response.json({ data: b64('PIC') });
    return Response.json({ payload: { headers: [{ name: 'From', value: 'a@example.org' }, { name: 'Subject', value: 'Quiz' }], parts: [{ partId: '1', mimeType: 'text/plain', body: { data: b64('Their words') } }, { partId: '2', mimeType: 'image/jpeg', filename: 'a.jpg', body: { attachmentId: 'att' } }] } });
  }
  if (tables && init.method === 'POST' && url.pathname.endsWith('/values:batchUpdate')) {
    for (const { range, values } of JSON.parse(init.body).data) {
      const [, tab, col, row] = range.match(/^'?([^'!]+)'?!([A-Z]+)(\d+)/);
      tables[tab][row - 1][col.charCodeAt(0) - 65] = values[0][0];
    }
    return Response.json({});
  }
  if (tables && /\/values\//.test(url.pathname)) return Response.json({ values: tables[decodeURIComponent(url.pathname).match(/'?([^'!/]+)'?!/)[1]] || [] });
  if (!url.pathname.endsWith('/values:batchGet')) throw new Error(`unexpected ${url.href}`);
  return Response.json({ valueRanges: url.searchParams.getAll('ranges').map((r) => ({ values: (tables || TABLES)[r.match(/^'(.+)'!/)[1]] })) });
};
const post = async (body, { token, e = env(), method = 'POST' } = {}) => worker.fetch(new Request('https://approvals.lenches.workers.dev/mcp', {
  method, headers: { 'content-type': 'application/json', ...(token === null ? {} : { 'cf-access-jwt-assertion': token || await jwt() }) }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
}), e, {});
const rpc = async (method, params) => (await (await post({ jsonrpc: '2.0', id: 1, method, params })).json());
const call = async (name, args) => { const r = (await rpc('tools/call', { name, arguments: args })).result; return r.isError ? r : JSON.parse(r.content[0].text); };

test('only the connector\'s own sign-in gets in', async () => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  assert.equal((await post(ping, { e: env({ MCP_ACCESS_AUD: '' }) })).status, 404);
  for (const token of [null, 'x.y.z', await jwt({ aud: ['aud-panel'] }), await jwt({ email: 'stranger@example.org' }), await jwt({ exp: 1 }), await jwt({}, other)]) {
    assert.equal((await post(ping, { token })).status, 403);
  }
  assert.equal(google.length, 0);
  assert.equal((await post(ping)).status, 200);
});

test('a connector token does not open the panel', async () => {
  const r = await worker.fetch(new Request('https://approvals.lenches.workers.dev/admin/api/state', { headers: { 'cf-access-jwt-assertion': await jwt() } }), env(), {});
  assert.equal(r.status, 403);
});

test('protocol: handshake, notifications, tools, errors', async () => {
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-11-25');
  assert.equal((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const { tools } = (await rpc('tools/list')).result;
  assert.deepEqual(tools.map((t) => t.name), ['overview', 'search', 'find_files', 'read_file', 'inbox', 'email', 'picture', 'decide', 'edit_item', 'newsletter', 'newsletter_html', 'newsletter_pictures', 'newsletter_progress', 'entry', 'newsletter_action', 'edit_entry']);
  assert.deepEqual(TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name), ['decide', 'edit_item', 'newsletter_action', 'edit_entry']);
  assert.ok(TOOLS.filter((t) => !t.annotations.readOnlyHint).every((t) => t.annotations.destructiveHint && t.inputSchema.required.includes('key')));
  assert.equal((await rpc('tools/call', { name: 'send' })).error.code, -32602);
  assert.equal((await rpc('nope')).error.code, -32601);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post('x'.repeat(20001))).status, 413);
  assert.equal((await post('', { method: 'GET' })).status, 405);
});

test('overview: what is waiting, newest first, counts only for subscribers', async () => {
  const o = await call('overview', {});
  assert.deepEqual(o.inbox.map((r) => r.title), ['Coffee morning', 'Quiz night']);
  assert.equal(o.inbox_waiting, 2);
  assert.equal(o.replies_waiting, 1);
  assert.equal(o.replies[0].body.length, 601);
  assert.equal(o.active_subscribers, 1);
  assert.equal(o.newsletters[0].subject, 'New year');
  assert.equal(o.health.summary, 'All fine');
  const text = JSON.stringify(o);
  assert.ok(!text.includes('secret-') && !/s[123]@example/.test(text));
});

test('search: words, status, limit, never a hidden column or another tab', async () => {
  assert.deepEqual((await call('search', { tab: 'Pending', query: 'FAIR old' })).rows.map((r) => r.title), ['Old fair']);
  assert.equal((await call('search', { tab: 'Pending', status: 'pending', limit: 1 })).rows.length, 1);
  assert.equal((await call('search', { tab: 'Pending', query: 'secret' })).matches, 0);
  for (const tab of ['Subscribers', 'Contacts', 'Sends', 'constructor', '']) assert.equal((await call('search', { tab })).isError, true, tab);
  assert.equal((await call('overview', { site: 'nowhere' })).isError, true);
  assert.deepEqual(Object.keys(TABS), ['Pending', 'Replies', 'Issues', 'Health']);
  assert.deepEqual(show({ a: '', b: 'x', c: 'y' }, ['a', 'b']), { b: 'x' });
});

test('project files: names, parts, and only this repo', async () => {
  const f = await call('find_files', { query: 'quiz', folder: 'sites/lenches' });
  assert.deepEqual(f.by_name, ['sites/lenches/items/events/quiz.json']);
  assert.ok(f.note, 'a refused contents search still gives names');
  const a = await call('read_file', { path: 'CLAUDE.md' });
  assert.equal(a.text.length, 24000);
  const b = await call('read_file', { path: 'CLAUDE.md', offset: a.next_offset });
  assert.equal(b.text.length, 6000);
  assert.equal(b.next_offset, undefined);
  for (const p of ['../x.md', '/etc/x.md', 'a/../../b.md', 'x.md?ref=y', 'a//b.md', 'photo.jpg', '']) assert.equal((await call('read_file', { path: p })).isError, true, p);
  assert.equal(cleanPath('.github/workflows/ingest.yml'), '.github/workflows/ingest.yml');
  assert.ok(github.every((g) => g.method === 'GET'));
});

test('Harvington reads its own Sheet, and everything was a read', async () => {
  const before = google.length;
  assert.equal((await call('overview', { site: 'harvington' })).site, 'harvington');
  assert.ok(!google[before].path.includes('lenches-sheet'));
  assert.ok(google.length && google.every((g) => g.method === 'GET'));
});

test('an unknown sign-in discovery address is not found', async () => {
  assert.equal((await worker.fetch(new Request('https://approvals.lenches.workers.dev/.well-known/oauth-protected-resource'), env(), {})).status, 404);
});

const fresh = () => { tables = structuredClone(INBOX_TABLES); dispatched.length = 0; google.length = 0; };
const key = await panelKey(env(), ADMIN);

test('inbox: everything waiting, in full, with what can be done to each', async () => {
  fresh();
  const o = await call('inbox', { site: 'lenches' });
  const can = Object.fromEntries(o.items.map((i) => [i.id, i.can.join()]));
  assert.deepEqual(can, { p1: 'approve,reject,done', p2: 'approve_own,approve_rewrite,reject,done', p3: 'reject,done', p4: 'reject,done', p5: 'reject,done' });
  assert.ok(o.items.slice(2).every((i) => i.why));
  assert.deepEqual(o.replies.map((r) => [r.reply_id, r.can.join()]), [['r1', 'approve,edit,reject'], ['r2', 'reject']]);
  assert.deepEqual(o.unwritten, [{ message_id: 'mail0003', to: 'c@example.org' }]);
  assert.ok(!JSON.stringify(o).includes('secret-') && !JSON.stringify(o).includes(key));
  assert.ok(google.every((g) => g.method === 'GET'));
});

test('email and picture: only what is behind something waiting', async () => {
  fresh();
  assert.equal((await call('email', { site: 'lenches', message_id: 'mail0001' })).text, 'Their words');
  for (const message_id of ['mail0006', 'other0001', '../x', '']) assert.equal((await call('email', { site: 'lenches', message_id })).isError, true, message_id);
  const p = await call('picture', { site: 'lenches', id: 'p3' });
  assert.deepEqual([p.type, atob(p.data)], ['image/jpeg', 'PIC']);
  assert.equal((await call('picture', { site: 'lenches', id: 'p1' })).isError, true);
});

test('a decision needs the key, the site and the row exactly as shown', async () => {
  fresh();
  const o = await call('inbox', { site: 'lenches' });
  const p1 = o.items[0];
  const args = { site: 'lenches', kind: 'pending', id: 'p1', version: p1.version, action: 'approve', key };
  for (const bad of [{ key: '' }, { key: undefined }, { key: `${key}x` }, { key: await panelKey(env(), 'other@example.org') }, { version: '' }, { version: 'old' }, { version: undefined }, { site: undefined }, { kind: 'photo' }, { id: 'p6' }, { id: 'nope' }, { action: 'trust' }, { action: 'merge' }]) {
    assert.equal((await call('decide', { ...args, ...bad })).isError, true, JSON.stringify(bad));
  }
  for (const id of ['p3', 'p4', 'p5']) assert.equal((await call('decide', { ...args, id, version: o.items.find((i) => i.id === id).version })).isError, true, id);
  assert.equal((await call('decide', { ...args, kind: 'reply', id: 'r2', version: o.replies[1].version })).isError, true);
  tables.Pending[1][4] = 'Changed in the Sheet';
  assert.match((await call('decide', args)).content[0].text, /has changed since/);
  assert.equal(dispatched.length, 0);
});

test('decisions take the panel\'s own path', async () => {
  fresh();
  const o = await call('inbox', { site: 'lenches' });
  const go = (kind, row, action, more = {}) => call('decide', { site: 'lenches', kind, id: row.id || row.reply_id, version: row.version, key, action, ...more });
  assert.equal((await go('pending', o.items[0], 'approve')).ok, true);
  assert.equal((await go('pending', o.items[1], 'approve_own')).ok, true);
  assert.equal((await go('pending', o.items[3], 'reject', { reason: 'Listed' })).ok, true);
  assert.equal((await go('reply', o.replies[0], 'edit', { body: 'Hi' })).isError, true);
  assert.equal((await go('reply', o.replies[0], 'edit', { body: 'Thank you, it is on the website.' })).ok, true);
  assert.equal((await go('reply', o.replies[1], 'reject')).ok, true);
  assert.equal(dispatched.length, 5);
  assert.ok(dispatched.every((d) => d.event_type === 'approval'), JSON.stringify(dispatched));
  assert.ok(!JSON.stringify(dispatched).includes(key));
});

test('edits save only the named fields, and ticking People OK opens approval', async () => {
  fresh();
  const o = await call('inbox', { site: 'lenches' });
  const p3 = o.items[2];
  const args = { site: 'lenches', id: 'p3', version: p3.version, key };
  for (const bad of [{ changes: { status: 'approved' } }, { changes: {} }, { changes: { title: 'x' }, key: 'no' }, { changes: { title: 'x' }, version: 'old' }]) assert.equal((await call('edit_item', { ...args, ...bad })).isError, true);
  assert.ok(google.every((g) => g.method === 'GET'));
  const r = await call('edit_item', { ...args, changes: { title: 'Winter fair', people_ok: 'yes' } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.item.title, 'Winter fair');
  assert.ok(r.item.can.includes('approve') && r.item.version !== p3.version);
  assert.equal(dispatched.length, 0);
});

test('the key page sits behind the panel\'s sign-in', async () => {
  const get = async (aud) => worker.fetch(new Request('https://approvals.lenches.workers.dev/admin/panel-key', { headers: { 'cf-access-jwt-assertion': await jwt({ aud: [aud] }) } }), env(), {});
  assert.equal((await get(MCP_AUD)).status, 403);
  const ok = await get('aud-panel');
  assert.equal(ok.status, 200);
  assert.ok((await ok.text()).includes(key));
});

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const HTML = `<html><head><style>x</style></head><body><p data-entry="h:events/quiz.json">Quiz on Saturday</p>${'<i>y</i>'.repeat(15000)}</body></html>`;
const nl = (over = {}) => {
  fresh();
  const meta = { as_of: 'T1', issue_date: day(3), mode: 'frozen', status: 'tested', subject: 'S', hash: '0123456789abcdef', send_mode: 'live', send_count: '425', subscribers: '425', ...over };
  tables['Newsletter draft'] = [['key', 'value'], ...Object.entries(meta), ['html_1', deflateSync(HTML).toString('base64')]];
  tables.Rimmer = [['id', 'created_at', 'scope', 'status', 'severity', 'problem'], ['1', '2027-01-02', 'newsletter', 'open', 'problem', 'Wrong day'], ['2', '2027-01-02', 'site', 'open', 'check', 'Other'], ['3', '2027-01-01', 'newsletter', 'dismissed', 'check', 'Old']];
  tables.Issues = [['issue_id', 'issue_date', 'status'], [day(3), day(3), 'tested']];
  tables.Sends = [['issue_id', 'email', 'status'], [day(3), 'secret@example.org', 'sent'], [day(3), 'secret2@example.org', 'queued']];
  tables.Settings = [['', '', '', '', 'key', 'value'], ['', '', '', '', 'newsletter_subject', '']];
  return { site: 'lenches', key, issue_date: meta.issue_date, as_of: 'T1' };
};
const act = async (args, action, more = {}) => call('newsletter_action', { ...args, action, ...more });

test('newsletter: state, words, findings, and its look in parts', async () => {
  nl();
  const o = await call('newsletter', { site: 'lenches' });
  assert.deepEqual(o.can, ['rebuild', 'test', 'send', 'refresh', 'check', 'subject']);
  assert.equal(o.draft.send_count, 425);
  assert.ok(o.text.startsWith('Quiz on Saturday'));
  assert.deepEqual(o.findings.map((f) => f.problem), ['Wrong day']);
  assert.equal((await call('newsletter', { site: 'lenches', brief: true })).text, undefined);
  const a = await call('newsletter_html', { site: 'lenches' });
  const b = await call('newsletter_html', { site: 'lenches', offset: a.next_offset });
  assert.equal(a.html + b.html, HTML);
  assert.equal(b.next_offset, undefined);
  const p = await call('newsletter_progress', { site: 'lenches', issue_date: day(3) });
  assert.deepEqual([p.total, p.sent, p.queued], [2, 1, 1]);
  assert.ok(!JSON.stringify(p).includes('secret'));
  const { pictures } = await call('newsletter_pictures', { urls: ['https://thelenches.org.uk/a.jpg', 'https://thelenches.org.uk/b', 'https://elsewhere.example/a.jpg', 'x'] });
  assert.deepEqual(pictures.map((x) => Boolean(x.data)), [true, false, false, false]);
  assert.equal((await call('newsletter_pictures', { urls: [] })).isError, true);
  assert.ok(google.every((g) => g.method === 'GET') && !dispatched.length);
});

test('newsletter: nothing happens without the key and the very draft shown', async () => {
  const args = nl();
  for (const bad of [{ key: '' }, { key: 'x' }, { site: undefined }, { as_of: 'T0' }, { issue_date: day(4) }]) {
    for (const action of ['send', 'test', 'rebuild', 'subject']) assert.equal((await act({ ...args, ...bad }, action)).isError, true, JSON.stringify(bad) + action);
  }
  assert.equal((await act({ ...args, key: '' }, 'refresh')).isError, true);
  assert.equal((await act(args, 'build')).isError, true, 'already built');
  assert.equal((await act(args, 'nlbuild')).isError, true);
  for (const over of [{ status: 'built' }, { mode: 'live' }, { hash: '' }, { send_mode: '' }, { status: 'sent' }]) assert.equal((await act(nl(over), 'send')).isError, true, JSON.stringify(over));
  assert.equal((await act(nl({ issue_date: day(-2) }), 'send')).isError, true, 'a past issue');
  assert.equal(dispatched.length, 0);
  assert.ok(google.every((g) => g.method === 'GET'));
});

test('newsletter: each button takes the old panel\'s path', async () => {
  let args = nl();
  for (const a of ['rebuild', 'test', 'send', 'refresh', 'check']) assert.equal((await act(args, a)).ok, true, a);
  const [re, te, se, ref, chk] = dispatched;
  assert.ok(re.client_payload && te.client_payload, JSON.stringify(dispatched));
  assert.ok(JSON.stringify(se).includes('0123456789abcdef') && JSON.stringify(se).includes('425'));
  assert.equal(ref.event_type, 'newsletter-draft');
  assert.deepEqual(chk, { event_type: 'rimmer', client_payload: { scope: 'newsletter' } });
  args = nl({ mode: 'live', status: '' });
  assert.equal((await act(args, 'build')).ok, true);
  assert.equal((await act(args, 'subject', { subject: '  Quiz night,  and more ' })).ok, true);
  assert.equal(tables.Settings[1][5], `${day(3)}|Quiz night, and more`);
  assert.deepEqual(dispatched.map((d) => d.event_type).slice(1), ['newsletter-draft']);
  args = nl();
  assert.match((await act(args, 'subject', { subject: 'New' })).message, /rebuilt/);
  assert.equal(dispatched.length, 1);
  assert.equal((await act(args, 'subject', { subject: 'x'.repeat(121) })).isError, true);
});

test('newsletter entries: wording changes need the key and the words as they were', async () => {
  const args = nl();
  const e = { site: 'lenches', entry: 'h:events/quiz.json' };
  const o = await call('entry', e);
  assert.equal(o.fields.find((f) => f.field === 'body').value, 'Old words.');
  const save = (old, k = args.key, field = 'body') => call('edit_entry', { ...e, key: k, changes: [{ field, old, new: 'New words.' }] });
  assert.equal((await save('Old words.', 'no')).isError, true);
  assert.equal((await save('Other')).isError, true);
  assert.equal((await save('Quiz', args.key, 'title')).isError, true);
  assert.equal(dispatched.length, 0);
  const r = await save('Old words.');
  assert.deepEqual([r.ok, r.count, r.rebuild], [true, 1, true]);
  assert.equal(dispatched.length, 1);
});
