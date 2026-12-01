// worker/src/core.js
// Shared by the signed email links (index.js /a) and the admin panel (admin/): the action
// list, payload checks and the one path to GitHub (decide -> repository_dispatch). The
// panel never has its own approval logic; it builds the same payload and calls decide().

import { DEFAULT_SITE, knownSite } from './sites.js';

export const NL_MODES = ['shadow', 'canary', 'live'];

// action -> [confirm verb, done word, button class]
export const ACTIONS = {
  approve: ['Approve', 'Approved', 'approve'],
  reject: ['Reject', 'Rejected', 'reject'],
  // Pending item dealt with another way (admin panel only): status "done", nothing publishes.
  done: ['Done already', 'Marked done already', 'reject'],
  // Already listed (admin panel only, 3 Nov): add the new details to the existing entry; this item becomes done.
  merge: ['Add details', 'Details being added to the listed item', 'approve'],
  // Already listed (admin panel only, 15 Nov): the organiser's own version replaces the listed
  // entry: this item is approved and the listed one removed, in the one decision.
  replace: ["Replace with the organiser's version", 'Replacing the listed item', 'approve'],
  approve_own: ['Approve with their wording', 'Approved with their wording', 'approve'],
  approve_rewrite: ['Approve with rewrite', 'Approved with our rewrite', 'approve'],
  trust: ['Trust this source', 'Source trusted', 'approve'],
  send: ['Approve and send reply', 'Reply approved', 'approve'],
  skip: ['Reject reply', 'Reply rejected', 'reject'],
  edit: ['Send edited reply', 'Edited reply queued to send', 'approve'],
  redraft: ['Redraft reply', 'Redraft requested', 'approve'],
  close: ['Close, no reply needed', 'Closed', 'reject'],
  nlsend: ['Send newsletter', 'Send started', 'approve'],
  nlbuild: ['Rebuild newsletter', 'Rebuild started', 'approve'],
  // Admin panel only (the Newsletter draft screen; /a refuses them): nlquiet rebuilds and
  // sends nothing; nltest sends only the preview of that build (with its Send button) to Jon.
  nlquiet: ['Rebuild newsletter', 'Rebuild started', 'approve'],
  nltest: ['Test send', 'Test send started', 'approve'],
  unsub: ['Unsubscribe', 'Unsubscribed', 'reject'],
  // Newsletter sign-up confirmation link (/s only; /a refuses it). The id is a Sign-ups row id.
  signup: ['Confirm sign-up', 'Confirmed', 'approve'],
  // Recommend button confirmation link (/r only; /a refuses it). The id is a Recommendations row id.
  rec: ['Confirm recommendation', 'Confirmed', 'approve'],
  // Suggest a tradesperson / somewhere to eat confirmation link (/sg only; /a refuses it). The id
  // is a Listing suggestions row id.
  sug: ['Send suggestion', 'Sent', 'approve'],
  // Jon's decision on a confirmed suggestion (admin panel only): sug_ok adds the entry (as
  // suggested, or as edited: JSON in b) to trades.json / eat.json; sug_no rejects it.
  sug_ok: ['Approve suggestion', 'Suggestion approved', 'approve'],
  sug_no: ['Reject suggestion', 'Suggestion rejected', 'reject'],
  // Reader feedback (Feedback tab), admin panel only: no signed email links carry these.
  fb_approve: ['Approve', 'Approved', 'approve'],
  fb_reject: ['Reject', 'Rejected', 'reject'],
  fb_postpone: ['Postpone', 'Postponed', 'approve'],
  fb_done: ['Mark implemented', 'Marked implemented', 'approve'],
  fb_send: ['Send reply', 'Reply sent', 'approve'],
  fb_edit: ['Send edited reply', 'Edited reply sent', 'approve'],
  fb_skip: ['Skip reply', 'Reply skipped', 'reject'],
  // Outreach (admin panel only): Holly drafts a nudge to one contact (admin/outreach.mjs). The
  // id is a hash of their address; the draft then waits for Jon's send / edit / skip.
  nudge: ['Draft nudge', 'Draft requested', 'approve'],
  // Organisation outreach (admin panel only): Holly's check or chaser to one organisation
  // (admin/orgoutreach.mjs). The id is its slug in contacts.json `outreach`.
  orgcheck: ['Draft check', 'Draft requested', 'approve'],
  // Draft email (admin panel only, 1 Nov): Holly drafts an email to one contact from Jon's
  // brief (admin/outreach.mjs planContactEmail). The id is a hash of their address; the
  // brief rides in reason. The draft then waits for Jon's send / edit / skip.
  contactmail: ['Draft email', 'Draft requested', 'approve'],
  // Inbound links (admin panel only, 26 Nov): Holly's fixed-wording link request or chaser to one
  // Link partners row (admin/links.mjs). The id is the partner's id in that tab.
  linkask: ['Draft link request', 'Draft requested', 'approve'],
  // Holly's weekly lessons (scripts/lessons): Approve / Reject links in the lessons email.
  lesson_ok: ['Approve lesson', 'Lesson approved', 'approve'],
  lesson_no: ['Reject lesson', 'Lesson rejected', 'reject'],
  // Rimmer's findings (admin panel only, 3 Nov): Fix… asks Holly to propose one change (Jon's
  // instruction is in the Rimmer tab row); Apply writes it. Both run rimmer-fix.yml.
  rfix: ['Ask Holly for a fix', 'Fix requested', 'approve'],
  rfix_ok: ['Apply fix', 'Fix being applied', 'approve'],
  // Apply all ticked (5 Nov, Jon): several ready fixes in one run. The id is the batch's own id; the
  // finding ids ride comma separated in b. One commit and one site build.
  rfix_all: ['Apply ticked fixes', 'Fixes being applied', 'approve'],
  // Edit page / Newsletter draft "edit everything" (admin panel only, 4 Nov): Jon's new wording or
  // link for one listing entry (admin/entryedit.js). The id is a fresh edit id; the entry key and
  // the changes (each with the value Jon saw, for the stale check) ride as JSON in b. entry-edit.yml.
  entryedit: ['Save listing edit', 'Edit being saved', 'approve'],
  // Edit page +1 / -1 on a Recommend button (admin panel only, 1 Dec; admin/recadjust.js): Jon adds
  // or takes away one recommendation. The id is a fresh Recommendations row id (rc-...), k the kind,
  // n the entry id, b "+1" or "-1". recommend.yml action "adjust".
  rec_adj: ['Adjust recommendations', 'Recommendation count being changed', 'approve'],
};

