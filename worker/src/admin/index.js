// worker/src/admin/index.js
// Admin panel, served under /admin by the approvals Worker. Cloudflare Access sits in
// front; every request here (pages, API, images) is checked again with verifyAccess,
// so the workers.dev URL can't skip it. The Sheet stays the source of truth.
//   GET  /admin, /admin/app.js, /admin/app.css   the panel (ui/client.js, ui/css.js)
//   GET  /admin/api/session         { email, csrf }
//   GET  /admin/api/state           Pending, Replies (awaiting, waiting and still owed; sent: the latest
//                                   100 sent, for the Sent history), Photos (all
//                                   in Drive) and the Lenches Photos folders, holiday mode,
//                                   latest newsletter, Health, watchdog, Google account;
//                                   each Photos row's _pages: the public pages it is on
//                                   (photopages.js, from the site's photo-pages.json)
//                                   each Pending event with no image: _suggest, its rows in
//                                   Image suggestions (thumbnails are data: JPEGs made by the
//                                   pipeline; the browser never loads anything from outside)
//                                   photoFolders: [{ id, parent, names }] live from Drive,
//                                   for the Photos menu and the drop/Move to… targets
//                                   listingSuggestions: confirmed Local trades / Where to eat
//                                   suggestions (suggestions.mjs; no addresses)
//   GET  /admin/api/mail-images?m=  every image in one email (for a Pending item)
//   GET  /admin/api/contact-messages?email=  a contact's emails with us, newest first (messages.js)
//   GET  /admin/api/mail-text?m=    one email's from, subject, date and text (Replies: their
//                                   email beside Holly's draft; shown as plain text only)
//   POST /admin/api/edit            { tab, key, field, expected, value }: one plain field
//                                   edit, refused (409, current value) if the cell changed
//   POST /admin/api/action          { kind: pending|reply|photo, id, action, reason?, body?,
//                                   expected? }: decisions go through core.js decide(),
//                                   the same path as the signed email links
//   POST /admin/api/action          kind pending, action merge (Add details, 3 Nov): fields = the
//                                   details for the already-listed entry (actions.js mergeBody)
//   POST /admin/api/action          kind suggestion: approve, edit (fields: the entry as edited),
//                                   reject (reason?): decide() sug_ok / sug_no -> listing-suggest.yml
//   POST /admin/api/suggest         { id, sid, expected }: Choose a suggested image (sid = an
//                                   Image suggestions id) or "None of these" (sid "none") for a
//                                   Pending event with no image: a stale-checked image_choice
//                                   write (actions.js planSuggest); an organiser's or Pexels
//                                   image is also queued once for Lenches Photos (Image fetch)
//   GET  /admin/api/contacts        the Contacts tab, ignore rows left out (contacts.js)
//   POST /admin/api/contact         { email, field, expected, value }: one stale-checked edit of
//                                   a contact's name, organisation, village, role, profile (each
//                                   also sets profile_source "manual"), notes or status
//   POST /admin/api/contact-delete  { email, expected }: removes the contact's row (status still as
//                                   loaded) and logs it in Deleted contacts (made if missing)
//   GET  /admin/api/outreach        who is due a nudge (outreach.mjs outreachLists: seasonal, gone
//                                   quiet, leads, and those held back), from Contacts + Replies
//   POST /admin/api/nudge           { email }: Draft nudge, if planNudge allows it today, goes
//                                   through decide() (action nudge, id = idFor(email)); Holly's
//                                   draft then waits in Replies for the usual Approve / Edit
//   (Snooze, Never nudge and Clear are /admin/api/contact writes of next_nudge.)
//   POST /admin/api/contactmail     { email, brief }: Draft email from a contact's page, if
//                                   planContactEmail allows it, through decide() (action
//                                   contactmail, id = idFor(email), brief as reason).
//   GET  /admin/api/orgs            organisation outreach (orgoutreach.mjs orgLists): each
//                                   organisation in contacts.json `outreach` and its state, from
//                                   Replies, Contacts and the Org outreach tab, plus a Gmail
//                                   search per due one (emailed us in 3 months = regular contact)
//   POST /admin/api/orgcheck        { id }: Draft check / Draft chaser, if planOrgCheck allows it
//                                   today, through decide() (action orgcheck, id = the slug)
//   POST /admin/api/orgnext         { id, expected, value }: Done / Snooze / Never / Clear, one
//                                   stale-checked next_check write (the tab and row are made if
//                                   missing)
//   POST /admin/api/listingemail    { id, expected, expected_source, value }: a Local trades /
//                                   Where to eat listing's address (Org outreach email)
//   POST /admin/api/orgemails       { id, expected, value }: the organisation's other addresses
//                                   (Org outreach other_emails, comma separated; same rules)
//   GET  /admin/api/lessons         the Holly lessons tab, newest first (lessons.js)
//   GET  /admin/api/history         Previous submissions: decided Pending rows, newest first, with
//                                   site window, newsletter issues, edits, reject reason (history.js)
//   GET  /admin/api/autonomy        per-type progress towards autonomy (autonomy.js; read-only)
//   POST /admin/api/autonomy-audit  { id, op: fine|bad, expected }: Jon's audit of an item that
//                                   published itself after its veto window (autowindow.mjs)
//   POST /admin/api/auto-hold       { id, expected }: stop an item in its veto window
//   POST /admin/api/autonomy-ignore { kind: item|reply, id, op: ignore|restore, expected }: one
//                                   stale-checked write of that decision's outcome cell
//   POST /admin/api/lesson          { op: add, value } (a new approved lesson; the tab is made
//                                   if missing) | { op: edit, id, expected, value } (stale-
//                                   checked) | { op: delete, id, expected } (row removed if its
//                                   text is still as loaded) | { op: decide, id, action:
//                                   approve|reject } (a proposed lesson, through decide()) |
//                                   { op: status, id, action: retire|restore, expected } (stale-
//                                   checked status cell: approved <-> retired) | { op: accept,
//                                   id, expected, expectedNotes } (the suggested rewording in
//                                   its Check note becomes the lesson; the note is cleared)
//   GET  /admin/api/photo-file?id=  a Photos file's live Drive name and folder, and the
//                                   Lenches Photos folders it can move to
//   GET  /admin/api/photo-group?id= every copy in a possible-duplicate group
//   GET  /admin/api/photo-name?id=&name=  the name a rename would save as (core-N if the
//                                   name is in use anywhere under Lenches Photos)
//                                   toDelete: every file in To delete, with where it came
//                                   from and when it moved (photofiles.js binList)
//   GET  /admin/api/photo-tidy      the one-off tidy list: files in a Rejected folder, or
//                                   marked rejected outside To delete (nothing moves)
//   POST /admin/api/photo-file      { op: rename|move|discard|restore, ... }: Drive file
//                                   management, stale-checked, inside Lenches Photos only
//                                   (photofiles.js); nothing is ever created, binned or deleted
//   GET  /admin/page?p=/privacy/    Edit page: the live page with the in-page editor
//                                   (pageedit.js; footer "Edit page" link on the site)
//   POST /admin/api/page-save       { path, changes }: wording and link edits to that page's
//                                   .njk file, one commit to main (pageedit.js savePage)
//   GET  /admin/api/summary         the Summary page's own sections (summary.js): next newsletter,
//                                   failing runs, subscriber counts, coming up this week, outreach
//                                   due, lessons awaiting approval, dev tasks, visitors (visitors.js;
//                                   { off } until its secrets are set) (each { error } alone
//                                   if its source can't be read); the rest comes from /api/state
//   GET  /admin/draft               Newsletter draft: the next issue as it would be built now (or
//                                   its frozen copy once built), from the Newsletter draft tab
//                                   (draft.js; scripts/newsletter/draft.js), framed by the panel
//   GET  /admin/api/draft           that draft's meta only (as_of, issue_date, mode, counts)
//   POST /admin/api/draft-refresh   runs newsletter-draft.yml now (repository_dispatch); sends nothing
//   POST /admin/api/newsletter      { action: build|rebuild|test|send, issue_date[, hash, count, mode] } through decide():
//                                   build (nlfirst) builds the week's issue, test copy and preview;
//                                   rebuild (nlquiet) sends nothing; test (nltest) sends only the
//                                   preview, with its Send button, to preview_to (Jon); send (nlsend,
//                                   4 Nov) is the preview email's Send decision, checked by send.js
//   GET  /admin/api/seo             SEO (seo.js): the shown site's seo-report.json (build checks of
//                                   each page's search phrase, titles and descriptions; 26 Nov 2026)
//                                   and `console`: Search Console's last 28 days (seo.js searchConsole).
//   GET  /admin/api/rankings        SEO → Rankings (rankings.js, 26 Nov 2026): Ahrefs Rank Tracker's
//                                   positions for the shown site's tracked phrases, phone and computer,
//                                   now and a week ago; ?serp=<phrase>&device=mobile|desktop gives that
//                                   phrase's top 10 (read-only; secret AHREFS_API_KEY)
//   GET  /admin/api/site-visitors   Site visitors (sitestats.js): saved days and months from the
//                                   Visitors tab, plus today so far from Cloudflare.
//   GET  /admin/api/visitor-sources?days=7|30  Site visitors → Where visitors come from (sources.js,
//                                   6 Dec 2026): referrers, devices and countries, live (totals only)
//   GET  /admin/api/nlstats?i=DATE  Newsletter stats (nlstats.js): sent issues with sent, bounced,
//                                   and anonymous opens and clicks; for one issue, opens by day and
//                                   hour and the most-clicked links (totals only, never per person)
//   GET  /admin/api/links           SEO → Inbound links (links.js): the shown site's Link partners tab
//   POST /admin/api/signup-reviewed { id }: a failed sign-up (Sign-ups status review) -> reviewed,
//                                   stale-checked (27 Nov 2026).
//   POST /admin/api/link-edit       { id, field: status|notes|email, value, expected }: one stale-checked
//                                   cell (status Asked also writes asked_at)
//   POST /admin/api/link-ask        { id }: Draft request / Draft chaser (links.mjs planLinkAsk) through
//                                   decide() (action linkask, id = the partner id); fixed wording
//   POST /admin/api/link-check-now  fires link-check.yml (repository_dispatch "link-check"); reads
//                                   partners' websites and fills the check columns, sends nothing
//   POST /admin/api/ingest-now      Submissions' Check email now (3 Nov): fires the usual ingest run
//                                   (repository_dispatch "ingest", as the Worker's cron does); feeds
//                                   are read only at their usual hours. Publishes or sends nothing
//                                   beyond what any ingest run does (acknowledgements).
//   GET  /admin/api/send-progress?i=<issue>&m=live|canary  counts of that send's Sends rows (sendprogress.js)
//   GET  /admin/api/rimmer         Rimmer's open findings and each scope's last run (rimmer.js)
//   POST /admin/api/rimmer-dismiss { id }: one stale-checked write of that finding's status
//                                   (open -> dismissed); the next check is told not to raise it again
//   POST /admin/api/rimmer-kryten { id, note }: open -> kryten (Send to Kryten), one stale-checked write
//   POST /admin/api/rimmer-review  { id, op: ok|redo, note }: Jon checks a change Kryten made
//                                   (kryten_done -> fixed/dismissed, or back to kryten with his note)
//   POST /admin/api/rimmer-fix     { id, op: propose|apply|discard, note, expected }: Fix… (Holly
//                                   proposes one change; decide() rfix), Apply (decide() rfix_ok),
//                                   Discard; each one stale-checked write of fix_status first
//   POST /admin/api/rimmer-apply-many { items: [{ id, expected }] }: Apply all ticked (5 Nov): each
//                                   stale-checked to applying, then one decide() rfix_all
//   POST /admin/api/rimmer-run     { scope: newsletter|listings|site }: Check now
//                                   (repository_dispatch "rimmer"); reads and reports, changes nothing
//   GET  /admin/api/runs            Activity: the latest 20 GitHub Actions runs (runs.js; read-only)
//   GET  /admin/api/build-status?sha=&at=&p=&text=  whether an Edit page commit is live: its
//                                   site build succeeded AND the page (fresh copy) shows text
//   GET  /admin/api/entry?key=      Edit everything (4 Nov; entryedit.js): one listing entry's
//                                   editable wording and links, read from main or its Pending row
//   POST /admin/api/recommend-adjust { kind, entry, delta: 1 | -1 }: the Edit page's +1 / -1 by a
//                                   Recommend button (recadjust.js): decide() rec_adj -> recommend.yml
//   POST /admin/api/entry-save      { key, changes: [{ field, old, new }] }: stale-checked, then
//                                   decide() entryedit -> entry-edit.yml (scripts/entryedit)
//   GET  /admin/api/entry-status?id=&at=&p=&text=  that edit's run, then whether the page shows it
//   GET  /admin/draft-edit          the Newsletter draft with the editor (Edit text), framed by the panel
//   GET  /admin/img/mail/MSG/PART   a Pending image (email attachment)
//   GET  /admin/img/drive/ID[?size=N]  a Photos image (Drive thumbnail, else the file)
// The newsletter reaches subscribers from here only by Send to all (4 Nov, Jon): the same nlsend
// decision as the preview email's Send button, after a confirm. Nothing here changes repository code, except Edit page's
// wording edits to page templates (src/*.njk, pageedit.js). Otherwise the only GitHub call
// is decide(), for the item and reply actions listed in actions.js, outreach's nudge (a draft only; it never sends) and approving or
// rejecting a proposed Holly lesson, Fix… and Apply on Rimmer's findings (rfix / rfix_ok), listing
// edits from the Edit page and the draft editor (entryedit), plus the read-only runs it starts by repository_dispatch
// (Check email now, Refresh draft, Check now for Rimmer).

