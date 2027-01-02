// worker/test/mcp.test.mjs: the read-only Claude connector (POST /mcp, src/mcp.js). Who gets in
// (its own Access audience, never the panel's), the MCP answers, that only the named columns
// leave, and that nothing but reads ever reaches Google. Google and Access are mocked.
// Run: node --test worker/test/mcp.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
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
  ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: 'aud-panel', MCP_ACCESS_AUD: MCP_AUD, ADMIN_EMAILS: ADMIN, SHEET_ID: 'lenches-sheet', REPO: 'owner/repo', DISPATCH_TOKEN: 'gh',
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
const google = [];
const github = [];
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.pathname === '/cdn-cgi/access/certs') return Response.json({ keys: [jwk] });
  if (url.href === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'goog', expires_in: 3600 });
  if (url.hostname === 'api.github.com') {
    github.push({ method: init.method || 'GET', path: url.pathname });
    if (url.pathname.endsWith('/git/trees/main')) return Response.json({ tree: [{ type: 'blob', path: 'sites/lenches/items/events/quiz.json' }, { type: 'blob', path: 'lib/quiz.js' }, { type: 'tree', path: 'quiz' }] });
    if (url.pathname === '/search/code') { assert.ok(url.searchParams.get('q').includes('repo:owner/repo')); return new Response('', { status: 403 }); }
    if (url.pathname.includes('/contents/')) return Response.json({ type: 'file', content: Buffer.from('é'.repeat(30000)).toString('base64') });
  }
  google.push({ method: init.method || 'GET', path: url.pathname });
  if (!url.pathname.endsWith('/values:batchGet')) throw new Error(`unexpected ${url.href}`);
  return Response.json({ valueRanges: url.searchParams.getAll('ranges').map((r) => ({ values: TABLES[r.match(/^'(.+)'!/)[1]] })) });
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
  assert.deepEqual(tools.map((t) => t.name), ['overview', 'search', 'find_files', 'read_file']);
  assert.ok(TOOLS.every((t) => t.annotations.readOnlyHint === true));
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