// Never valid in a signed email link (index.js /a).
export const PANEL_ONLY = ['nlquiet', 'nltest', 'contactmail', 'linkask', 'done', 'merge', 'replace', 'sug_ok', 'sug_no', 'rfix', 'rfix_ok', 'rfix_all', 'entryedit', 'rec_adj'];

export const FEEDBACK_ACTIONS = ['fb_approve', 'fb_reject', 'fb_postpone', 'fb_done', 'fb_send', 'fb_edit', 'fb_skip'];

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function validPayload(p) {
  if (!p || !Object.prototype.hasOwnProperty.call(ACTIONS, p.a)) return false;
  // A link for another site names it (scripts/ingest/links.js; none = the Lenches).
  if (p.s !== undefined && !knownSite(p.s)) return false;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(p.i || ''))) return false;
  if (['nlsend', 'nlbuild', 'nlquiet', 'nltest'].includes(p.a)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.i)) return false;
  }
  if ((p.a === 'edit' || p.a === 'fb_edit') && (typeof p.b !== 'string' || p.b.length > 3000)) return false;
  // Redraft links may carry the draft to show (links.js redraftLink); it is never dispatched.
  if (p.a === 'redraft' && p.b !== undefined && (typeof p.b !== 'string' || p.b.length > 3000)) return false;
  if (p.a === 'fb_postpone' && !/^\d{4}-\d{2}-\d{2}$/.test(String(p.d || ''))) return false;
  if (p.a === 'merge' && (typeof p.b !== 'string' || p.b.length > 3000)) return false;
  if (p.a === 'rfix_all' && !(typeof p.b === 'string' && /^[A-Za-z0-9_-]{1,100}(,[A-Za-z0-9_-]{1,100}){0,19}$/.test(p.b))) return false;
  if (p.a === 'entryedit' && (typeof p.b !== 'string' || p.b.length > 20000)) return false;
  if (p.a === 'sug_ok' && p.b !== undefined && (typeof p.b !== 'string' || p.b.length > 3000)) return false;
  if (p.a === 'rec_adj' && !(/^rc-\d{8}-[a-z0-9]{6}$/.test(p.i) && ['trades', 'eat'].includes(p.k) && /^[a-z0-9-]{1,80}$/.test(String(p.n || '')) && ['+1', '-1'].includes(p.b))) return false;
  if (p.a === 'rec' && !(['trades', 'eat'].includes(p.k) && /^[a-z0-9-]{1,80}$/.test(String(p.n || '')))) return false;
  if (p.a === 'trust') {
    const k = String(p.k || '');
    if (k.length > 300 || !(/^[^\s@<>]+@[^\s@<>]+$/.test(k) || /^https?:\/\/\S+$/i.test(k))) return false;
  }
  if (p.a === 'nlsend') {
    if (!/^[0-9a-f]{12,64}$/.test(String(p.h || ''))) return false;
    if (!Number.isInteger(p.n) || p.n < 0 || p.n > 5000) return false;
    if (!NL_MODES.includes(p.m)) return false;
  }
  return true;
}

export function github(env, path, init = {}) {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.DISPATCH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'lenches-approvals-worker',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
}