import { seoReportFile, searchConsole } from './seo.js';
import { rankings, rankSerp } from './rankings.js';
import { LINK_TAB, planLinkEdit, linkPartners, planLinkAsk, bothReplies, requestsFor, theirMail, ukEpoch } from './links.mjs';
import { ACTIONS, decide, github, dispatch } from '../core.js';
import { siteName, DEFAULT_SITE, knownSite, siteEnv, siteList, siteConfig, siteIds } from '../sites.js';
import { verifyAccess } from './access.js';
import { makeCsrf, panelKey, checkCsrf, sameOrigin } from './csrf.js';
import {
  getValues, sheetGids, gmailImage, gmailImageParts, gmailText, gmailAny, gmailSearchTexts, driveImage, serviceAccountEmail, appendValues, addTab, deleteRow, writeCells,
} from './google.js';
import { readTable, readSettingsPairs, editCell, checkedWrite, colLetter } from './sheet.js';
import {
  planPending, planReply, planPhoto, planSuggest, trustKeyFor, truthy, hasOwnImage, SUGGEST_TAB, SUGGEST_SOURCES,
  planNewsletter,
} from './actions.js';
import { owedReplies } from './owed.js';
import {
  fileInfo, folderList, dupMembers, previewName, renameFile, moveFile, discardFile, restoreFile, binList, tidyList,
} from './photofiles.js';
import { photoPages, pagesFor, eventEnd } from './photopages.js';
import { SUGGEST_TAB as LISTING_TAB, panelRows as suggestionRows, planSuggestion } from './suggestions.mjs';
import { listingData } from '../listings.js';
import {
  CONTACTS_TAB, DELETED_TAB, DELETED_HEADERS, contactRows, planContact, planDelete, addressesOf, isIgnore,
} from './contacts.js';
import { history, historyQuery, MAX_MESSAGES } from './messages.js';
import { outreachLists, planNudge, idFor, sentRows, planContactEmail, cleanBrief } from './outreach.mjs';
import {
  ORG_TAB, ORG_HEADERS, orgEntries, listingEntries, RETIRED_LISTINGS, planListingEmail, orgLists, planOrgCheck, planNext, planOtherEmails, dueOrgs, recentQuery,
} from './orgoutreach.mjs';
// The site's own data, bundled at deploy (deploy-worker.yml also deploys when these change).
import contactsData from '../../../sites/lenches/_data/contacts.json' with { type: 'json' };
import councilData from '../../../sites/lenches/_data/council.json' with { type: 'json' };
import schoolsData from '../../../sites/lenches/_data/schools.json' with { type: 'json' };
import healthData from '../../../sites/lenches/_data/health.json' with { type: 'json' };
import transportData from '../../../sites/lenches/_data/transport.json' with { type: 'json' };
import {
  LESSONS_TAB, LESSON_HEADERS, lessonRows, lessonNeedsYou, cleanLesson, newLessonRow, planLessonDecision, planLessonStatus, planLessonAccept,
} from './lessons.js';
import { ITEM_TAB, REPLY_TAB, autonomyStats, planIgnore } from './autonomy.js';
import { SETTING as WINDOW_SETTING, EMAIL_SETTING as WINDOW_EMAILS, COLUMN as WINDOW_COLUMN, windowStatus, planAudit, isWindowTime } from './autowindow.mjs';
import { submissionHistory } from './history.js';
import { RIMMER_TAB, CHECK_SCOPES, rimmerRows, planDismiss, planKryten, planReview, planFix, planApplyMany, batchId } from './rimmer.js';
import { CLIENT_CSS } from './ui/css.js';
import { CLIENT_JS, UI_VERSION } from './ui/client.js';
import { PAGEEDIT_JS, PAGEEDIT_CSS, PAGEEDIT_VERSION } from './ui/pageedit.js';
import { editorPage, savePage, showsText } from './pageedit.js';
import { entryInfo, saveEntry, entryStatus, draftEditPage } from './entryedit.js';
import { adjustRecommendation } from './recadjust.js';
import { recentRuns, buildStatus } from './runs.js';
import {
  nextIssue, failingRuns, subscriberChanges, subscriberCount, lastSentDate, comingWeek, comingUpFile, devTasks, claudeSpend,
  failedSignups,
} from './summary.js';
import { visitors } from './visitors.js';
import { visitorHistory } from './sitestats.js';
import { visitorSources } from './sources.js';
import { nlStats } from './nlstats.js';
import { sendProgress, PROGRESS_MODES } from './sendprogress.js';
import { DRAFT_TAB, DRAFT_RANGE, DRAFT_META_RANGE, draftMeta, draftHtml, draftPage } from './draft.js';

const MAX_BODY = 60000;
const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
// Issues cells the status strip shows (never the snapshot or hashes).
const NEWSLETTER_FIELDS = ['_row', 'issue_id', 'issue_date', 'status', 'subject', 'sent_at', 'recipients', 'notes'];
const REPLY_FIELDS = ['_row', 'reply_id', 'message_id', 'to', 'type', 'status', 'subject', 'sent_at', 'created_at'];
const WATCHDOG_TITLE = 'Watchdog alert';
const ukToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
// Photos rows still waiting for a decision.
const PHOTO_WAITING = new Set(['', 'new']);

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8' },
});

const forbidden = () => new Response('Forbidden', {
  status: 403, headers: { ...SECURITY_HEADERS, 'content-type': 'text/plain' },
});

/* ---------------------------------------------------------------- reads -- */

async function settled(promises) {
  const out = await Promise.allSettled(promises);
  return out.map((r) => (r.status === 'fulfilled' ? r.value : { error: r.reason && r.reason.message }));
}

// Feeds in Settings A:C ({ source, match }), for "Trust this source" on RSS items.
async function readSources(env) {
  const values = await getValues(env, "'Settings'!A1:C100");
  return values.slice(1).map((r) => ({ source: String(r[0] ?? '').trim(), match: String(r[1] ?? '').trim() }))
    .filter((s) => s.source && s.match);
}

// Watchdog: the Worker's own checks raise a GitHub issue titled "Watchdog alert" and
// close it when the next check passes. { open, since, problems } or { open: false, cleared }.
async function watchdog(env) {
  const r = await github(env, `/repos/${env.REPO}/issues?state=all&per_page=30`);
  if (!r.ok) throw new Error(`GitHub issues: HTTP ${r.status}`);
  const alerts = ((await r.json()) || []).filter((i) => i.title === WATCHDOG_TITLE && !i.pull_request);
  const open = alerts.find((i) => i.state === 'open');
  if (open) {
    const problems = String(open.body || '').split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
    return { open: true, since: open.created_at, problems };
  }
  const last = alerts.find((i) => i.closed_at);
  return { open: false, cleared: last ? last.closed_at : '' };
}

// Organisers' images: Image fetch rows saved to Drive, by Drive file id. end = the
// event's last day (end date, else date; '' if the row has no event), for "Past events".
function organiserImages(t, onSite) {
  const out = {};
  if (t.error) return out;
  for (const r of t.rows) {
    const id = String(r.drive_file_id || '').trim();
    if (id) out[id] = { event: r.event || '', source_page: r.source_page || '', credit: r.credit || '', end: eventEnd(onSite, r.event) };
  }
  return out;
}

// Suggestion fields the panel shows (never the run's working columns).
const SUGGEST_FIELDS = ['id', 'source', 'rank', 'caption', 'credit', 'page', 'licence', 'people', 'thumb', 'alt', 'status'];
const THUMB = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;

// Image suggestions by Pending id: { id: [suggestion, ...] } ("none" rows give an empty list).
function suggestionsByItem(t) {
  const out = {};
  if (!t || t.error) return out;
  for (const r of t.rows) {
    const item = String(r.item || '').trim();
    if (!item) continue;
    out[item] = out[item] || [];
    if (!SUGGEST_SOURCES[r.source]) continue;
    const s = pick(r, SUGGEST_FIELDS);
    if (!THUMB.test(String(s.thumb || ''))) s.thumb = '';
    out[item].push(s);
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => (Number(a.rank) || 0) - (Number(b.rank) || 0));
  return out;
}

const pick = (row, keys) => Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));

// The Local trades and Where to eat data as this Worker was deployed (deploy-worker.yml runs
// when either file changes), for the suggestion cards' draft entry and "already listed?" check.
// Per site since Harvington stage 7 (worker/src/listings.js): the cards draft against the
// site the panel is showing.
const listingDataFor = (env) => listingData(env.SITE);

// The Newsletter draft tab's rows; none yet (made by its first run) reads as empty.
export async function readDraft(env, range) {
  try {
    return await getValues(env, range);
  } catch (e) {
    if (e.status === 400 && /Unable to parse range/i.test(e.message)) return [];
    throw e;
  }
}

// The Lenches Photos library (Drive folders, the Photos tab) and the visitor counts belong to the
// Lenches alone (4c-1): another site's panel reads none of them.
const isMain = (env) => !env.SITE || env.SITE === DEFAULT_SITE;
const EMPTY = { headers: [], rows: [] };

// The daily diagnostic's Lenches run carries every site's problems into the Lenches Sheet's Health
// row (22 Dec; scripts/diagnostic), so every panel reads Health from there (lenv; 17 Nov, Jon: Harvington's chip said "no runs").
async function state(env, email, lenv = env) {
  const main = isMain(env);
  const photosRead = main ? readTable(env, 'Photos') : Promise.resolve(EMPTY);
  const [pending, replies, photos, settings, health, issues, gids, sources, web, dog, folders, onSite, bin, sugg, draftRows, listing, subs, dns] = await settled([
    readTable(env, 'Pending'), readTable(env, 'Replies'), photosRead,
    readSettingsPairs(env), readTable(lenv, 'Health'), readTable(env, 'Issues'), sheetGids(env),
    readSources(env), main ? readTable(env, 'Image fetch') : EMPTY, watchdog(env), main ? folderList(env) : [],
    main ? photoPages(env) : { error: 'The Lenches only' },
    main ? binList(env, photosRead) : [], main ? readTable(env, SUGGEST_TAB) : EMPTY, readDraft(env, DRAFT_META_RANGE),
    readOptional(env, LISTING_TAB),
    readTable(env, 'Subscribers'), readTable(env, 'Do Not Send'),
  ]);
  const suggested = suggestionsByItem(sugg);
  const holiday = settings.error ? settings : (settings.find((p) => p.key === 'holiday_mode') || { value: '' });
  const filled = (t) => t.rows.filter((r) => Object.entries(r).some(([k, v]) => k !== '_row' && v !== ''));

  let newsletter = issues.error ? issues : (filled(issues).pop() || null);
  if (newsletter && !newsletter.error) newsletter = pick(newsletter, NEWSLETTER_FIELDS);

  let pend = pending;
  if (!pending.error) {
    const src = sources.error ? [] : sources;
    pend = {
      headers: pending.headers,
      rows: pending.rows.filter((r) => r.status === 'pending').map((r) => ({
        ...r,
        _trust: trustKeyFor(r, src),
        _official: truthy(r.official),
        _offers: Boolean(String(r.own_text || '').trim()) && (truthy(r.official) || truthy(r.verbatim_requested)),
        // Suggested images: only for events with no image of their own that the run has looked at.
        _suggest: String(r.category || '').trim().toLowerCase() === 'event' && !hasOwnImage(r) && suggested[r.id] ? suggested[r.id] : null,
      })),
    };
  }
  const owed = replies.error ? replies : owedReplies(replies.rows).map(({ holding, draft }) => ({
    holding: pick(holding, REPLY_FIELDS),
    draft: draft ? pick(draft, REPLY_FIELDS) : null,
  }));
  const fromWeb = organiserImages(web, onSite);
  return {
    email,
    // The site this panel is showing (the switcher; every call names it).
    site: env.SITE || DEFAULT_SITE,
    sheetId: String(env.SHEET_ID || ''),
    gids: gids.error ? {} : gids,
    holiday: holiday.error ? holiday : { value: holiday.value, on: String(holiday.value).trim().toUpperCase() === 'TRUE' },
    // Settings newsletter_mode (4c-2): "off" = this site has no newsletter yet (Harvington until stage 5).
    // Settings newsletter_subject as it stands (the Subject line card's stale check; 16 Dec).
    nlSubject: settings.error ? null : String((settings.find((p) => p.key === 'newsletter_subject') || {}).value || ''),
    newsletterMode: settings.error ? '' : String((settings.find((p) => p.key === 'newsletter_mode') || {}).value || '').trim().toLowerCase(),
    newsletter,
    // The top bar's Subscribers chip: who a send now would reach (a count only).
    subscribers: subs.error || dns.error ? { error: (subs.error || dns.error) } : { count: subscriberCount(subs.rows, dns.rows) },
    // The Newsletter draft's meta (null until its first run).
    draft: draftRows.error ? draftRows : draftMeta(draftRows),
    health: health.error ? health : filled(health).slice(-7).reverse(),
    watchdog: dog,
    // The Google service account in use (the panel is admins only, behind Access).
    googleAccount: serviceAccountEmail(env),
    pending: pend,
    replies: replies.error ? replies : { headers: replies.headers, rows: replies.rows.filter((r) => r.status === 'awaiting') },
    // Act first (18 Dec 2026): thanks Holly writes once the email's items are decided and live
    // (scripts/livenotice/release.js); the Inbox shows them on the email's card as "not written yet".
    waiting: replies.error ? [] : replies.rows.filter((r) => r.status === 'waiting')
      .map((r) => ({ reply_id: r.reply_id, message_id: r.message_id, to: r.to, subject: r.subject, created_at: r.created_at })),
    // The latest 100 sent replies and outreach emails (Replies screen, Sent history).
    sent: replies.error ? [] : sentRows(replies.rows),
    owed,
    // Every photo still in Drive (for the folder views); _waiting = needs a decision.
    photos: photos.error ? photos : {
      headers: photos.headers,
      rows: photos.rows
        .filter((r) => r.drive_id && String(r.status || '').trim().toLowerCase() !== 'missing')
        .map((r) => ({
          ...r,
          _waiting: PHOTO_WAITING.has(String(r.status || '').trim().toLowerCase()),
          _organiser: fromWeb[r.drive_id] || null,
          _pages: pagesFor(onSite, r),
        })),
    },
    photoFolders: folders,
    toDelete: bin,
    // Confirmed Local trades / Where to eat suggestions waiting for Jon (suggestions.mjs):
    // never the suggester's address.
    listingSuggestions: suggestionRows(listing, listingDataFor(env)),
    // The Edit form's choices: Local trades sections and Where to eat areas.
    listingOptions: { trades: [...new Set(listingDataFor(env).trades.trades.map((t) => t.trade))].sort(), eat: listingDataFor(env).eat.areas },
    // Today in the UK, for the Past events filter.
    today: ukToday(),
    photosRoot: main ? String(env.PHOTOS_FOLDER_ID || '').trim() : '',
  };
}