// repository_dispatch with retries. Returns true on HTTP 204.
// A request made for another site (sites.js siteEnv sets env.SITE: the panel, a signed link with
// a site) carries it in client_payload.site, which every dispatched workflow reads (4a). No site =
// the Lenches, so the Lenches' dispatches stay exactly as they were (the panel's still match the
// email links'), and the crons' own are unchanged.
export async function dispatch(env, eventType, clientPayload, tries = 1) {
  if (env.SITE && env.SITE !== DEFAULT_SITE && clientPayload && clientPayload.site === undefined) clientPayload = { ...clientPayload, site: env.SITE };
  let last = '';
  for (let n = 1; n <= tries; n += 1) {
    try {
      const r = await github(env, `/repos/${env.REPO}/dispatches`, {
        method: 'POST', body: JSON.stringify({ event_type: eventType, client_payload: clientPayload }),
      });
      if (r.status === 204) return true;
      last = `HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
    } catch (e) {
      last = e.message;
    }
    if (n < tries) await sleep(3000 * n);
  }
  console.error(`Dispatch "${eventType}" failed: ${last}`);
  return false;
}

// Optional reason typed on the Reject reply page (Reply feedback tab): one line, short.
// Also the Redraft page's instruction (required, up to 500 characters).
export const cleanReason = (v, max = 300) => String(v || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
// Edited reply text: keeps line breaks, drops other control characters.
export const cleanBody = (v) => String(v || '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, 3000);

export function dispatchFor(p, reason = '', body = '') {
  if (p.a === 'nlsend') {
    return ['newsletter', {
      action: 'send', issue_date: p.i, confirm_count: String(p.n), expect_hash: p.h, expect_mode: p.m,
    }];
  }
  // Listing suggestions go to listing-suggest.yml (it commits trades.json / eat.json); Jon's edited
  // entry and reject reason ride in the payload, read from the event file, never env.
  if (p.a === 'sug_ok') return ['listing-suggest', { action: 'approve', id: p.i, body: body || p.b || '' }];
  if (p.a === 'sug_no') return ['listing-suggest', { action: 'reject', id: p.i, reason }];
  if (p.a === 'rec_adj') return ['recommend', { action: 'adjust', id: p.i, kind: p.k, entry: p.n, delta: p.b }];
  if (p.a === 'rfix') return ['rimmer-fix', { action: 'propose', id: p.i }];
  if (p.a === 'rfix_ok') return ['rimmer-fix', { action: 'apply', id: p.i }];
  if (p.a === 'rfix_all') return ['rimmer-fix', { action: 'apply_many', id: p.i, ids: String(p.b || '').split(',').filter(Boolean) }];
  // Listing edit: the changes as JSON, read by scripts/entryedit from the event file, never env.
  if (p.a === 'entryedit') return ['entry-edit', { id: p.i, body: body || p.b }];
  if (p.a === 'nlbuild') return ['newsletter', { action: 'build', issue_date: p.i, rebuild: true }];
  if (p.a === 'nlquiet') return ['newsletter', { action: 'build', issue_date: p.i, rebuild: true, step: 'build' }];
  if (p.a === 'nltest') return ['newsletter', { action: 'build', issue_date: p.i, step: 'preview' }];
  // Pending reject (3 Nov): Jon's optional reason, saved in Pending reject_reason, never sent.
  if ((p.a === 'skip' || p.a === 'redraft' || p.a === 'reject') && reason) return ['approval', { id: p.i, action: p.a, reason }];
  if (p.a === 'edit') return ['approval', { id: p.i, action: p.a, body, reason }];
  // Add details: the fields as JSON, read by scripts/approve from the event file, never env.
  if (p.a === 'merge') return ['approval', { id: p.i, action: p.a, body: body || p.b }];
  if (p.a === 'contactmail') return ['approval', { id: p.i, action: p.a, reason }];
  // approval.yml passes only id, action, reason and body: the postpone date rides in reason.
  if (p.a === 'fb_postpone') return ['approval', { id: p.i, action: p.a, reason: p.d }];
  if (p.a === 'fb_edit') return ['approval', { id: p.i, action: p.a, body }];
  if (p.a === 'fb_reject' && reason) return ['approval', { id: p.i, action: p.a, reason }];
  return ['approval', { id: p.i, action: p.a }];
}

// One decision (approve, reject, trust, send, skip, edit, redraft, close, nlsend, nlbuild, nlquiet, nltest,
// the reader feedback fb_* actions, nudge, orgcheck, contactmail, linkask, lesson_ok / lesson_no, sug_ok / sug_no, rfix / rfix_ok / rfix_all, entryedit and rec_adj) to GitHub. True when GitHub accepted it. Single use and every safeguard are downstream.
export async function decide(env, p, reason = '', body = '') {
  const [eventType, payload] = dispatchFor(p, reason, body);
  return dispatch(env, eventType, payload, 2);
}