// The panel: a static shell; everything else comes from the API.
const shell = () => new Response(`<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>Lenches admin</title>
<link rel="stylesheet" href="/admin/app.css?v=${UI_VERSION}">
<script src="/admin/app.js?v=${UI_VERSION}" defer></script>
</head><body><div id="app"><p class="loading">Loading…</p></div></body></html>`, {
  headers: { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' },
});

// The key the Village panel page asks for once on each device (csrf.js panelKey).
const keyPage = (key) => new Response(`<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>Village panel key</title><style>body{font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}code{display:block;font-size:18px;padding:14px;border:1px solid #888;border-radius:8px;overflow-wrap:anywhere;user-select:all}</style></head>
<body><h1>Village panel key</h1><p>Copy this and paste it into the Village panel page in Claude. Each device asks for it once.</p><code>${key}</code>
<p>It lets that page's buttons approve, send and edit. Don't paste it into a chat with Claude.</p></body></html>`, { headers: { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8' } });

const asset = (body, type) => new Response(body, {
  headers: { ...SECURITY_HEADERS, 'content-type': `${type}; charset=utf-8`, 'cache-control': 'private, max-age=300' },
});

/* --------------------------------------------------------------- writes -- */

async function readJson(request) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

async function doEdit(env, body) {
  const r = await editCell(env, {
    tab: String(body.tab || ''), key: String(body.key ?? ''), field: String(body.field || ''),
    expected: body.expected, value: body.value,
  });
  return r.ok ? json({ ok: true, value: r.value }) : json(r, r.status);
}

// Build, Rebuild, Test send and Send to all, through decide(); also the Village panel's (mcp.js).
export async function doNewsletter(env, body) {
  const plan = planNewsletter({ action: body.action, issueDate: body.issue_date, hash: body.hash, count: body.count, mode: body.mode }, ukToday());
  if (plan.error) return json({ ok: false, error: plan.error }, plan.status);
  if (!(await decide(env, plan.p))) return json({ ok: false, error: 'GitHub did not accept the request. Try again in a few minutes.' }, 502);
  return json({ ok: true, message: {
    nlfirst: 'Building: the test copy and preview arrive in a few minutes, then Send to all shows here.',
    nlquiet: 'Rebuilding: nothing is sent. The draft shows the new build in a few minutes.',
    nltest: 'Test send started: the preview should reach your inbox in a few minutes.',
    nlsend: 'Send started: Activity shows the Newsletter run. If anything no longer matches, nothing is sent and the run says why.',
  }[plan.p.a] });
}

// Also the Village panel's decisions (mcp.js), so both panels make them in this one place.
export async function doAction(env, body) {
  const kind = String(body.kind || '');
  const id = String(body.id ?? '');
  const action = String(body.action || '');

  if (kind === 'photo') {
    const { rows } = await readTable(env, 'Photos');
    const matches = rows.filter((r) => id && r.drive_id === id);
    const plan = planPhoto({ action, expected: body.expected }, matches.length === 1 ? matches[0] : null);
    if (plan.error) return json({ ok: false, ...plan }, plan.status);
    const r = await checkedWrite(env, {
      tab: 'Photos', keyCol: 'drive_id', key: id, field: plan.field, expected: plan.expected, value: plan.value,
    });
    return r.ok ? json({ ok: true, value: r.value, message: `Marked ${r.value}. The daily photos run publishes approved photos.` }) : json(r, r.status);
  }

  let plan;
  if (kind === 'pending') {
    const needSources = action === 'trust';
    const [{ headers, rows }, sources] = await Promise.all([
      readTable(env, 'Pending'), needSources ? readSources(env) : [],
    ]);
    const matches = rows.filter((r) => id && r.id === id);
    const row = matches.length === 1 ? matches[0] : null;
    // The chosen suggested image's people value, for the People OK check.
    const choice = row && !hasOwnImage(row) ? String(row.image_choice || '').trim() : '';
    let choicePeople = '';
    if (choice && choice !== 'none') {
      const s = (await readTable(env, SUGGEST_TAB)).rows.filter((x) => String(x.id) === choice && String(x.item) === id);
      choicePeople = s.length === 1 ? String(s[0].people || '') : '';
    }
    plan = planPending({ action, id, reason: body.reason, fields: body.fields }, row, { hasPeopleOk: headers.includes('people_ok'), sources, choicePeople });
  } else if (kind === 'reply') {
    plan = planReply({ action, id, reason: body.reason, body: body.body });
  } else if (kind === 'suggestion') {
    const { rows } = await readOptional(env, LISTING_TAB);
    const matches = rows.filter((r) => id && r.id === id);
    plan = planSuggestion({ action, id, fields: body.fields, reason: body.reason }, matches.length === 1 ? matches[0] : null, listingDataFor(env));
  } else {
    return json({ ok: false, error: `Unknown kind "${kind}"` }, 400);
  }
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  if (!(await decide(env, plan.p, plan.reason || '', plan.body || ''))) {
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  return json({ ok: true, message: `${ACTIONS[plan.p.a][1]}. It takes a minute or two to show in the Sheet.` });
}

// lenv: the Lenches' Sheet, whose Image fetch tab feeds the one photo library (its Apps Script
// saves to Lenches Photos); another site's own Image fetch tab is read by nothing.
async function doSuggest(env, body, lenv = env) {
  const id = String(body.id ?? '');
  const sid = String(body.sid ?? '');
  const [{ headers, rows }, sugg] = await Promise.all([
    readTable(env, 'Pending'), sid === 'none' ? { rows: [] } : readTable(env, SUGGEST_TAB),
  ]);
  const matches = rows.filter((r) => id && r.id === id);
  const found = sugg.rows.filter((r) => sid && String(r.id) === sid);
  const plan = planSuggest({ id, sid }, matches.length === 1 ? matches[0] : null, found.length === 1 ? found[0] : null,
    { hasChoice: headers.includes('image_choice'), hasPeopleOk: headers.includes('people_ok') });
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  const r = await checkedWrite(env, {
    tab: 'Pending', keyCol: 'id', key: id, field: 'image_choice', expected: body.expected, value: plan.value, onlyStatus: 'pending',
  });
  if (!r.ok) return json(r, r.status);
  if (plan.value === 'none') return json({ ok: true, value: r.value, message: 'No image for this item.' });
  let message = 'Chosen. It becomes the image when you approve the item.';
  if (plan.save) {
    try {
      const fetchHeaders = (await readTable(lenv, 'Image fetch')).headers;
      if (!fetchHeaders.includes('url')) throw new Error('the Image fetch tab has no url column');
      await appendValues(lenv, 'Image fetch', [fetchHeaders.map((h) => (h && plan.save[h] !== undefined ? plan.save[h] : ''))]);
      await checkedWrite(env, { tab: SUGGEST_TAB, keyCol: 'id', key: sid, field: 'status', expected: found[0].status || '', value: 'saved' });
      message += ' A copy goes to Lenches Photos within the hour.';
    } catch (e) {
      console.error(`Suggest save ${sid}: ${e.message}`);
      message += ` Saving a copy to Lenches Photos failed (${e.message}): choose it again to retry.`;
    }
  }
  return json({ ok: true, value: r.value, message });
}

async function doContact(env, body) {
  const email = String(body.email ?? '');
  const { rows } = await readTable(env, CONTACTS_TAB);
  const matches = rows.filter((r) => email && String(r.email ?? '') === email);
  const plan = planContact({ field: body.field, value: body.value }, matches.length === 1 ? matches[0] : null);
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  const r = await checkedWrite(env, {
    tab: CONTACTS_TAB, keyCol: 'email', key: email, field: plan.field, expected: body.expected, value: plan.value, also: plan.also,
  });
  if (!r.ok) return json(r, r.status);
  return json({ ok: true, value: r.value, profileSource: plan.also ? plan.also.profile_source : undefined, message: 'Saved.' });
}

// The Deleted contacts tab's headers, making the tab on the first delete.
async function deletedHeaders(env) {
  try {
    const { headers } = await readTable(env, DELETED_TAB);
    if (headers.includes('email') && headers.includes('deleted_at')) return headers;
    if (headers.some(Boolean)) throw new Error('the Deleted contacts tab has no email / deleted_at headers');
  } catch (e) {
    if (!(e.status === 400 && /Unable to parse range/i.test(e.message))) throw e;
    await addTab(env, DELETED_TAB);
  }
  await appendValues(env, DELETED_TAB, [DELETED_HEADERS]);
  return DELETED_HEADERS;
}

async function doContactDelete(env, body) {
  const email = String(body.email ?? '');
  const find = async () => (await readTable(env, CONTACTS_TAB)).rows.filter((r) => email && String(r.email ?? '') === email);
  let matches = await find();
  const plan = planDelete({ expected: body.expected }, matches.length === 1 ? matches[0] : null);
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  // Logged first: if the row delete then fails, the log alone changes nothing visible.
  // Every address the row stands for (other_emails too), so none of them brings it back.
  const headers = await deletedHeaders(env);
  const at = new Date().toISOString();
  await appendValues(env, DELETED_TAB, addressesOf(matches[0]).map((e) => headers.map((h) => ({ email: e, deleted_at: at })[h] ?? '')));
  // Re-found just before deleting, so the row number is current.
  matches = await find();
  if (matches.length !== 1) return json({ ok: false, error: 'The contact moved in the Sheet: reload the page' }, 409);
  const gids = await sheetGids(env);
  if (gids[CONTACTS_TAB] === undefined) return json({ ok: false, error: 'No Contacts tab' }, 404);
  await deleteRow(env, gids[CONTACTS_TAB], matches[0]._row);
  return json({ ok: true, message: 'Deleted from Contacts. Their newsletter subscription is unchanged.' });
}

async function outreach(env) {
  const [contacts, replies] = await Promise.all([readTable(env, CONTACTS_TAB), readTable(env, 'Replies')]);
  const live = contactRows(contacts).rows;
  return { today: ukToday(), hasNextNudge: contacts.headers.includes('next_nudge'), ...(await outreachLists(live, replies.rows, ukToday())) };
}

// The Summary page's sections not in /api/state. Contacts and Replies are read once for
// both outreach counts; organisations take the same Gmail look-ups as their own screen.
async function summary(env, lenv = env) {
  const today = ukToday();
  const main = isMain(env);
  const [issues, pending, subs, dns, lessons, contacts, replies, orgTab, runs, coming, seen, sends, usage, feedbackTab, signups] = await settled([
    readTable(env, 'Issues'), readTable(env, 'Pending'), readTable(env, 'Subscribers'), readTable(env, 'Do Not Send'),
    readLessons(lenv), readTable(env, CONTACTS_TAB), readTable(env, 'Replies'), readOrgTab(env), recentRuns(env, 50), comingUpFile(env),
    visitors(env), readTable(env, 'Sends'),
    readTable(env, 'Claude usage'), readTable(env, ITEM_TAB), readTable(env, 'Sign-ups'),
  ]);
  // Claude spend for every site (4c-2): the API key is shared, so the card gives each site's
  // month and the total. The site shown is the one just read; the others' tabs are read here.
  const spendBy = await settled(siteIds().map((id) => (id === env.SITE ? Promise.resolve(usage)
    : readTable(siteEnv(env, id), 'Claude usage'))));
  const fail = (t) => (t && t.error ? { error: t.error } : null);
  const issueRows = issues.error ? [] : issues.rows;
  let outreachDue;
  let orgsDue;
  if (contacts.error || replies.error) {
    outreachDue = fail(contacts) || fail(replies);
    orgsDue = outreachDue;
  } else {
    const o = await outreachLists(contactRows(contacts).rows, replies.rows, today);
    outreachDue = { seasonal: o.seasonal.length, quiet: o.quiet.length, lead: o.lead.length };
    if (orgTab.error) orgsDue = fail(orgTab);
    else {
      try {
        const { lists } = orgLists(orgsFor(env), await orgContext(env, [replies, contacts, orgTab]));
        orgsDue = { due: lists.due.length, chase: lists.chase.length };
      } catch (e) {
        orgsDue = { error: e.message };
      }
    }
  }
  return {
    today,
    issue: issues.error ? fail(issues) : nextIssue({ today, issues: issueRows, pending: pending.error ? [] : pending.rows, coming: coming.error ? null : coming, site: siteName(env.SITE) }),
    failing: runs.error ? fail(runs) : failingRuns(runs),
    subscribers: subs.error || dns.error ? (fail(subs) || fail(dns)) : subscriberChanges(subs.rows, dns.rows, lastSentDate(today, issueRows)),
    coming: comingWeek(coming, today),
    outreach: outreachDue,
    orgs: orgsDue,
    lessons: lessons.error ? fail(lessons) : lessonRows(lessons).rows.filter((r) => r.status.toLowerCase() === 'proposed').map((r) => ({ id: r.id, lesson: r.lesson })),
    lessonsNeedYou: lessons.error ? null : lessonRows(lessons).rows.filter(lessonNeedsYou).length,
    devTasks: devTasks(),
    // Sign-ups that didn't go through, for Jon to review (no tab yet = none).
    failedSignups: signups.error ? [] : failedSignups(signups.rows),
    // Items that published themselves after a veto window and await Jon's audit (a count).
    autoAudit: feedbackTab.error ? 0 : feedbackTab.rows.filter((r) => String(r.outcome || '').trim() === 'window').length,
    // Claude API spend (lib/claudeusage.js); no tab yet = no figures yet, not an error.
    claudeSpend: usage.error ? { none: true } : claudeSpend(usage.rows, today),
    // [{ site, name, total, lastTotal }] for each site, a missing tab = none yet.
    claudeSpendSites: siteIds().map((id, i) => {
      const t = spendBy[i];
      const c = t && !t.error && Array.isArray(t.rows) ? claudeSpend(t.rows, today) : null;
      return { site: id, name: String(siteConfig(id).name || id), total: c ? c.total : 0, lastTotal: c ? c.lastTotal : 0, none: !c };
    }),
    visitors: seen,
    // The last newsletter sent: sent, bounced, opens, clicks (no per-issue detail).
    lastSent: issues.error || sends.error || dns.error ? null
      : ((await nlStats(env, { issues: issues.rows, sends: sends.rows, dns: dns.rows }, '', false)).issues[0] || null),
  };
}

async function doNudge(env, body) {
  const email = String(body.email ?? '');
  const [contacts, replies] = await Promise.all([readTable(env, CONTACTS_TAB), readTable(env, 'Replies')]);
  const matches = contacts.rows.filter((r) => email && String(r.email ?? '') === email);
  const plan = planNudge(matches.length === 1 ? matches[0] : null, replies.rows, ukToday());
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  if (!(await decide(env, { a: 'nudge', i: await idFor(email) }))) {
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  return json({ ok: true, message: 'Draft requested. It appears under Replies in a minute or two.' });
}

// Draft email from a contact's page: { email, brief }. Holly drafts from the brief (scripts/
// outreach/contactmail.js); the draft waits in Replies.
async function doContactMail(env, body) {
  const email = String(body.email ?? '');
  const brief = cleanBrief(body.brief);
  const [contacts, replies] = await Promise.all([readTable(env, CONTACTS_TAB), readTable(env, 'Replies')]);
  const matches = contacts.rows.filter((r) => email && String(r.email ?? '') === email);
  const plan = planContactEmail(matches.length === 1 ? matches[0] : null, replies.rows, brief, ukToday());
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  if (!(await decide(env, { a: 'contactmail', i: await idFor(email) }, brief))) {
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  return json({ ok: true, message: 'Draft requested. It appears under Replies in a minute or two.' });
}

// Kryten asks Holly for a draft (18 Nov, Jon: "in case I don't want to use the panel"): POST /k
// op "draft" (kryten.js, its own bearer secret) runs the same planning and the same decide()
// as the panel's Draft email / Draft nudge buttons, for the given site. It only starts a
// draft: the draft waits in Replies for Jon's Approve, like any other.
export const KRYTEN_DRAFT_KINDS = ['contactmail', 'nudge', 'linkask'];
export async function krytenDraft(rawEnv, body) {
  const site = String((body && body.site) || DEFAULT_SITE);
  if (!knownSite(site)) return json({ ok: false, error: `Unknown site "${site.slice(0, 40)}"` }, 400);
  const env = siteEnv(rawEnv, site);
  const kind = String((body && body.kind) || '');
  if (kind === 'contactmail') return doContactMail(env, body);
  if (kind === 'nudge') return doNudge(env, body);
  // linkask (26 Nov, Jon): a Link partners row's Draft request / chaser, by its id (fixed wording).
  if (kind === 'linkask') return doLinkAsk(env, body);
  return json({ ok: false, error: `kind must be ${KRYTEN_DRAFT_KINDS.join(' or ')}` }, 400);
}

// Organisation outreach.
// Listings (Local trades, Where to eat; 5 Nov) get the same yearly check (listingEntries).
const ORGS = [
  ...orgEntries({ contacts: contactsData, council: councilData, schools: schoolsData, health: healthData, transport: transportData }),
  ...listingEntries(listingData('lenches'), { retired: RETIRED_LISTINGS }),
];
// Organisations come from the Lenches' bundled data files only. Another site's Commercial
// Listings (18 Nov) are its own trades and eateries (worker/src/listings.js), with its own page
// links and subject, leaving out any the Lenches already checks (same id; scripts/outreach/orgs.js
// allEntries does the same).
const LENCHES_LISTING_IDS = new Set(listingEntries(listingData('lenches')).map((e) => e.id));
const SITE_ORGS = Object.fromEntries(siteIds().filter((id) => id !== DEFAULT_SITE).map((id) => {
  const cfg = siteConfig(id) || {};
  return [id, listingEntries(listingData(id), { url: cfg.url, domain: cfg.domain, skip: LENCHES_LISTING_IDS, retired: RETIRED_LISTINGS })];
}));
const orgsFor = (env) => (isMain(env) ? ORGS : (SITE_ORGS[env.SITE] || []));

// The Org outreach tab, or { headers: [], rows: [], missing: true } if it doesn't exist yet.
async function readOrgTab(env) {
  try {
    return await readTable(env, ORG_TAB);
  } catch (e) {
    if (e.status === 400 && /Unable to parse range/i.test(e.message)) return { headers: [], rows: [], missing: true };
    throw e;
  }
}

// pre: the Replies, Contacts and Org outreach tables when already read (Summary).
async function orgContext(env, pre = null) {
  const [replies, contacts, tab] = pre || await Promise.all([readTable(env, 'Replies'), readTable(env, CONTACTS_TAB), readOrgTab(env)]);
  const ctx = { replies: replies.rows, contacts: contacts.rows, orgRows: tab.rows, hasTab: tab.headers.includes('next_check'), today: ukToday() };
  // In regular contact: those otherwise due (or held by a date) who emailed us from any of their
  // addresses in the last 3 months (one Gmail search each, only for those; a few dozen at most).
  const due = dueOrgs(orgsFor(env), ctx);
  const found = await Promise.all(due.map((d) => gmailAny(env, recentQuery(d.addresses))));
  return { ...ctx, recent: new Set(due.filter((d, i) => found[i]).map((d) => d.id)) };
}

async function doOrgCheck(env, body) {
  const id = String(body.id ?? '');
  const ctx = await orgContext(env);
  const org = orgsFor(env).find((o) => o.id === id) || null;
  const plan = planOrgCheck(org, { ...ctx, orgRow: ctx.orgRows.find((r) => String(r.id ?? '') === id) || null });
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  if (!(await decide(env, { a: 'orgcheck', i: id }))) {
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  return json({ ok: true, message: `${plan.kind === 'chase' ? 'Chaser' : 'Check'} requested. It appears under Replies in a minute or two.` });
}

// One stale-checked Org outreach cell for organisation `id`. Makes the tab, its headers, a
// missing header (at the end) or the organisation's row as needed.
async function orgWrite(env, id, field, expected, value) {
  let { headers, rows, missing } = await readOrgTab(env);
  if (!headers.some(Boolean)) {
    if (missing) await addTab(env, ORG_TAB);
    await appendValues(env, ORG_TAB, [ORG_HEADERS]);
    headers = ORG_HEADERS;
    rows = [];
  } else if (!headers.includes('id')) {
    return json({ ok: false, error: 'The Org outreach tab has no id header' }, 400);
  } else if (!headers.includes(field)) {
    await writeCells(env, [{ range: `'${ORG_TAB}'!${colLetter(headers.length)}1`, values: [[field]] }]);
    headers = [...headers, field];
  }
  if (!rows.some((r) => String(r.id ?? '') === id)) {
    if (String(expected ?? '') !== '') return json({ ok: false, error: 'Changed in the Sheet since you loaded the page', current: '' }, 409);
    await appendValues(env, ORG_TAB, [headers.map((h) => ({ id, [field]: value })[h] ?? '')]);
    return json({ ok: true, value });
  }
  const r = await checkedWrite(env, { tab: ORG_TAB, keyCol: 'id', key: id, field, expected, value });
  return r.ok ? json({ ok: true, value: r.value }) : json(r, r.status);
}

async function doOrgNext(env, body) {
  const id = String(body.id ?? '');
  if (!orgsFor(env).some((o) => o.id === id)) return json({ ok: false, error: 'No such organisation: reload the page' }, 404);
  const plan = planNext(body.value);
  if (plan.error) return json({ ok: false, ...plan }, 400);
  const res = await orgWrite(env, id, 'next_check', body.expected, plan.value);
  // Done (5 Nov): also record the day they confirmed, shown as "Confirmed <day>".
  if (!body.confirm || res.status !== 200) return res;
  const c = await orgWrite(env, id, 'confirmed', body.expected_confirmed, ukToday());
  return c.status === 200 ? res : json({ ok: true, value: plan.value, note: 'Saved; the confirmed date was not updated' });
}

async function doOrgEmails(env, body) {
  const id = String(body.id ?? '');
  if (!orgsFor(env).some((o) => o.id === id)) return json({ ok: false, error: 'No such organisation: reload the page' }, 404);
  const plan = planOtherEmails(body.value);
  if (plan.error) return json({ ok: false, ...plan }, 400);
  return orgWrite(env, id, 'other_emails', body.expected, plan.value);
}

// A listing's address (Org outreach email; typed by Jon, or found on their website). Saving it
// by hand marks email_source "panel".
async function doListingEmail(env, body) {
  const id = String(body.id ?? '');
  if (!orgsFor(env).some((o) => o.id === id && o.listing)) return json({ ok: false, error: 'No such listing: reload the page' }, 404);
  const plan = planListingEmail(body.value);
  if (plan.error) return json({ ok: false, ...plan }, 400);
  const res = await orgWrite(env, id, 'email', body.expected, plan.value);
  if (res.status !== 200) return res;
  // "panel" even when cleared, so the address finder never refills a cell Jon emptied.
  const src = await orgWrite(env, id, 'email_source', body.expected_source, 'panel');
  return src.status === 200 ? json({ ok: true, value: plan.value }) : json({ ok: true, value: plan.value, note: 'Saved; email_source was not updated' });
}

// The Holly lessons tab, or an empty list if it doesn't exist yet.
async function readLessons(env) {
  try {
    return await readTable(env, LESSONS_TAB);
  } catch (e) {
    if (e.status === 400 && /Unable to parse range/i.test(e.message)) return { headers: [], rows: [] };
    throw e;
  }
}

const ukNow = () => {
  const d = new Date();
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return `${ukToday()} ${t}`;
};

// Autonomy screen (stage 2, 2 Nov): a tab not made yet reads as empty.
async function readOptional(env, tab) {
  try {
    return await readTable(env, tab);
  } catch (e) {
    if (e.status === 400 && /Unable to parse range/i.test(e.message)) return { headers: [], rows: [] };
    throw e;
  }
}

// Previous submissions (history.js): decided Pending rows with their site and newsletter dates.
async function submissionsHistory(env) {
  const [pending, issues, feedback] = await Promise.all([readTable(env, 'Pending'), readOptional(env, 'Issues'), readOptional(env, ITEM_TAB)]);
  return submissionHistory({ pending, issues, feedback, today: ukToday() });
}

async function autonomy(env) {
  const [items, replies, pending, pairs] = await Promise.all([
    readOptional(env, ITEM_TAB), readOptional(env, REPLY_TAB), readTable(env, 'Pending'), readSettingsPairs(env),
  ]);
  const setting = pairs.find((p) => p.key === WINDOW_SETTING);
  const emails = pairs.find((p) => p.key === WINDOW_EMAILS);
  return {
    ...autonomyStats({ items, replies }),
    // Veto window (stage 3, autowindow.mjs): the switch, each kind's run of clean decisions,
    // what is in its window now and what published itself and is waiting for the audit.
    window: {
      ...windowStatus({
        settingValue: setting ? setting.value : undefined, feedbackRows: items.rows || [], pendingRows: pending.rows,
        hasColumn: pending.headers.includes(WINDOW_COLUMN),
      }),
      emails: emails ? String(emails.value).trim().toUpperCase() !== 'FALSE' : true,
    },
  };
}

// Hold: stops an item in its veto window publishing itself; it then waits for Jon as usual.
// Not a decision (nothing publishes), so a stale-checked cell write like Ignore.
async function doAutoHold(env, body) {
  const id = String(body.id ?? '');
  const expected = String(body.expected ?? '');
  if (!isWindowTime(expected)) return json({ ok: false, error: 'This item is not in a veto window' }, 400);
  const r = await checkedWrite(env, { tab: 'Pending', keyCol: 'id', key: id, field: WINDOW_COLUMN, expected, value: 'held: by you', onlyStatus: 'pending' });
  return r.ok ? json({ ok: true, value: r.value, message: 'Held: it now waits for you.' }) : json(r, r.status);
}

// Audit of an item that published itself: { id, op: fine | bad, expected }.
async function doAutonomyAudit(env, body) {
  const id = String(body.id ?? '');
  const { rows } = await readOptional(env, ITEM_TAB);
  const matches = rows.filter((r) => id && String(r.item_id ?? '') === id);
  if (matches.length > 1) return json({ ok: false, error: `More than one ${ITEM_TAB} row for this id` }, 409);
  const plan = planAudit(matches[0], { op: String(body.op || ''), expected: body.expected });
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  const r = await checkedWrite(env, { tab: ITEM_TAB, keyCol: 'item_id', key: id, field: plan.field, expected: plan.expected, value: plan.value });
  return r.ok
    ? json({ ok: true, value: r.value, message: plan.value === 'window_ok' ? 'Marked fine: it counts as approved as written.' : 'Marked not right: it counts as a rejection, so this kind stops publishing itself until its latest 20 are clean again.' })
    : json(r, r.status);
}

// Ignore / Count again on one decision: one stale-checked write of its outcome cell.
async function doAutonomyIgnore(env, body) {
  const kind = String(body.kind || '');
  const tab = kind === 'item' ? ITEM_TAB : kind === 'reply' ? REPLY_TAB : '';
  if (!tab) return json({ ok: false, error: 'Unknown kind' }, 400);
  const keyCol = kind === 'item' ? 'item_id' : 'reply_id';
  const id = String(body.id ?? '');
  const { rows } = await readOptional(env, tab);
  const matches = rows.filter((r) => id && String(r[keyCol] ?? '') === id);
  if (matches.length > 1) return json({ ok: false, error: `More than one ${tab} row for this id` }, 409);
  const plan = planIgnore(matches[0], { op: String(body.op || ''), expected: body.expected });
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  const r = await checkedWrite(env, { tab, keyCol, key: id, field: plan.field, expected: plan.expected, value: plan.value });
  return r.ok
    ? json({ ok: true, value: r.value, message: body.op === 'ignore' ? 'Ignored: left out of the counts and of Holly\'s learning.' : 'Counted again.' })
    : json(r, r.status);
}

// Rimmer: Dismiss, Send to Kryten, or Fix… / Apply / Discard on one finding (rimmer.js plans
// each as one stale-checked write; Fix… and Apply then go through decide()).
// This site's Replies plus every other site's (read-only; a Sheet that can't be read adds
// nothing), so a link request sent from one site for both counts on each (links.mjs requestsFor).
async function linkReplies(env) {
  const site = env.SITE || DEFAULT_SITE;
  const [own, ...others] = await Promise.all([readTable(env, 'Replies'),
    ...siteIds().filter((id) => id !== site).map((id) => readTable(siteEnv(env, id), 'Replies').catch(() => ({ rows: [] })))]);
  return bothReplies(own.rows, others.map((o) => o.rows || []));
}

// SEO → Inbound links: Draft request / Draft chaser. Holly's fixed wording (scripts/outreach/
// linkask.js) waits in Replies for Jon's Approve.
async function doLinkAsk(env, body) {
  const id = String(body.id ?? '');
  const [{ rows }, replies] = await Promise.all([readOptional(env, LINK_TAB), linkReplies(env)]);
  const matches = rows.filter((r) => id && String(r.id ?? '') === id);
  if (matches.length > 1) return json({ ok: false, error: 'More than one partner with this id' }, 409);
  const plan = planLinkAsk(matches[0], replies, ukToday(), env.SITE || DEFAULT_SITE);
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  if (plan.kind === 'chase') {
    // No chaser while emails are going back and forth (27 Nov 2026, Jon): any mail from or to
    // them in Gmail since the request (2 minutes' grace for the request itself) stops it.
    const { requestSentAt } = requestsFor(id, replies, env.SITE || DEFAULT_SITE);
    const after = ukEpoch(requestSentAt);
    let heard = '';
    try {
      if (after && (await gmailAny(env, `{${theirMail(matches[0].email).query}} after:${after + 120}`))) heard = ukToday();
    } catch (e) {
      return json({ ok: false, error: `Not drafted: Gmail could not be checked for emails with them (${e.message}). Try again later.` }, 502);
    }
    if (heard) {
      return json({ ok: false, error: 'Not drafted: Gmail shows emails with them since your request. Carry on in that thread, or mark them Declined or Not now' }, 409);
    }
  }
  if (!(await decide(env, { a: 'linkask', i: id }))) {
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  return json({ ok: true, kind: plan.kind, message: `${plan.kind === 'chase' ? 'Chaser' : 'Request'} requested. It appears under Replies in a minute or two.` });
}

// SEO → Inbound links: one stale-checked cell of a Link partners row (links.js planLinkEdit).
async function doLinkEdit(env, body) {
  const id = String(body.id ?? '');
  const { rows } = await readOptional(env, LINK_TAB);
  const matches = rows.filter((r) => id && String(r.id ?? '') === id);
  if (matches.length > 1) return json({ ok: false, error: 'More than one partner with this id' }, 409);
  const plan = planLinkEdit(matches[0], body, ukToday());
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  const r = await checkedWrite(env, { tab: LINK_TAB, keyCol: 'id', key: id, field: plan.field, expected: plan.expected, value: plan.value, also: plan.also });
  if (!r.ok) return json(r, r.status);
  return json({ ok: true, value: plan.value, message: 'Saved.' });
}

async function doRimmer(env, body, what) {
  const id = String(body.id ?? '');
  const { rows } = await readOptional(env, RIMMER_TAB);
  const matches = rows.filter((r) => id && String(r.id ?? '') === id);
  if (matches.length > 1) return json({ ok: false, error: 'More than one Rimmer row for this id' }, 409);
  const row = matches[0];
  const plan = what === 'dismiss' ? planDismiss(row)
    : what === 'kryten' ? planKryten(row, body.note)
      : what === 'review' ? planReview(row, String(body.op || ''), body.note)
      : planFix(row, { op: String(body.op || ''), note: body.note, expected: body.expected });
  if (plan.error) return json({ ok: false, ...plan }, plan.status);
  const r = await checkedWrite(env, { tab: RIMMER_TAB, keyCol: 'id', key: id, field: plan.field, expected: plan.expected, value: plan.value, also: plan.also || null });
  if (!r.ok) return json(r, r.status);
  if (plan.action && !(await decide(env, { a: plan.action, i: id }))) {
    // Put it back, so the panel doesn't wait for a run that never starts.
    await checkedWrite(env, { tab: RIMMER_TAB, keyCol: 'id', key: id, field: plan.field, expected: plan.value, value: plan.expected }).catch(() => {});
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  const msg = {
    dismiss: 'Dismissed: Rimmer won\'t raise it again.',
    kryten: 'Sent to Kryten: he deals with these each evening (20:47).',
    review_ok: 'Thanks: marked as checked.',
    review_redo: 'Sent back to Kryten with your note: he looks at it this evening.',
    rfix: 'Holly is looking for the entry and drafting a fix…',
    rfix_ok: 'Applying the fix: the site rebuilds in a few minutes.',
  }[plan.say || plan.action || what] || 'Fix discarded.';
  return json({ ok: true, value: plan.value, message: msg });
}

// Apply all ticked (5 Nov, Jon): each ticked fix stale-checked to applying (as Apply does), then one
// decide() rfix_all for those that moved, so rimmer-fix.yml applies them with one commit and build.
// A finding that changed meanwhile is skipped and named; the rest go ahead.
async function doRimmerMany(env, body) {
  const { rows } = await readOptional(env, RIMMER_TAB);
  const planned = planApplyMany(rows, body.items);
  if (planned.error) return json({ ok: false, ...planned }, planned.status);
  const moved = [];
  const skipped = [];
  for (const { id, plan } of planned.plans) {
    if (plan.error) { skipped.push({ id, error: plan.error }); continue; }
    const r = await checkedWrite(env, { tab: RIMMER_TAB, keyCol: 'id', key: id, field: plan.field, expected: plan.expected, value: plan.value });
    if (r.ok) moved.push({ id, plan }); else skipped.push({ id, error: r.error || 'Changed since you loaded the page' });
  }
  if (!moved.length) return json({ ok: false, error: 'None of those fixes could be applied: reload the page', skipped }, 409);
  if (!(await decide(env, { a: 'rfix_all', i: batchId(), b: moved.map((m) => m.id).join(',') }))) {
    for (const { id, plan } of moved) {
      await checkedWrite(env, { tab: RIMMER_TAB, keyCol: 'id', key: id, field: plan.field, expected: plan.value, value: plan.expected }).catch(() => {});
    }
    return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
  }
  const n = moved.length;
  return json({
    ok: true, applied: moved.map((m) => m.id), skipped,
    message: `Applying ${n} fix${n === 1 ? '' : 'es'} together: the site rebuilds once, in a few minutes.${skipped.length ? ` ${skipped.length} skipped (changed meanwhile).` : ''}`,
  });
}

async function doLesson(env, body) {
  const op = String(body.op || '');
  const id = String(body.id ?? '');
  if (op === 'add') {
    const c = cleanLesson(body.value);
    if (c.error) return json({ ok: false, ...c }, c.status);
    let t = await readLessons(env);
    if (!t.headers.includes('lesson')) {
      if (t.headers.some(Boolean)) return json({ ok: false, error: 'The Holly lessons tab has no lesson column' }, 409);
      if (!t.headers.length) await addTab(env, LESSONS_TAB).catch(() => {});
      await appendValues(env, LESSONS_TAB, [LESSON_HEADERS]);
      t = { headers: LESSON_HEADERS, rows: [] };
    }
    const { row, values } = newLessonRow(t.headers, t.rows, c.value, ukToday(), ukNow());
    await appendValues(env, LESSONS_TAB, [values]);
    return json({ ok: true, row, message: 'Lesson added. Holly uses it from the next run.' });
  }
  const t = await readLessons(env);
  const matches = t.rows.filter((r) => id && String(r.id ?? '') === id);
  const row = matches.length === 1 ? matches[0] : null;
  if (op === 'edit') {
    const c = cleanLesson(body.value);
    if (c.error) return json({ ok: false, ...c }, c.status);
    const r = await checkedWrite(env, { tab: LESSONS_TAB, keyCol: 'id', key: id, field: 'lesson', expected: body.expected, value: c.value });
    return r.ok ? json({ ok: true, value: r.value, message: 'Lesson saved.' }) : json(r, r.status);
  }
  if (op === 'delete') {
    if (!row) return json({ ok: false, error: 'No such lesson: reload the page' }, 404);
    if (String(row.lesson ?? '') !== String(body.expected ?? '')) {
      return json({ ok: false, error: 'Changed in the Sheet since you loaded the page', current: String(row.lesson ?? '') }, 409);
    }
    const gids = await sheetGids(env);
    if (gids[LESSONS_TAB] === undefined) return json({ ok: false, error: 'No Holly lessons tab' }, 404);
    await deleteRow(env, gids[LESSONS_TAB], row._row);
    return json({ ok: true, message: 'Lesson deleted.' });
  }
  if (op === 'accept') {
    const plan = planLessonAccept({ expected: body.expected, expectedNotes: body.expectedNotes }, row);
    if (plan.error) return json({ ok: false, ...plan, ...(plan.status === 409 && row ? { current: String(row.lesson ?? '') } : {}) }, plan.status);
    const r = await checkedWrite(env, { tab: LESSONS_TAB, keyCol: 'id', key: id, field: 'lesson', expected: body.expected, value: plan.value,
      guard: (cur) => (String(cur.notes ?? '').trim() === String(body.expectedNotes ?? '').trim() ? '' : 'Changed in the Sheet since you loaded the page'),
      also: { notes: `suggested wording accepted ${ukToday()}` } });
    return r.ok ? json({ ok: true, value: r.value, message: 'New wording saved. Holly uses it from the next run.' }) : json(r, r.status);
  }
  if (op === 'status') {
    const plan = planLessonStatus({ action: body.action, expected: body.expected }, row);
    if (plan.error) return json({ ok: false, ...plan, ...(plan.status === 409 && row ? { current: String(row.status ?? '') } : {}) }, plan.status);
    const r = await checkedWrite(env, { tab: LESSONS_TAB, keyCol: 'id', key: id, field: 'status', expected: body.expected, value: plan.value, also: { decided_at: ukNow() } });
    if (!r.ok) return json(r, r.status);
    return json({ ok: true, value: r.value, message: plan.value === 'retired' ? 'Lesson retired. Holly stops using it from the next run.' : 'Lesson back in use from the next run.' });
  }
  if (op === 'decide') {
    const plan = planLessonDecision({ action: body.action, id }, row);
    if (plan.error) return json({ ok: false, ...plan }, plan.status);
    if (!(await decide(env, plan.p))) {
      return json({ ok: false, error: 'GitHub did not accept the request. Nothing has changed; try again in a few minutes.' }, 502);
    }
    return json({ ok: true, message: `${ACTIONS[plan.p.a][1]}. It takes a minute or two to show.` });
  }
  return json({ ok: false, error: `Unknown op "${op}"` }, 400);
}

const fromResult = (r) => (r.ok ? json(r) : json(r, r.status));

// Photos file management: one operation per request.
const FILE_OPS = {
  rename: (env, b) => renameFile(env, { id: String(b.id || ''), expected: b.expected, name: b.name }),
  move: (env, b) => moveFile(env, { id: String(b.id || ''), expectedParent: b.expectedParent, to: b.to }),
  discard: (env, b) => discardFile(env, {
    id: String(b.id || ''), expected: b.expected, expectedParent: b.expectedParent, confirmPublished: b.confirmPublished === true,
  }),
  restore: (env, b) => restoreFile(env, { id: String(b.id || ''), expectedParent: b.expectedParent }),
};

async function doFileOp(env, body) {
  const op = FILE_OPS[String(body.op || '')];
  if (!op) return json({ ok: false, error: `Unknown operation "${body.op}"` }, 400);
  return fromResult(await op(env, body));
}

/* --------------------------------------------------------------- images -- */

async function mailImages(env, url) {
  const m = String(url.searchParams.get('m') || '');
  if (!/^[A-Za-z0-9]{6,40}$/.test(m)) return json({ error: 'Bad message id' }, 400);
  return json({ images: await gmailImageParts(env, m) });
}

// A contact's message history (messages.js): GET /admin/api/contact-messages?email=
async function contactMessages(env, url) {
  const email = String(url.searchParams.get('email') || '');
  const [contacts, replies] = await Promise.all([readTable(env, CONTACTS_TAB), readTable(env, 'Replies')]);
  const row = contacts.rows.find((r) => email && String(r.email ?? '') === email);
  if (!row || isIgnore(row)) return json({ error: 'No such contact: reload the page' }, 404);
  const addresses = addressesOf(row);
  const hollyIds = new Set(replies.rows.filter((r) => String(r.status) === 'sent' && r.sent_gmail_id).map((r) => String(r.sent_gmail_id)));
  const found = await gmailSearchTexts(env, historyQuery(addresses), MAX_MESSAGES);
  return json({ messages: history(found, { addresses, hollyIds }), max: MAX_MESSAGES });
}

async function mailText(env, url) {
  const m = String(url.searchParams.get('m') || '');
  if (!/^[A-Za-z0-9]{6,40}$/.test(m)) return json({ error: 'Bad message id' }, 400);
  return json(await gmailText(env, m));
}

async function image(env, path, url) {
  let m = path.match(/^\/admin\/img\/mail\/([A-Za-z0-9]{6,40})\/([0-9.]{1,20})$/);
  let got;
  try {
    if (m) {
      got = await gmailImage(env, m[1], m[2]);
    } else if ((m = path.match(/^\/admin\/img\/drive\/([A-Za-z0-9_-]{10,100})$/))) {
      const size = Math.min(Math.max(Number(url.searchParams.get('size')) || 0, 0), 1600);
      got = await driveImage(env, m[1], size);
    } else {
      return new Response('Not found', { status: 404, headers: SECURITY_HEADERS });
    }
  } catch (e) {
    console.error(`Admin image ${path}: ${e.message}`);
    return new Response('Image not available', { status: e.status === 404 || e.status === 415 ? e.status : 502, headers: SECURITY_HEADERS });
  }
  return new Response(got.bytes, {
    headers: {
      ...SECURITY_HEADERS,
      'content-type': got.type,
      'content-disposition': 'inline',
      // Private to this browser; an image under an id never changes.
      'cache-control': 'private, max-age=86400',
    },
  });
}

/* ---------------------------------------------------------------- entry -- */

export async function handleAdmin(request, rawEnv) {
  const auth = await verifyAccess(request, rawEnv);
  if (!auth.email) {
    console.log(`Admin refused: ${auth.error}`);
    return forbidden();
  }
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  // The site this request is for (4c-1): the panel sends the one it shows in x-site (frames and
  // new tabs: ?site=). An unknown name is refused, never quietly taken as the Lenches; none = the
  // Lenches. env is that site's (its Sheet; dispatches carry it); lenv the Lenches', for what
  // both sites share: Holly lessons (one tab, in the Lenches Sheet), Photos, Site visitors.
  const asked = String(request.headers.get('x-site') || url.searchParams.get('site') || '').trim();
  if (asked && !knownSite(asked)) return json({ ok: false, error: `Unknown site "${asked.slice(0, 40)}": reload the page` }, 400);
  const env = siteEnv(rawEnv, asked || DEFAULT_SITE);
  const lenv = siteEnv(rawEnv, DEFAULT_SITE);

  try {
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (path === '/admin') return shell();
      if (path === '/admin/panel-key') return keyPage(await panelKey(env, auth.email));
      if (path === '/admin/app.js') return asset(CLIENT_JS, 'text/javascript');
      if (path === '/admin/app.css') return asset(CLIENT_CSS, 'text/css');
      if (path === '/admin/pageedit.js') return asset(PAGEEDIT_JS, 'text/javascript');
      if (path === '/admin/pageedit.css') return asset(PAGEEDIT_CSS, 'text/css');
      if (path === '/admin/page') {
        const pg = await editorPage(env, {
          page: url.searchParams.get('p'), origin: url.origin, csrf: await makeCsrf(env, auth.email), version: PAGEEDIT_VERSION,
        });
        return new Response(pg.html, {
          status: pg.status,
          headers: { ...SECURITY_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': pg.csp },
        });
      }
      if (path === '/admin/draft') return draftPage(await draftHtml(await readDraft(env, DRAFT_RANGE)));
      // The same draft with the editor in it (Edit text on the draft screen; entryedit.js).
      if (path === '/admin/draft-edit') {
        return draftEditPage(await readDraft(env, DRAFT_RANGE), { origin: url.origin, csrf: await makeCsrf(env, auth.email), version: PAGEEDIT_VERSION, site: env.SITE });
      }
      if (path === '/admin/api/entry') return fromResult(await entryInfo(env, String(url.searchParams.get('key') || '')));
      if (path === '/admin/api/entry-status') {
        const q = (k) => String(url.searchParams.get(k) || '');
        return fromResult(await entryStatus(env, { id: q('id'), at: q('at'), page: q('p'), text: q('text').slice(0, 200) }));
      }
      if (path === '/admin/api/draft') return json({ meta: draftMeta(await readDraft(env, DRAFT_META_RANGE)) });
      if (path === '/admin/api/mail-images') return await mailImages(env, url);
      if (path === '/admin/api/mail-text') return await mailText(env, url);
      if (path === '/admin/api/session') {
        return json({ email: auth.email, csrf: await makeCsrf(env, auth.email), site: env.SITE, siteName: String(siteConfig(env.SITE).name || env.SITE), sites: siteList() });
      }
      if (path === '/admin/api/state') return json(await state(env, auth.email, lenv));
      if (path === '/admin/api/contacts') return json(contactRows(await readTable(env, CONTACTS_TAB)));
      if (path === '/admin/api/contact-messages') return await contactMessages(env, url);
      if (path === '/admin/api/outreach') return json(await outreach(env));
      if (path === '/admin/api/orgs') return json(orgLists(orgsFor(env), await orgContext(env)));
      if (path === '/admin/api/lessons') return json(lessonRows(await readLessons(lenv)));
      if (path === '/admin/api/autonomy') return json(await autonomy(env));
      if (path === '/admin/api/history') return json(await submissionsHistory(env));
      if (path === '/admin/api/summary') return json(await summary(env, lenv));
      if (path === '/admin/api/site-visitors') return json(await visitorHistory(env));
      if (path === '/admin/api/visitor-sources') return json(await visitorSources(env, Number(url.searchParams.get('days')) || 7));
      if (path === '/admin/api/links') {
        const [tab, replies] = await Promise.all([readOptional(env, LINK_TAB), linkReplies(env)]);
        return json(linkPartners(tab, replies, ukToday(), env.SITE || DEFAULT_SITE));
      }
      if (path === '/admin/api/seo') {
        const [report, consoleData] = await Promise.all([seoReportFile(env), searchConsole(env)]);
        return json({ ...report, console: consoleData });
      }
      if (path === '/admin/api/rankings') {
        const kw = url.searchParams.get('serp');
        if (kw !== null) return json(await rankSerp(env, String(kw).slice(0, 200), String(url.searchParams.get('device') || 'mobile')));
        return json(await rankings(env));
      }
      if (path === '/admin/api/nlstats') {
        const [issues, sends, dns] = await Promise.all([readTable(env, 'Issues'), readTable(env, 'Sends'), readTable(env, 'Do Not Send')]);
        return json(await nlStats(env, { issues: issues.rows, sends: sends.rows, dns: dns.rows }, String(url.searchParams.get('i') || '')));
      }
      if (path === '/admin/api/send-progress') {
        const i = String(url.searchParams.get('i') || '');
        const m = String(url.searchParams.get('m') || 'live');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(i) || !PROGRESS_MODES.includes(m)) return json({ error: 'Bad issue or mode' }, 400);
        const [issues, sends] = await Promise.all([readTable(env, 'Issues'), readTable(env, 'Sends')]);
        return json(sendProgress(sends.rows, issues.rows, i, m));
      }
      if (path === '/admin/api/rimmer') return json(rimmerRows(await readOptional(env, RIMMER_TAB)));
      if (path === '/admin/api/runs') return json({ runs: await recentRuns(env, 20) });
      if (path === '/admin/api/build-status') {
        const st = await buildStatus(env, url.searchParams.get('sha'), url.searchParams.get('at'));
        // Built is not yet visible: wait until the published page shows the new wording.
        if (st.ok && st.state === 'live' && !(await showsText(env, url.searchParams.get('p'), url.searchParams.get('text')))) {
          st.state = 'building';
          st.phase = 'publishing';
        }
        return fromResult(st);
      }
      if (path === '/admin/api/photo-file') return fromResult(await fileInfo(lenv, String(url.searchParams.get('id') || '')));
      if (path === '/admin/api/photo-group') return fromResult(await dupMembers(lenv, String(url.searchParams.get('id') || '')));
      if (path === '/admin/api/photo-tidy') return fromResult(await tidyList(lenv));
      if (path === '/admin/api/photo-name') {
        return fromResult(await previewName(lenv, { id: String(url.searchParams.get('id') || ''), name: String(url.searchParams.get('name') || '') }));
      }
      if (path.startsWith('/admin/img/')) return await image(env, path, url);
      return json({ error: 'Not found' }, 404);
    }
    if (request.method === 'POST') {
      if (!sameOrigin(request)) return json({ ok: false, error: 'Cross-site request refused' }, 403);
      if (!(await checkCsrf(env, auth.email, request.headers.get('x-csrf-token')))) {
        return json({ ok: false, error: 'Session expired: reload the page' }, 403);
      }
      const body = await readJson(request);
      if (!body) return json({ ok: false, error: 'Bad request' }, 400);
      if (path === '/admin/api/edit') return await doEdit(String(body.tab || '') === 'Health' ? lenv : env, body);
      if (path === '/admin/api/action') return await doAction(env, body);
      if (path === '/admin/api/suggest') return await doSuggest(env, body, lenv);
      if (path === '/admin/api/contact') return await doContact(env, body);
      if (path === '/admin/api/contact-delete') return await doContactDelete(env, body);
      if (path === '/admin/api/nudge') return await doNudge(env, body);
      if (path === '/admin/api/contactmail') return await doContactMail(env, body);
      if (path === '/admin/api/orgcheck') return await doOrgCheck(env, body);
      if (path === '/admin/api/orgnext') return await doOrgNext(env, body);
      if (path === '/admin/api/orgemails') return await doOrgEmails(env, body);
      if (path === '/admin/api/listingemail') return await doListingEmail(env, body);
      if (path === '/admin/api/lesson') return await doLesson(lenv, body);
      if (path === '/admin/api/autonomy-ignore') return await doAutonomyIgnore(env, body);
      if (path === '/admin/api/autonomy-audit') return await doAutonomyAudit(env, body);
      if (path === '/admin/api/auto-hold') return await doAutoHold(env, body);
      if (path === '/admin/api/photo-file') return await doFileOp(lenv, body);
      if (path === '/admin/api/link-edit') return await doLinkEdit(env, body);
      if (path === '/admin/api/signup-reviewed') {
        const id = String(body.id ?? '');
        if (!/^su-\d{8}-[a-z0-9]{6}$/.test(id)) return json({ ok: false, error: 'Not a sign-up id' }, 400);
        const r = await checkedWrite(env, { tab: 'Sign-ups', keyCol: 'id', key: id, field: 'status', expected: 'review', value: 'reviewed' });
        if (!r.ok) return json(r, r.status);
        return json({ ok: true, message: 'Marked reviewed.' });
      }
      if (path === '/admin/api/link-ask') return await doLinkAsk(env, body);
      if (path === '/admin/api/link-check-now') {
        if (!(await dispatch(env, 'link-check', { by: 'panel' }, 2))) return json({ ok: false, error: 'GitHub did not accept the request. Try again in a few minutes.' }, 502);
        return json({ ok: true, message: 'Checking partners\u2019 websites: reload this page in about two minutes.' });
      }
      if (path === '/admin/api/ingest-now') {
        if (!(await dispatch(env, 'ingest', { by: 'panel' }, 2))) return json({ ok: false, error: 'GitHub did not accept the request. Try again in a few minutes.' }, 502);
        return json({ ok: true, message: 'Checking email: new items show here in a few minutes.' });
      }
      if (path === '/admin/api/rimmer-dismiss') return await doRimmer(env, body, 'dismiss');
      if (path === '/admin/api/rimmer-kryten') return await doRimmer(env, body, 'kryten');
      if (path === '/admin/api/rimmer-review') return await doRimmer(env, body, 'review');
      if (path === '/admin/api/rimmer-fix') return await doRimmer(env, body, 'fix');
      if (path === '/admin/api/rimmer-apply-many') return await doRimmerMany(env, body);
      if (path === '/admin/api/rimmer-run') {
        const scope = String(body.scope || '');
        if (!CHECK_SCOPES.includes(scope)) return json({ ok: false, error: 'Unknown check' }, 400);
        if (!(await dispatch(env, 'rimmer', { scope }, 2))) return json({ ok: false, error: 'GitHub did not accept the request. Try again in a few minutes.' }, 502);
        return json({ ok: true, message: scope === 'newsletter' ? 'Checking the newsletter: findings show here in a few minutes.' : 'Checking the website: findings show on Summary in a few minutes.' });
      }
      if (path === '/admin/api/draft-refresh') {
        if (!(await dispatch(env, 'newsletter-draft', {}, 2))) return json({ ok: false, error: 'GitHub did not accept the request. Try again in a few minutes.' }, 502);
        return json({ ok: true, message: 'Refreshing: the new draft shows in a minute or two.' });
      }
      if (path === '/admin/api/newsletter') return await doNewsletter(env, body);
      if (path === '/admin/api/page-save') return fromResult(await savePage(env, body));
      if (path === '/admin/api/recommend-adjust') return fromResult(await adjustRecommendation(env, body));
      if (path === '/admin/api/entry-save') {
        return fromResult(await saveEntry(env, body, { meta: draftMeta(await readDraft(env, DRAFT_META_RANGE)) }));
      }
      return json({ ok: false, error: 'Not found' }, 404);
    }
    return new Response('Method not allowed', { status: 405, headers: SECURITY_HEADERS });
  } catch (e) {
    console.error(`Admin ${request.method} ${path}: ${e.stack || e.message}`);
    return json({ ok: false, error: e.message }, 502);
  }
}
