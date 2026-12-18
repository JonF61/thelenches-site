// worker/src/admin/ui/client.js
// Panel script, served as /admin/app.js. Plain browser JavaScript, no framework. All text
// from the Sheet or email goes in as text nodes (never innerHTML), so nothing in an item
// can inject markup. Every write sends the value the page loaded (stale-write check).
// Photos: a collapsible folder tree built from the live Drive folders, tick boxes, drag and
// drop onto folders (desktop), Move to… (phone), each move stale-checked, with Undo.
// To delete (last in the Photos menu): what is in it, where from and when, Restore; Reject,
// drag, Move to… and "Move to To delete" all move a photo there, always after a confirm.
// Suggested images: on a Queue card for an event with no image, the run's suggestions (own
// photo, organiser's site, library) with Choose and "None of these" (stale-checked writes).
// Past events: organisers' images whose event is over. After any action the middle list
// keeps its scroll, selection and open folders (render reuses unchanged cards).
// Contacts: a list (search; status, village and organisation filters; newest contact first)
// and a page per contact; each field saves on its own, stale-checked.
// Outreach (26 Oct): who is due a nudge (seasonal, gone quiet, leads; /admin/api/outreach),
// with Draft nudge (Holly drafts; the draft appears under Replies), Snooze 3 months, Never nudge,
// and Clear for those held back (next_nudge writes through /admin/api/contact).
// A contact's page has Draft email (1 Nov): a brief for Holly (/admin/api/contactmail).
// Organisations (27 Oct): every organisation the site lists and where its yearly check is
// (/admin/api/orgs), with Draft check / Draft chaser (/admin/api/orgcheck), and Done, Snooze
// 3 months, Never and Clear (next_check writes through /admin/api/orgnext).
// Summary (28 Oct): first in the menu and the page the panel opens on; one short section per
// screen, written by code from /admin/api/state and /admin/api/summary, each linking to its screen.
// Newsletter draft (28 Oct): the next issue as it would be built now (or as built, once it is),
// framed from /admin/draft, with Refresh (runs newsletter-draft.yml), Rebuild (nlquiet: sends
// nothing) and, once built, Test send (nltest: the preview to Jon only); the top bar's Newsletter chip
// opens it (it replaced the Feedback chip).
// Written without backticks or dollar-brace so it can live inside String.raw below.

// Bump when the script or stylesheet changes, so browsers fetch the new one.
export const UI_VERSION = '62';

export const CLIENT_JS = String.raw`
(function () {
  'use strict';

  var S = { data: null, csrf: '', view: 'summary', filter: 'all', sel: {}, lastTab: {}, done: {}, imgs: {}, pf: '', files: {}, open: {},
    picked: {}, ff: '', openF: {}, drag: null, busy: false, order: {}, shown: '' };
  var wideQ = window.matchMedia('(min-width: 900px)');
  var wide = function () { return wideQ.matches; };
  // The site this tab shows (Harvington stage 4c-1, 16 Nov): ?site= in the address, else the one
  // chosen last time in this browser, else the Lenches. Fixed for the life of the tab (the address
  // keeps it, so a reload stays put and two tabs can show different sites); every call sends it
  // (x-site) and the Worker reads and writes that site's Sheet.
  var MAIN_SITE = 'lenches';
  var SITE = (function () {
    var q = '';
    var kept = '';
    try { q = new URLSearchParams(location.search).get('site') || ''; } catch (e) { q = ''; }
    try { kept = localStorage.getItem('panelSite') || ''; } catch (e) { kept = ''; }
    var ok = function (x) { return /^[a-z]{1,30}$/.test(x); };
    var s = ok(q) ? q : (ok(kept) ? kept : MAIN_SITE);
    try { localStorage.setItem('panelSite', s); } catch (e) { /* private window: not remembered */ }
    try { if (q !== s) history.replaceState(null, '', location.pathname + '?site=' + encodeURIComponent(s) + location.hash); } catch (e) { /* fine */ }
    return s;
  })();
  try { document.documentElement.setAttribute('data-site', SITE); } catch (e) { /* fine */ }
  var mainSite = function () { return SITE === MAIN_SITE; };
  // Screens for the Lenches alone: the Photos library (Lenches Photos in Drive).
  var LENCHES_ONLY = { photos: 1 };
  var shownHere = function (view) { return mainSite() || !LENCHES_ONLY[view]; };
  // This site's address (no trailing slash), for links to its pages.
  var siteUrl = function () { return str(siteOf(SITE).url) || 'https://thelenches.org.uk'; };
  // Screens with nothing to show yet on this site (4c-2), with what to say instead: no newsletter
  // while Settings newsletter_mode is off (Harvington until stage 5), no visitor counts until the
  // site carries the analytics beacon (launch). The Lenches always shows everything.
  function notYet(view) {
    if (mainSite() || !S.data) return '';
    var name = siteOf(SITE).name;
    if ((view === 'draft' || view === 'stats') && S.data.newsletterMode === 'off') {
      return name + ' has no newsletter yet (its Settings tab has newsletter_mode off). This screen fills in once its newsletter starts.';
    }
    if (view === 'visitors' && !siteOf(SITE).analytics) {
      return 'Visitor counts for ' + name + ' start when the website launches and its pages carry the analytics code.';
    }
    return '';
  }
  var withSite = function (path) { return path + (path.indexOf('?') < 0 ? '?' : '&') + 'site=' + encodeURIComponent(SITE); };
  // Every screen (each has an intro and How this works). Owed has no screen of its own since 17 Dec:
  // Replies lists it under "Still owed a reply", and anything that opened Owed opens Replies.
  var VIEWS = [['summary', 'Summary'], ['draft', 'Newsletter draft'], ['stats', 'Newsletter'], ['visitors', 'Website'], ['seo', 'SEO'], ['queue', 'Submissions'], ['replies', 'Replies'], ['feedback', 'Feedback'], ['suggestions', 'Suggestions'], ['autonomy', 'Autonomy'], ['lessons', 'Lessons'], ['contacts', 'Contacts'], ['photos', 'Photos'], ['activity', 'Activity']];
  // The menu (Jon, 17 Dec: fewer items): a group is one menu entry whose screens are tabs at its top.
  // Inbox opens on its first tab with something waiting; Stats and Holly on the tab used last.
  var MENU = [['summary', 'Summary'], ['draft', 'Newsletter draft'], ['statsg', 'Stats', ['stats', 'visitors']], ['seo', 'SEO'],
    ['inbox', 'Inbox', ['queue', 'replies', 'feedback', 'suggestions']], ['holly', 'Holly', ['autonomy', 'lessons']],
    ['contacts', 'Contacts'], ['photos', 'Photos'], ['activity', 'Activity']];
  var viewLabel = function (v) { for (var i = 0; i < VIEWS.length; i += 1) if (VIEWS[i][0] === v) return VIEWS[i][1]; return v; };
  var groupOf = function (v) { for (var i = 0; i < MENU.length; i += 1) if (MENU[i][2] && MENU[i][2].indexOf(v) >= 0) return MENU[i]; return null; };
  // Health has no menu entry (28 Oct): the top bar's Diagnostic and Watchdog open it, as does Summary's Site health.
  // A reminder of what each page holds, shown at its top (wording agreed with Jon 26 Oct).
  var INTROS = {
    seo: 'How the site does in Google: where we rank for each search phrase (Rankings), Search Console’s figures, each page’s set-up (On-page SEO) and which other websites link to us (Inbound links).',
    draft: 'The next newsletter as it would be built now from what is approved. It updates after each approval and every 3 hours. Once the issue is built on Thursday, this shows it exactly as built. Edit text lets you change entries\' wording and links here.',
    visitors: 'How many people use the website: page views and visits by day and by month, the most viewed pages, where visitors come from and how fast pages load. Counts only: nobody can be identified.',
    stats: 'How each newsletter did: how many it went to, bounces, and anonymous opens and link clicks. Counts are totals only: nobody can see who opened or clicked.',
    summary: 'What needs you now, and what is coming up, in one place. Tap a heading to open its page.',
    autonomy: 'Progress towards Holly acting on her own, kind by kind, and the veto window: emailed write-ups of a kind you switch on publish themselves after a few hours unless you stop them. Ignore a decision (a test or a slip) to leave it out of the counts and of Holly\'s learning.',
    queue: 'Events and notices sent in by email or picked up from feeds, waiting for you to approve or reject. Approved items go on the website and into Thursday\'s newsletter.',
    replies: 'Holly\'s draft emails waiting for you to Approve, Edit, Redraft or Reject. Below them: emails still owed a reply, and everything already sent.',
    suggestions: 'New Local trades and Where to eat entries suggested by readers through the forms on those pages, already confirmed by email. Approve adds the entry to the page as shown; Edit lets you change it first.',
    feedback: 'Comments and corrections from readers via the website\'s feedback form, to approve, reject or postpone, with Holly\'s replies to them.',
    lessons: 'Rules Holly follows in every draft, for both websites (one list, kept in the Lenches Sheet). Approve or reject the weekly suggestions, edit, retire or delete any lesson, or add your own (yours count as approved).',
    contacts: 'Everyone who sends in, or could send in, news and events, with their profile, contributions and status. Outreach shows who is due a friendly nudge; Organisations, the yearly check of each organisation\'s entry on the site.',
    photos: 'Photos in the Lenches Photos folders in Google Drive. Approve or reject new ones, rename them, or move them between folders.',
    health: 'The daily diagnostic, the watchdog and the Google account the panel uses. Look here if something seems wrong.',
    activity: 'What the website\'s automatic jobs on GitHub are doing: checking email, publishing, building the site, sending. Newest first; tap a name to open it on GitHub.'
  };
  // How this works (Jon, 4 Nov: every screen says how to use it and what its words mean): a folded
  // guide under each screen's intro. [term, meaning] pairs; a plain string is a sentence on its own.
  var HELP = {
    seo: [
      'Each page has one search phrase (the words we want it found for, agreed with you). Every site build checks the page against it.',
      ['Search title', 'the blue headline Google shows (seoTitle). Google cuts it after about 60 characters.'],
      ['Description', 'the grey text under it in Google. About 155 characters are shown.'],
      ['Main heading', 'the big heading at the top of the page.'],
      ['No other page links to it', 'Google finds pages by following links; a page nothing links to is hard to find.'],
      ['Google search', 'from Search Console, the last 28 days ending 3 days ago (Google runs behind): how often pages were shown in results, how often clicked, and the average position (1 = top).'],
      'These are suggestions, not errors: ask Kryten to change a title or description.',
      ['Inbound links', 'websites we would like to link to us (Link partners in the Sheet). Each Monday the check reads every partner’s website (home page and its links, community or what’s-on pages) for a link to this site; Check now runs it straight away. The same check fills in a missing email for a partner still to ask from its own website (its notes then say so: check it before asking; clear it and it isn’t looked up again). Partners are grouped, those needing you first (ready to ask, chaser due, a draft waiting in Replies, link gone, or an address missing), then asked, linking, not asked yet, and declined or not now.'],
      ['Status', 'To ask (not asked yet), Asked (you asked; the day is noted), Linking (a link was found), Link gone (a link we had is no longer there), Declined, Not now. The check only ever sets Linking or Link gone; Declined and Not now stay as you set them.'],
      ['Notes and email', 'your own notes and the address to ask, kept in the Sheet only (never on the site).'],
      ['Draft request', 'shown once a partner has an email address: Holly drafts the fixed link request (asking for a link with the words \u201cThe Lenches Website\u201d) into Replies, where it waits for your Approve. Once it has gone, the next check marks them Asked.'],
      ['Rankings', 'from Ahrefs Rank Tracker (your company account): where this site comes in Google’s results for each search phrase, checked on a phone and on a computer from the place each phrase is tracked from (e.g. Evesham). 1 = top of the page; 11 = top of page 2. Unlike Search Console’s average, this is the actual place in the results.'],
      ['Change', 'against a week ago: ▲ moved up, ▼ moved down, New = not in the top 100 a week ago.'],
      ['Not in top 100', 'Google doesn’t show this site in its first 100 results for that phrase.'],
      ['Top 10', 'opens Google’s first ten results for that phrase as Rank Tracker last saw them, with ours highlighted, so you can see who is above us.'],
      ['Phrases', 'are added or removed in Ahrefs (Rank Tracker → Add keywords), not here. Figures are kept for 12 hours, so a change in Ahrefs shows here by the next day.'],
      ['Draft chaser', 'shown 21 days after the request went if no link has been found: one short follow-up on the same email thread. Only one chaser is sent. Never once emails have gone back and forth with them since the request (any mail from or to their address, or anyone at their own domain, in Gmail or Replies): then carry on in that thread, or mark them Declined or Not now.']],
    summary: [
      'Each box is one screen in short. Tap its heading to open that screen.',
      ['Sign-ups that didn\'t go through', 'someone typed an address in the newsletter sign-up form but it was refused or failed in their browser (why and which browser are shown). You get an email straight away too. Check the address, then add them to Subscribers by hand, reply to them, or ask Kryten to send them a confirmation link; tap Reviewed when done. One that later went through by itself drops off the list.'],
      ['Running now (top bar)', 'the website\'s automatic jobs on GitHub (checking email, publishing, building, sending) that are running or waiting this minute, else the last one to finish. A job whose latest run in the past 6 hours failed shows in red. It checks every 15 seconds while something runs, otherwise every minute; tap it to open Activity.'],
      ['Menu', 'Stats, Inbox and Holly each hold two or more screens as tabs along their top. Inbox (Submissions, Replies, Feedback, Suggestions) opens on the first tab with something waiting; its number is their total. Emails still owed a reply are under Replies.'],
      ['Subscribers (top bar)', 'how many people this website\'s newsletter would go to if it were sent now: active subscribers, each address once, leaving out anyone on Do Not Send. Updates each time the panel loads or you tap Reload.'],
      ['Website buttons (top bar)', 'which website the panel is showing: its name and colour. Everything you see and every tap is for that website alone (its own Sheet, submissions, replies and contacts); Holly lessons are shared. The panel remembers your choice; each browser tab keeps the website it opened with.'],
      ['No action needed on…', 'the screens with nothing waiting for you.'],
      ['Red numbers and badges', 'something needs you, e.g. a failed job or an urgent item.'],
      ['Claude spend', 'for the website shown, with all websites\' total underneath: what the Claude API has cost this month in US dollars (as Anthropic bills), worked out from each job\'s own counts at list prices, so it can differ from the Console by a few cents. Cache = text Claude had read moments before, charged at a fraction of the price.']],
    autonomy: [
      'Each kind of submission or reply counts your decisions on Holly\'s work.',
      ['As written / changed / rejected', 'approved unchanged, approved after your edits, or turned down.'],
      ['Acknowledgement', 'Holly\'s thank-you to a submitter, counted from 15 November in three kinds: fixed wording, with a personal line, and already listed.'],
      ['Veto window', 'for a kind switched on, once its latest 20 decisions were all approved as written, a new emailed write-up publishes itself 4 hours after it arrives (counting 8am to 9pm only) unless you tap Hold, Edit, Reject or Done already under Submissions. It publishes through the same Approve as your tap.'],
      ['Switch on / Switch off', 'per kind. Off means everything of that kind waits for you, as before. A kind also stops by itself after any edit, rejection or Not right, until its latest 20 are clean again.'],
      ['Audit: Fine / Not right', 'for each item that published itself. Fine counts as approved as written; Not right counts as a rejection. Fix or remove the item itself as usual.'],
      ['Qualifies', 'for any further step: 30 decisions, 95% as written over the latest 30 and no rejection in the last 20. Even then nothing more goes automatic until you agree it.'],
      ['If it had been on', 'what would have gone out without you over the last 30 days.'],
      ['Ignore / Count again', 'leave a test or a slip out of the counts and of Holly\'s learning, or put it back.']],
    draft: [
      ['Live draft', 'changes as items are approved; Refresh rebuilds this preview now.'],
      ['Built', 'Thursday\'s issue is made and frozen exactly as it will go out.'],
      ['Rebuild', 're-makes a built issue with anything approved since. It sends nothing.'],
      ['Test send', 'emails the preview of the built issue to you only.'],
      ['Edit text', 'outlines each event, notice, regular activity and submission in the draft in blue: click one to change its wording or links, then Save and publish. It changes the website too (Saving → Building → Live ✓). Titles, dates and official statements stay with Kryten. If the issue is already built it is rebuilt with the change, so Test send again before Send to all.'],
      ['Send to all', 'sends the built issue to every subscriber, once it has had a Test send. It first shows when it was last rebuilt and tested and when Rimmer last checked it, and asks you to confirm. Once it starts, the button goes and a bar shows how many have been sent, until it says Sent ✓. After a Rebuild, Test send again before sending. The preview email\'s Send button still works too.'],
      ['Subject line', 'the email\'s subject as subscribers will see it in their inbox, just above the draft. It names the issue\'s events with the broadest appeal, so it changes when they do; once the issue is built it is the one that will go out.'],
      ['Edit / Other options', 'on the Subject line card: pick another pair of events, or write your own words after the date ("The Lenches Newsletter – 17 Dec: " always stays). It applies to this issue only. A built issue is rebuilt with it (nothing is sent), so Test send again; Back to automatic undoes it.'],
      ['Rimmer', 'his notes on the issue sit above the draft (open How this works on his card).']],
    stats: [
      ['Sent', 'how many addresses the issue went to.'],
      ['Bounces', 'addresses that failed for good in the week after; they are taken off the list.'],
      ['Opens', 'an undercount: many email apps block the tiny image that counts them.'],
      ['Clicks', 'more reliable: each link click is counted once as it passes through.'],
      'Counts are totals only and are kept for about 3 months.'],
    visitors: [
      ['Page views', 'pages opened.'],
      ['Visits', 'one person\'s session, however many pages they look at.'],
      ['Today', 'live; earlier days are saved each night, so the history keeps after Cloudflare drops its detail.'],
      ['Where visitors come from', 'live from Cloudflare for the last 7 or 30 days (pick with the buttons); not saved to the Sheet.'],
      ['Referrers', 'the site a visit started from (Facebook, Google…). Direct means typed in, a bookmark, or a link in an app or email that hides where it came from, which includes most newsletter clicks.'],
      ['Newsletter', 'clicks on newsletter links to this website in the period, counted by our own link counter. Those visits arrive with no referrer, so they are taken out of Direct.'],
      ['Landing pages', 'the page each visit started on: what brings people in.'],
      ['Devices, Browsers, Operating systems and Countries', 'what visitors used and where they were, by visits. Countries are a rough guide: some mobile networks route through other places.'],
      ['Page speed', 'how long pages take to finish loading for real visitors. "Three in four within" is the figure Google looks at: good is 2.5 seconds or less, slow is over 4. Slowest pages lists those with at least 5 loads.']],
    queue: [
      ['Approve', 'puts it on the website and into Thursday\'s newsletter; Edit changes the wording first.'],
      ['Reject', 'turns it down; the reason you type is for you only.'],
      ['Done already', 'you have dealt with it another way: nothing publishes and no note is sent.'],
      ['Trust this source', 'approves this item and marks the sender trusted. For now their items still wait here, marked "trusted source".'],
      ['Publishes itself / Hold', 'the item is in its veto window (see Autonomy): it publishes at the time shown unless you tap Hold, Edit, Reject or Done already. Approve publishes it now. Held items wait for you as usual.'],
      ['Already listed', 'the site has this already; Add details puts any new facts into the existing entry.'],
      ['Replace with the organiser\'s version', 'for an Already listed item sent by the organiser, when the listed entry came from elsewhere (a feed, Facebook, typed in by hand, someone else): this item is published and the listed entry is taken off, keeping its picture if this one has none. Not offered for official entries.'],
      ['Regular activity', 'a class, club or group that meets on a repeating pattern: it belongs on the Regular activities page, not Events. There is no Approve button: ask Kryten to add it; he shows you the full entry for your OK before adding it. Then tap Added to Regular activities (the same as Done already: nothing else is published and no note is sent). "Publish as a one-off event…" asks first.'],
      ['Different sender', 'an Already listed update not from whoever sent the entry in (hand-written entries always show it): check it is genuine before adding details.'],
      ['Possible repeat', 'it may be something already sent in: check before approving.'],
      ['Official, own words', 'from a council or other official body: only typos may be corrected.'],
      ['Urgent', 'needs a decision soon (e.g. happening before the next newsletter).'],
      ['Road', 'a road works or closure item, shown on the Roads page and map.'],
      ['Check email now', 'fetches new mail straight away instead of waiting for the next run.'],
      ['Previous submissions', 'everything already decided, with where and when it appeared.']],
    suggestions: [
      ['Approve', 'adds the entry to Local trades or Where to eat as shown.'],
      ['Edit', 'change any field, then Save and approve.'],
      ['Reject', 'turns it down; the reason is for you only.'],
      ['Already listed?', 'names on the page that look similar: check it isn\'t there already.'],
      ['Never-list', 'a business we must never list again (lib/neverlist.json, e.g. closed): Approve refuses it, so Reject it.'],
      'Nothing is ever sent back to the person who suggested it.'],
    replies: [
      ['Still owed a reply', 'people who got the holding reply over 2 days ago and nothing since. Redraft has Holly write a proper answer for you to check here; or answer in Gmail yourself, then close it.'],
      ['Approve', 'sends Holly\'s draft as it is; Edit lets you change it, then send.'],
      ['Redraft', 'Holly writes it again; What to say tells her the gist ("Write the reply afresh, saying: …").'],
      ['Reject', 'drops the draft; Replied in Gmail closes it when you answered yourself (not counted or learned from).'],
      ['Change request', 'they asked us to change something on the website. The card shows Holly\'s change (old → new) above a reply saying it\'s done. Approve makes the change, rebuilds the site and then sends the reply; Edit does the same with your wording; Reject changes nothing and sends nothing. "Make it by hand": Holly couldn\'t draft a safe change, so make it (or ask Kryten) before you Approve.'],
      ['They replied', 'the sender has written again since.'],
      ['Own thread', 'you wrote by hand earlier in this conversation, so Holly drafts nothing: Reply in Gmail, then Done.'],
      ['Rimmer: …', 'in a draft\'s notes: Rimmer read Holly\'s draft against the email, the thread and the entry before you saw it, and found a problem (a detail already given, the wrong name, "on its way" when it\'s already listed, something already done, a fact that differs, the question not answered). "Holly redrafted" means what you see is her second go; "left for you to check" means it is unchanged. No note: he found nothing.'],
      'Your edits and reasons teach Holly (see Holly lessons).'],
    feedback: [
      ['Suggested update / Correction / Other feedback', 'what the reader sent through the website\'s form.'],
      ['Rating', 'Holly\'s score of how useful it is, 1 to 5.'],
      ['Approve', 'you agree; make the change, add a note saying what you did, then Mark implemented.'],
      ['Mark implemented', 'if they gave an email, Holly drafts a thank-you saying what changed, from your notes, for you to Send, Edit or Skip.'],
      ['Postpone', 'hides it until a date you choose.'],
      ['Reject', 'turns it down.']],
    lessons: [
      'Holly reads the approved lessons before every draft (the newest 20).',
      'The number beside Holly lessons in the menu counts the suggestions waiting and the lessons with a Check note; lessons with a Check note are shown first under In use.',
      ['Proposed', 'Monday\'s suggestions from the week\'s corrections: Approve or Reject.'],
      ['Check: …', 'this lesson may clash with her fixed rules, her voice guide or another lesson. Under it, where the check found one, is a suggested rewording that keeps the lesson\'s aim.'],
      ['Accept', 'replaces the lesson with the suggested wording and clears the Check note (the next Monday check looks at it again).'],
      ['Add', 'your own lesson, approved straight away; Edit and Delete work on any lesson.'],
      ['Retire', 'Holly stops using a lesson in use but it stays listed under Not in use, so you can bring it back.'],
      ['Use again', 'puts a retired or rejected lesson back in use.'],
      'Lessons never name anyone, and her fixed rules always win.'],
    contacts: [
      ['Contacts', 'one row per person or group who sends in, or could send in, news; tap a name for their page, messages and Draft email.'],
      ['Status', 'how they relate to the site (contributor, lead, official, organiser…). Ignore blocks them for good.'],
      ['Quiet a year', 'Holly sends them nothing for 365 days.'],
      ['Other addresses', 'one person\'s extra email addresses, so they count as one contact.'],
      ['Outreach', 'who is due a friendly nudge; Draft nudge has Holly write one.'],
      ['Organisations', 'the yearly check of each organisation\'s entry on the site; Draft check / Draft chaser. Its Commercial Listings button shows the same check for every Local trades and Where to eat entry, with Add an email for those without an address. Mail from anyone at an organisation\'s own domain (e.g. head@ when the check went to office@) counts as their reply; never gmail.com and the like, or a domain two listed organisations share.'],
      'Every draft waits in Replies for your Approve; nothing is sent by itself.',
      ['Delete', 'removes the row; only new mail from them can bring them back.']],
    photos: [
      ['Approve', 'publishes the photo; its folder sets its village and subject on the site.'],
      ['May show people', 'check consent before approving.'],
      ['Possible duplicate', 'looks like a photo already there.'],
      ['Rename', 'always safe. Move changes where the photo shows on the site.'],
      ['Reject / In To delete', 'the photo goes to the To delete folder, which you empty yourself in Drive.']],
    health: [
      ['Diagnostic', 'the daily end-to-end check of email, the Sheet, Claude and the site.'],
      ['Watchdog', 'warns when a scheduled job hasn\'t run when it should.'],
      ['Google account', 'the service account the panel and jobs use for the Sheet and Drive.'],
      'Rimmer\'s card has its own How this works.'],
    activity: [
      'The latest 20 automatic jobs on GitHub, refreshed every 15 seconds while open.',
      ['Green tick / red cross / spinner', 'finished fine / failed / still running.'],
      'A failed run usually also emails you; tap its name to see why on GitHub.']
  };
  function helpBox(items) {
    return h('details', { class: 'help' }, h('summary', null, 'How this works'),
      h('ul', null, items.map(function (it) {
        return Array.isArray(it) ? h('li', null, h('b', null, it[0]), ' ' + it[1]) : h('li', { class: 'plain' }, it);
      })));
  }
  function intro(view) {
    var p = h('p', { class: 'meta intro' }, INTROS[view]);
    var el = HELP[view] ? h('div', { class: 'intro-wrap' }, p, helpBox(HELP[view])) : p;
    var g = groupOf(view);
    return g ? h('div', { class: 'group-top' }, groupTabs(g, view), el) : el;
  }
  // The tabs of a grouped screen (Stats, Inbox, Holly), each with its own count where it has one.
  function groupTabs(g, view) {
    var c = S.data ? counts(S.data) : {};
    return h('div', { class: 'actions seo-tabs group-tabs', role: 'tablist' }, g[2].filter(shownHere).map(function (v) {
      var on = v === view;
      var n = c[v];
      return h('button', { class: 'btn' + (on ? '' : ' link'), role: 'tab', 'aria-selected': on ? 'true' : 'false',
        onclick: on ? null : function () { S.view = v; closeOverlay(); render(); window.scrollTo(0, 0); } },
        viewLabel(v), n === null || n === undefined || n === 0 ? null : h('span', { class: 'n' }, String(n)));
    }));
  }
  var FLAG_LABELS = {
    own_wording: 'Asked for own wording', too_early: 'Too early', after_deadline: 'After deadline',
    flyer_limit: 'Flyer limit', newsletter_limit: 'Newsletter limit', people_in_image: 'Children in photo',
    classified: 'Classified ad', political_commercial: 'Political or commercial', anonymous: 'Anonymous'
  };
  var PHOTO_CONSENT = ['identifiable', 'children', 'unknown'];

  /* ------------------------------------------------------------ helpers -- */

  function h(tag, attrs) {
    var el = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === null || v === undefined || v === false) return;
      if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = Boolean(v);
      else el.setAttribute(k, v === true ? '' : String(v));
    });
    for (var i = 2; i < arguments.length; i += 1) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
  }
  var str = function (v) { return String(v === undefined || v === null ? '' : v).trim(); };
  var truthy = function (v) { return /^(true|yes|y|1)$/i.test(str(v)); };
  var lower = function (v) { return str(v).toLowerCase(); };

  var toastTimer = null;
  function toast(msg, bad) {
    var old = document.querySelector('.toast');
    if (old) old.remove();
    var t = h('div', { class: bad ? 'toast bad' : 'toast', role: 'status' }, msg);
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, bad ? 9000 : 5000);
  }

  async function api(path, body) {
    var init = { credentials: 'same-origin', headers: { 'x-site': SITE } };
    if (body) {
      init.method = 'POST';
      init.headers = { 'content-type': 'application/json', 'x-csrf-token': S.csrf, 'x-site': SITE };
      init.body = JSON.stringify(body);
    }
    var r;
    try {
      r = await fetch(path, init);
    } catch (e) {
      // Cloudflare Access sign-in expired: the request is sent to its login page, which fails here.
      return { status: 0, ok: false, json: { error: 'Signed out: reload the page' } };
    }
    var j = {};
    try { j = await r.json(); } catch (e) { j = { error: 'HTTP ' + r.status }; }
    if (r.status === 403 && body) j.error = j.error || 'Signed out: reload the page';
    return { status: r.status, ok: r.ok, json: j };
  }

  function sheetLink(tab, row) {
    var d = S.data;
    if (!d || !d.sheetId || !row) return null;
    var gid = d.gids && d.gids[tab];
    var url = 'https://docs.google.com/spreadsheets/d/' + d.sheetId + '/edit' +
      (gid !== undefined ? '#gid=' + gid + '&range=A' + row : '');
    return h('a', { class: 'btn link', href: url, target: '_blank', rel: 'noopener' }, 'Sheet row');
  }

  function when(s) {
    var v = str(s);
    if (!v) return '';
    var d = new Date(/^\d{4}-\d{2}-\d{2}T/.test(v) ? v : v.replace(' ', 'T'));
    if (isNaN(d)) return v;
    return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function day(s) {
    var v = str(s);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    return new Date(v + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  // Same rule as the server (sheet.js isTypoFix): official text takes typo fixes only.
  function words(s) { return String(s || '').split(/\s+/).filter(Boolean); }
  function wordsChanged(a, b) {
    var x = words(a); var y = words(b);
    if (x.length * y.length > 400000) return Math.max(x.length, y.length);
    var prev = new Array(y.length + 1).fill(0);
    for (var i = 1; i <= x.length; i += 1) {
      var cur = new Array(y.length + 1).fill(0);
      for (var j = 1; j <= y.length; j += 1) {
        cur[j] = x[i - 1] === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      }
      prev = cur;
    }
    var common = prev[y.length];
    return (x.length - common) + (y.length - common);
  }
  function isTypoFix(a, b) { return wordsChanged(a, b) <= 2 * Math.max(3, Math.ceil(words(a).length * 0.05)); }

  /* --------------------------------------------------------------- load -- */

  async function load(quiet) {
    try {
      if (!S.csrf) {
        var s = await api('/admin/api/session');
        // A remembered site this panel no longer has: back to the Lenches.
        if (s.status === 400 && !mainSite()) {
          try { localStorage.removeItem('panelSite'); } catch (e) { /* fine */ }
          location.replace(location.pathname + '?site=' + MAIN_SITE);
          return;
        }
        if (!s.ok) throw new Error(s.json.error || 'Not signed in');
        S.csrf = s.json.csrf;
        S.sites = Array.isArray(s.json.sites) ? s.json.sites : [];
        S.siteName = str(s.json.siteName) || SITE;
        document.title = S.siteName + ' admin';
      }
      var r = await api('/admin/api/state');
      if (!r.ok) throw new Error(r.json.error || 'Could not load');
      // Never show one site's items under the other's name.
      if (r.json.site && r.json.site !== SITE) throw new Error('the answer was for another website: reload the page');
      S.data = r.json;
      S.done = {};
      S.files = {};
      S.contacts = null;
      S.outreach = null;
      S.orgs = null;
      S.summary = null;
      S.lessons = null; // the menu's Holly lessons count reads this copy (1 Dec)
      S.rimmer = null;
      render();
      if (!quiet) toast('Up to date');
    } catch (e) {
      if (!S.data) document.getElementById('app').replaceChildren(h('p', { class: 'loading' }, 'Could not load: ' + e.message));
      else toast('Could not reload: ' + e.message, true);
    }
  }

  async function edit(tab, key, field, expected, value) {
    var r = await api('/admin/api/edit', { tab: tab, key: key, field: field, expected: expected, value: value });
    if (r.ok) return { ok: true, value: r.json.value };
    return { ok: false, status: r.status, error: r.json.error || ('HTTP ' + r.status), current: r.json.current };
  }

  async function act(kind, id, action, extra, doneText) {
    var body = Object.assign({ kind: kind, id: id, action: action }, extra || {});
    var r = await api('/admin/api/action', body);
    if (!r.ok) {
      toast(r.json.error || ('HTTP ' + r.status), true);
      if (r.status === 409) load(true);
      return false;
    }
    S.done[kind + ':' + id] = doneText || 'Done';
    toast(r.json.message || 'Done');
    if (kind === 'reply' && action === 'redraft') {
      var was = ((S.data && S.data.replies && S.data.replies.rows) || []).find(function (x) { return x.reply_id === id; });
      watchDraft(was ? (str(was.subject) || 'the reply') : 'the reply', was ? str(was.to) : '');
    }
    closeOverlay();
    render();
    return true;
  }

  /* ------------------------------------------------------------- layout -- */

  // Redraw after any change. The middle list keeps its place: unchanged cards are the very
  // same elements (same row, same content), only changed ones are rebuilt, and the scroll
  // position (pinned to the first card in view), the detail's and the menu's scroll come
  // back as they were. A different view or folder starts at the top.
  // Drafting progress (1 Nov): after a tap that makes Holly draft (Redraft, What to say, Draft
  // email, Draft nudge, Draft check) a bar shows "Holly is drafting…" with a timer, and the
  // panel checks every 8 seconds for the new awaiting draft (a Replies row to the same
  // address that wasn't there before; any new one when the address isn't known). When it
  // lands: "Draft ready" and a button to Replies. Gives up after 4 minutes (see Activity).
  var WAIT_POLL_MS = 8000;
  var WAIT_MAX_MS = 240000;
  function awaitingIds() {
    return ((S.data && S.data.replies && S.data.replies.rows) || [])
      .filter(function (x) { return lower(x.status) === 'awaiting'; }).map(function (x) { return x.reply_id; });
  }
  function watchDraft(label, to) {
    S.wait = S.wait || [];
    S.wait.push({ label: label, to: lower(to), since: Date.now(), before: awaitingIds() });
    waitBar();
    if (!S.waitTimer) S.waitTimer = setInterval(waitTick, 1000);
  }
  function waitBar() {
    var bar = document.querySelector('.waitbar');
    if (!S.wait || !S.wait.length) { if (bar) bar.remove(); return; }
    if (!bar) { bar = h('div', { class: 'waitbar', role: 'status' }); document.body.appendChild(bar); }
    var w = S.wait[0];
    var secs = Math.round((Date.now() - w.since) / 1000);
    bar.textContent = 'Holly is drafting: ' + w.label + ' (' + Math.floor(secs / 60) + ':' + ('0' + (secs % 60)).slice(-2) + ')'
      + (S.wait.length > 1 ? ' and ' + (S.wait.length - 1) + ' more' : '');
  }
  async function waitTick() {
    waitBar();
    if (!S.wait || !S.wait.length) { clearInterval(S.waitTimer); S.waitTimer = null; return; }
    var now = Date.now();
    if (S.waitBusy || now - (S.waitLast || 0) < WAIT_POLL_MS) return;
    S.waitBusy = true;
    S.waitLast = now;
    try {
      var r = await api('/admin/api/state');
      if (!r.ok) return;
      var rows = (r.json.replies && r.json.replies.rows) || [];
      var ready = [];
      S.wait = S.wait.filter(function (w) {
        var fresh = rows.find(function (x) {
          return lower(x.status) === 'awaiting' && w.before.indexOf(x.reply_id) < 0 && (!w.to || lower(x.to) === w.to);
        });
        if (fresh) { ready.push(w); return false; }
        if (now - w.since > WAIT_MAX_MS) { toast('Still drafting ' + w.label + ' after 4 minutes: check Activity for a failed run.', true); return false; }
        return true;
      });
      if (ready.length) {
        S.data = r.json;
        S.done = {};
        render();
        var t = h('div', { class: 'toast', role: 'status' }, 'Draft ready: ' + ready.map(function (w) { return w.label; }).join(', ') + ' ',
          S.view === 'replies' ? null : h('button', { class: 'btn link', onclick: function () { t.remove(); S.view = 'replies'; render(); } }, 'Open Replies'));
        var old = document.querySelector('.toast');
        if (old) old.remove();
        document.body.appendChild(t);
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.remove(); }, 12000);
      }
    } finally {
      S.waitBusy = false;
      waitBar();
    }
  }

  function render() {
    var d = S.data;
    if (S.view === 'owed') S.view = 'replies';
    if (!shownHere(S.view)) S.view = 'summary';
    var grp = groupOf(S.view);
    if (grp) S.lastTab[grp[0]] = S.view;
    var view = S.view + '|' + S.pf + '|' + (wide() ? 'w' : 'n');
    var same = S.shown === view;
    var keep = same ? saveScroll() : null;
    var app = h('div', { class: 'app' }, top(d), nav(d), h('div', { class: 'main' }, body(d)));
    if (!S.runs && !S.rLoading) loadRuns();
    var oldList = document.querySelector('.main > .list');
    var newList = app.querySelector('.main > .list');
    if (same && oldList && newList) reuseCards(oldList, newList);
    document.getElementById('app').replaceChildren(app);
    S.shown = view;
    if (keep) restoreScroll(keep);
  }

  function cardsIn(list) { return Array.prototype.filter.call(list.children, function (x) { return x.getAttribute('data-key'); }); }

  function reuseCards(oldList, newList) {
    var old = Object.create(null);
    cardsIn(oldList).forEach(function (x) { old[x.getAttribute('data-key')] = x; });
    cardsIn(newList).forEach(function (x) {
      var o = old[x.getAttribute('data-key')];
      if (o && o._row && o._row === x._row && o._sig === x._sig) newList.replaceChild(o, x);
    });
  }

  function saveScroll() {
    var list = document.querySelector('.main > .list');
    var detail = document.querySelector('.main > .detail');
    var side = document.querySelector('nav.side');
    var k = { list: list ? list.scrollTop : 0, detail: detail ? detail.scrollTop : 0, side: side ? side.scrollTop : 0, win: window.scrollY, anchor: '', off: 0 };
    if (!list) return k;
    // Pinned to the first card in view, so a card added or gone above doesn't shift it.
    var top = wide() ? list.getBoundingClientRect().top : 0;
    var first = cardsIn(list).find(function (x) { return x.getBoundingClientRect().bottom > top + 1; });
    if (first) { k.anchor = first.getAttribute('data-key'); k.off = first.getBoundingClientRect().top - top; }
    return k;
  }

  function restoreScroll(k) {
    var list = document.querySelector('.main > .list');
    var detail = document.querySelector('.main > .detail');
    var side = document.querySelector('nav.side');
    if (side) side.scrollTop = k.side;
    if (detail) detail.scrollTop = k.detail;
    if (list) list.scrollTop = k.list;
    window.scrollTo(0, k.win);
    if (!list || !k.anchor) return;
    var a = cardsIn(list).find(function (x) { return x.getAttribute('data-key') === k.anchor; });
    if (!a) return;
    var top = wide() ? list.getBoundingClientRect().top : 0;
    var delta = a.getBoundingClientRect().top - top - k.off;
    if (!delta) return;
    if (wide()) list.scrollTop += delta; else window.scrollBy(0, delta);
  }

  function errorNote(t, what) {
    return t && t.error ? h('div', { class: 'note bad' }, what + ' could not be read: ' + t.error) : null;
  }

  function top(d) {
    var hol = d.holiday || {};
    var holSwitch = h('button', {
      class: 'switch', role: 'switch', 'aria-checked': hol.on ? 'true' : 'false',
      'aria-label': 'Holiday mode', disabled: hol.error ? true : null, onclick: toggleHoliday
    });
    var nl = d.newsletter;
    var dm = draftMetaOf(d);
    var nlChip = h('div', { class: 'chip' }, h('b', null, 'Newsletter'),
      nl && !nl.error ? [str(nl.issue_date || nl.issue_id), ' · ', str(nl.status) || 'no state',
        nl.sent_at ? ' · sent ' + when(nl.sent_at) : '', sheetLink('Issues', nl._row)]
        : (nl && nl.error ? 'not readable' : 'none yet'),
      !notYet('draft') ? h('button', { class: 'btn link', title: 'The next newsletter as it would be built now', onclick: go('draft') },
        dm ? 'Draft ' + day(dm.issue_date) + ' · ' + hhmm(dm.as_of) : 'Draft') : null);
    var hl = Array.isArray(d.health) ? d.health[0] : null;
    var hs = hl ? str(hl.status).toUpperCase() : '';
    var dog = d.watchdog || {};
    var here = siteOf(SITE);
    return h('header', { class: 'top', style: 'border-top:4px solid ' + here.colour },
      h('div', { class: 'site-row' }, h('h1', { style: 'color:' + here.colour }, here.name + ' admin'), siteSwitcher()),
      h('div', { class: 'strip' },
        h('div', { class: 'chip' }, h('b', null, 'Holiday mode'), holSwitch, hol.error ? 'not readable' : (hol.on ? 'ON' : 'off')),
        nlChip,
        h('div', { class: 'chip', title: 'Active subscribers not on Do Not Send: who a newsletter sent now would reach' }, h('b', null, 'Subscribers'),
          d.subscribers && !d.subscribers.error ? Number(d.subscribers.count).toLocaleString('en-GB') : 'not readable'),
        h('div', { class: 'chip' }, h('span', { class: 'dot ' + (hs === 'OK' || hs === 'CLEARED' ? 'ok' : hs === 'FIXED' ? 'warn' : 'bad') }),
          h('button', { class: 'btn link chip-link', title: 'Open the Health page', onclick: go('health') }, h('b', null, 'Diagnostic')), hl ? hs + ' · ' + when(hl.date) : 'no runs',
          hl && hs !== 'OK' && hs !== 'CLEARED' ? h('button', { class: 'btn link', title: 'Mark this run\'s problems as dealt with', onclick: clearDiagnostic }, 'Clear') : null),
        h('div', { class: 'chip' }, h('span', { class: 'dot ' + (dog.error ? 'warn' : dog.open ? 'bad' : 'ok') }),
          h('button', { class: 'btn link chip-link', title: 'Open the Health page', onclick: go('health') }, h('b', null, 'Watchdog')), dog.error ? 'not readable' : dog.open ? 'alert since ' + when(dog.since) : 'clear'),
        h('button', { class: 'btn', onclick: function () { load(); } }, 'Reload')),
      runBar());
  }

  // The site switcher (4c-1): each site's name with its colour; choosing one reopens the panel
  // for that site (and remembers it). Only shown when there is more than one site.
  function siteOf(id) {
    var list = S.sites || [];
    for (var i = 0; i < list.length; i += 1) if (list[i].id === id) return list[i];
    return { id: id, name: S.siteName || id, colour: '#3F5233' };
  }
  function siteSwitcher() {
    var list = S.sites || [];
    if (list.length < 2) return null;
    return h('div', { class: 'site-switch', role: 'group', 'aria-label': 'Website' }, list.map(function (x) {
      var on = x.id === SITE;
      return h('button', {
        class: on ? 'site-btn on' : 'site-btn', 'aria-pressed': on ? 'true' : 'false',
        title: on ? 'Showing ' + x.name : 'Switch to ' + x.name,
        style: on ? 'background:' + x.colour + ';border-color:' + x.colour : 'border-color:' + x.colour,
        onclick: on ? null : function () {
          try { localStorage.setItem('panelSite', x.id); } catch (e) { /* fine */ }
          location.href = location.pathname + '?site=' + encodeURIComponent(x.id);
        }
      }, h('span', { class: 'site-dot', style: 'background:' + x.colour }), x.name);
    }));
  }

  // Marks the latest diagnostic run's problems as dealt with (Health status CLEARED).
  async function clearDiagnostic() {
    var hl = S.data.health[0];
    var list = str(hl.problems) ? '\n\n' + str(hl.problems).split(' | ').join('\n') : '';
    if (!window.confirm('Clear the diagnostic flag?' + list + '\n\nThis marks these problems as dealt with. The next daily check runs as usual and flags anything still wrong.')) return;
    var r = await edit('Health', hl.date, 'status', hl.status, 'CLEARED');
    if (r.ok) toast('Diagnostic flag cleared');
    else toast(r.status === 409 ? 'The Health row changed in the Sheet. Nothing changed; reloaded.' : r.error, true);
    load(true);
  }

  async function toggleHoliday() {
    var hol = S.data.holiday;
    var turnOn = !hol.on;
    var msg = turnOn
      ? 'Turn holiday mode ON?\n\nWhile it is on, nobody is choosing: the newsletter can send itself on Thursday and replies that normally wait for you can go out automatically.'
      : 'Turn holiday mode OFF?\n\nSends and replies wait for your approval again.';
    if (!window.confirm(msg)) return;
    var r = await edit('Settings', '', 'holiday_mode', hol.value, turnOn ? 'TRUE' : 'FALSE');
    if (r.ok) toast('Holiday mode is now ' + (turnOn ? 'ON' : 'off'));
    else toast(r.status === 409 ? 'Holiday mode was changed in the Sheet (now "' + r.current + '"). Nothing changed; reloaded.' : r.error, true);
    load(true);
  }

  // Holly lessons needing you (24 Nov, Jon): suggestions waiting plus lessons with a "Check:" note;
  // from the lessons screen once loaded, else the Summary's figure (lessons.js lessonNeedsYou).
  function lessonsCount() {
    var t = S.lessons;
    if (t && !t.error) {
      return t.rows.filter(function (r) {
        var st = lower(r.status);
        return st === 'proposed' || (st === 'approved' && /(^|\s)Check:/.test(str(r.notes)));
      }).length;
    }
    var s = S.summary;
    return s && !s.error && typeof s.lessonsNeedYou === 'number' ? s.lessonsNeedYou : null;
  }

  function counts(d) {
    var n = function (t, kind, key) {
      if (!t || t.error) return '!';
      return t.rows.filter(function (r) { return !S.done[kind + ':' + r[key]]; }).length;
    };
    return {
      queue: n(d.pending, 'pending', 'id'), replies: n(d.replies, 'reply', 'reply_id'),
      owed: Array.isArray(d.owed) ? d.owed.filter(function (o) { return !S.done['reply:' + o.holding.reply_id]; }).length : '!',
      photos: d.photos && !d.photos.error ? d.photos.rows.filter(function (r) { return r._waiting && !S.done['photo:' + r.drive_id]; }).length : '!',
      feedback: d.feedback && !d.feedback.error ? fbRows(d, 'waiting').length + fbRows(d, 'reply').length : '!',
      suggestions: d.listingSuggestions && !d.listingSuggestions.error ? sgRows(d).length : '!',
      lessons: lessonsCount(),
      summary: null, autonomy: null, draft: null, stats: null, visitors: null, seo: null, contacts: null, health: null, activity: null
    };
  }

  function nav(d) {
    var c = counts(d);
    // A group's count: the sum of its tabs' counts that could be read ('!' only if none could;
    // none if its tabs have no counts). A tab that could not be read shows its own '!'.
    var groupCount = function (g) {
      var vals = g[2].filter(shownHere).map(function (v) { return c[v]; }).filter(function (n) { return n !== null && n !== undefined; });
      if (!vals.length) return null;
      var nums = vals.filter(function (n) { return typeof n === 'number'; });
      return nums.length ? nums.reduce(function (a, b) { return a + b; }, 0) : '!';
    };
    // Inbox opens on its first tab with something waiting, else the last one used (else the first).
    var openGroup = function (g) {
      if (g[0] === 'inbox') {
        var busy = g[2].filter(function (v) { return shownHere(v) && typeof c[v] === 'number' && c[v] > 0; })[0];
        if (busy) return busy;
      }
      return S.lastTab[g[0]] || g[2][0];
    };
    return h('nav', { class: 'side', 'aria-label': 'Sections' }, MENU.filter(function (v) { return shownHere(v[0]); }).map(function (v) {
      var here = v[2] ? v[2].indexOf(S.view) >= 0 : S.view === v[0];
      var n = v[2] ? groupCount(v) : c[v[0]];
      var attn = v[0] === 'inbox' ? c.feedback > 0 : v[0] === 'feedback' && c.feedback > 0;
      var b = h('button', {
        'aria-current': here ? 'page' : null,
        onclick: function () { S.view = v[2] ? openGroup(v) : v[0]; closeOverlay(); render(); window.scrollTo(0, 0); }
      }, v[1], n === null || n === undefined ? null : h('span', { class: attn ? 'n attn' : 'n',
        title: attn ? 'Needs your attention' : null }, String(n)));
      // Photos: its Drive folders listed below it on desktop (a dropdown on phones).
      return v[0] === 'photos' && S.view === 'photos' && wide() ? [b, folderTree(d, {})] : b;
    }));
  }

  function body(d) {
    var top = intro(S.view);
    var withIntro = function (list) { list.els = [top].concat(list.els); return list; };
    if (S.view === 'replies') return split(withIntro(repliesList(d)), 'reply');
    if (S.view === 'photos') return split(withIntro(photosList(d)), 'photo');
    if (S.view === 'health') return [h('div', { class: 'list wide' }, top, healthView(d))];
    if (S.view === 'feedback') return [h('div', { class: 'list wide' }, top, feedbackView(d))];
    if (S.view === 'suggestions') return [h('div', { class: 'list wide' }, top, suggestionsView(d))];
    if (S.view === 'contacts') return [h('div', { class: 'list wide' }, top, contactsView())];
    if (S.view === 'lessons') return [h('div', { class: 'list wide' }, top, lessonsView())];
    if (S.view === 'autonomy') return [h('div', { class: 'list wide' }, top, autonomyView())];
    if (S.view === 'activity') return [h('div', { class: 'list wide' }, top, activityView())];
    if (notYet(S.view)) return [h('div', { class: 'list wide' }, top, h('div', { class: 'note' }, notYet(S.view)))];
    if (S.view === 'stats') return [h('div', { class: 'list wide' }, top, statsView())];
    if (S.view === 'seo') return [h('div', { class: 'list wide' }, top, seoView())];
    // Site visitors: Refresh at the top right, beside the intro (Jon, 3 Nov).
    if (S.view === 'visitors') return [h('div', { class: 'list wide' }, h('div', { class: 'intro-row' }, top,
      h('button', { class: 'btn', disabled: S.svLoading ? true : null, onclick: function () { S.sv = null; S.src = null; render(); } }, 'Refresh')), visitorsView())];
    // Each time the draft screen opens, check the Cloudflare sign-in is still valid (draftView).
    if (S.view === 'draft' && S.shown.split('|')[0] !== 'draft') S.draftAuth = null;
    if (S.view === 'draft') return [h('div', { class: 'list wide' }, top, draftView(d))];
    if (S.view === 'summary') return [h('div', { class: 'list wide' }, top, summaryView(d))];
    if (S.filter === 'previous') return [h('div', { class: 'list wide' }, top, queueBar(), historyView())];
    return split(withIntro(queueList(d)), 'pending');
  }

  // Desktop: list and detail side by side. Phone: the list's cards are complete on their own.
  function split(list, kind) {
    var detail = h('div', { class: 'detail' });
    if (wide() && list.selected) detail.appendChild(list.selected());
    else if (wide()) detail.appendChild(h('p', { class: 'empty' }, 'Nothing selected.'));
    return [h('div', { class: 'list' }, list.els), detail];
  }

  // A list entry: on desktop a compact, clickable summary; on phone the full card.
  // row: the row object it shows; with sig (its content) it lets render() keep an
  // unchanged card as it is.
  function entry(kind, id, compact, full, row) {
    var selected = S.sel[kind] === id;
    var el = wide() ? card() : full();
    el.setAttribute('data-key', kind + ':' + id);
    el._row = row || null;
    el._sig = sigOf(kind, id, row);
    return el;
    function card() { return h('div', {
      class: 'card' + (selected ? ' sel' : ''), tabindex: '0', role: 'button', 'aria-pressed': selected ? 'true' : 'false',
      onclick: function () { S.sel[kind] = id; render(); },
      onkeydown: function (e) {
        if (e.target !== e.currentTarget) return; // a tick box inside the card handles its own keys
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); S.sel[kind] = id; render(); }
      }
    }, compact()); }
  }

  function sigOf(kind, id, row) {
    var x = row ? Object.assign({}, row) : {};
    delete x._row;
    return JSON.stringify([x, S.sel[kind] === id, Boolean(S.picked[id]), S.done[kind + ':' + id] || '', Boolean(S.open[id]),
      Boolean(S.files[id]), binOf(id) ? 1 : 0]);
  }

  // The selected item, or (if it has gone from the list) the next one down, else the one
  // above, else the first.
  function pickSelected(kind, rows, key) {
    var ids = rows.map(function (r) { return r[key]; });
    var before = S.order[kind] || [];
    S.order[kind] = ids;
    if (!rows.length) return null;
    var i = ids.indexOf(S.sel[kind]);
    if (i < 0) {
      var j = before.indexOf(S.sel[kind]);
      var pick = '';
      if (j >= 0) {
        for (var a = j + 1; a < before.length && !pick; a += 1) if (ids.indexOf(before[a]) >= 0) pick = before[a];
        for (var b = j - 1; b >= 0 && !pick; b -= 1) if (ids.indexOf(before[b]) >= 0) pick = before[b];
      }
      i = pick ? ids.indexOf(pick) : 0;
      S.sel[kind] = ids[i];
    }
    return rows[i];
  }

  /* -------------------------------------------------------------- overlay -- */

  function overlay(title, content) {
    closeOverlay();
    var o = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'bar' }, h('h2', null, title), h('button', { class: 'btn', onclick: closeOverlay }, 'Close')),
      content);
    document.body.appendChild(o);
    document.body.style.overflow = 'hidden';
    var first = o.querySelector('input:not([data-nofocus]),textarea,select');
    if (first) first.focus();
  }
  function closeOverlay() {
    var o = document.querySelector('.overlay');
    if (o) o.remove();
    document.body.style.overflow = '';
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeOverlay(); });

  /* ---------------------------------------------------------------- queue -- */

  function isFlagged(r) { return Boolean(str(r.policy_flags)) || truthy(r.people_in_image) || truthy(r.political_commercial); }

  // Check email now (3 Nov): runs the usual ingest (POST /admin/api/ingest-now), then watches
  // Activity's runs every 15 seconds for that Ingest run; when it finishes the list reloads and
  // says how many new items arrived. Gives up watching after 10 minutes (see Activity).
  var INGEST_POLL_MS = 15000;
  async function checkEmail() {
    if (S.ingestBusy) return;
    var r = await api('/admin/api/ingest-now', {});
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); return; }
    toast(r.json.message || 'Checking email');
    var started = Date.now();
    var before = {};
    ((S.data && S.data.pending && S.data.pending.rows) || []).forEach(function (x) { before[x.id] = true; });
    S.ingestBusy = { at: started };
    render();
    var tries = 0;
    var finish = async function (text, bad) {
      S.ingestBusy = false;
      await load(true);
      var fresh = ((S.data && S.data.pending && S.data.pending.rows) || []).filter(function (x) { return !before[x.id]; }).length;
      toast(text || (fresh ? 'Email checked: ' + fresh + ' new item' + (fresh === 1 ? '' : 's') : 'Email checked: nothing new'), bad);
      render();
    };
    var tick = async function () {
      tries += 1;
      var res = await api('/admin/api/runs');
      var runs = (res.ok && res.json.runs) || [];
      var mine = runs.filter(function (x) { return x.name === 'Ingest' && Date.parse(x.started) >= started - 60000; })[0];
      if (mine && mine.status === 'completed') {
        return finish(mine.conclusion === 'success' ? '' : 'The email check ended "' + str(mine.conclusion) + '": see Activity', mine.conclusion !== 'success');
      }
      if (tries * INGEST_POLL_MS >= 600000) return finish('Still checking email: see Activity for the Ingest run', true);
      setTimeout(tick, INGEST_POLL_MS);
    };
    setTimeout(tick, INGEST_POLL_MS);
  }

  // All / Urgent / Flagged filter the queue; Previous submissions shows decided items (historyView).
  function queueBar() {
    var busy = S.ingestBusy;
    return h('div', { class: 'toolbar' },
      h('button', { class: 'btn', disabled: busy ? true : null, title: 'Reads new mail in the Pipeline label now, instead of waiting for the next run (every two hours)', onclick: checkEmail },
        busy ? 'Checking email… (since ' + new Date(busy.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ')' : 'Check email now'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Filter' }, [['all', 'All'], ['urgent', 'Urgent'], ['flagged', 'Flagged'], ['previous', 'Previous submissions']].map(function (f) {
        return h('button', { 'aria-pressed': S.filter === f[0] ? 'true' : 'false', onclick: function () {
          if (f[0] === 'previous') { S.history = null; S.hiShown = 25; }
          S.filter = f[0]; render();
        } }, f[1]);
      })));
  }

  function queueList(d) {
    var t = d.pending;
    var els = [];
    els.push(queueBar());
    if (t.error) { els.push(errorNote(t, 'Pending')); return { els: els }; }
    if (t.headers.indexOf('people_ok') < 0) els.push(h('div', { class: 'note warn' }, 'Pending has no people_ok column: items whose image shows people cannot be approved here.'));
    var rows = t.rows.filter(function (r) { return !S.done['pending:' + r.id]; })
      .filter(function (r) { return S.filter === 'urgent' ? truthy(r.urgent) : S.filter === 'flagged' ? isFlagged(r) : true; })
      .slice().sort(function (a, b) { return (truthy(b.urgent) ? 1 : 0) - (truthy(a.urgent) ? 1 : 0) || a._row - b._row; });
    if (!rows.length) els.push(h('p', { class: 'empty' }, t.rows.length ? 'Nothing matches this filter.' : 'Nothing waiting. 🎉'));
    var sel = wide() ? pickSelected('pending', rows, 'id') : null;
    rows.forEach(function (r) {
      els.push(entry('pending', r.id, function () { return itemSummary(r); }, function () { return itemCard(r, false); }, r));
    });
    return { els: els, selected: sel ? function () { return itemCard(sel, true); } : null };
  }

  // How an item reached Pending: a website news feed (rss.js: message_id "rss:…", link to the
  // article) or an email (gmail_link opens it in Gmail). '' when neither is known.
  function itemOrigin(r) {
    if (/^rss:/i.test(str(r.message_id))) return 'feed';
    var link = str(r.gmail_link);
    if (/^https:\/\/mail\.google\.com\//i.test(link)) return 'email';
    if (/^https?:\/\//i.test(link)) return 'feed';
    return str(r.message_id) ? 'email' : '';
  }

  function itemBadges(r) {
    var b = [];
    if (truthy(r.urgent)) b.push(h('span', { class: 'badge bad' }, 'Urgent'));
    var origin = itemOrigin(r);
    if (origin) b.push(h('span', { class: 'badge info' }, origin === 'feed' ? 'Website feed' : 'Email'));
    b.push(h('span', { class: 'badge' }, lower(r.category) === 'event' ? 'Event' : 'Notice'));
    if (str(r.road)) b.push(h('span', { class: 'badge' }, 'Road'));
    if (r._official) b.push(h('span', { class: 'badge info' }, 'Official, own words'));
    if (truthy(r.people_in_image)) b.push(h('span', { class: 'badge bad' }, truthy(r.people_ok) ? 'Children: OK given' : 'Children in photo'));
    str(r.policy_flags).split(',').map(str).filter(Boolean).forEach(function (f) {
      if (f === 'people_in_image') return;
      b.push(h('span', { class: 'badge warn' }, FLAG_LABELS[f] || f.replace(/_/g, ' ')));
    });
    // Veto window (autonomy stage 3): auto_at is a UK time while the item will publish itself.
    if (inWindow(r)) b.push(h('span', { class: 'badge info' }, 'Publishes itself ' + when(r.auto_at)));
    else if (/^held/.test(str(r.auto_at))) b.push(h('span', { class: 'badge' }, 'Held'));
    else if (/^publishing/.test(str(r.auto_at))) b.push(h('span', { class: 'badge info' }, 'Publishing itself…'));
    if (listedOf(r)) b.push(h('span', { class: 'badge warn' }, 'Already listed'));
    if (regularOf(r)) b.push(h('span', { class: 'badge warn' }, 'Regular activity'));
    if (listedOf(r) && listedOf(r).same_sender === false) b.push(h('span', { class: 'badge bad' }, 'Different sender'));
    else if (truthy(r.possible_repeat)) b.push(h('span', { class: 'badge warn' }, 'Possible repeat'));
    if (str(r.missing)) b.push(h('span', { class: 'badge warn' }, 'Missing: ' + str(r.missing).replace(/,/g, ', ')));
    return h('div', { class: 'badges' }, b);
  }

  function itemMeta(r) {
    var dates = str(r.event_date) ? day(r.event_date) + (str(r.end_date) ? ' to ' + day(r.end_date) : '')
      : (str(r.end_date) ? 'until ' + day(r.end_date) : '');
    return h('div', { class: 'meta' }, [str(r.village), dates + (str(r.event_time) ? ', ' + str(r.event_time) : ''),
      'from ' + (str(r.source) || 'email')].filter(Boolean).join(' · '));
  }

  function itemText(r) { return r._official && str(r.own_text) ? r.own_text : r.summary; }

  function itemSummary(r) {
    return [h('h2', null, str(r.title) || '(no title)'), itemMeta(r), itemBadges(r), h('div', { class: 'text' }, str(itemText(r)))];
  }

  // The item's own image shows people, or the suggested image chosen for it may.
  function needsTick(r) {
    var chosen = (r._suggest || []).filter(function (s) { return s.id === str(r.image_choice); })[0];
    return (truthy(r.people_in_image) || Boolean(chosen && flaggedPeople(chosen))) && !truthy(r.people_ok);
  }

  // Veto window (15 Nov; admin/autowindow.mjs): the note and Hold button on an item in its window.
  function inWindow(r) { return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(str(r.auto_at)); }
  async function autoHold(r) {
    var res = await api('/admin/api/auto-hold', { id: r.id, expected: str(r.auto_at) });
    toast(res.ok ? (res.json.message || 'Held') : (res.status === 409 ? 'It changed since you loaded the page; reloaded.' : (res.json.error || ('HTTP ' + res.status))), !res.ok);
    load(true);
  }
  function windowBox(r) {
    var at = str(r.auto_at);
    if (inWindow(r)) {
      return h('section', { class: 'note info', 'aria-label': 'Veto window' },
        h('strong', null, 'Publishes itself ' + when(at) + '. '),
        'Holly wrote this up and its kind has earned a veto window. Hold stops it (so do Edit, Reject and Done already); Approve publishes it now. ',
        h('button', { class: 'btn', type: 'button', onclick: function () { autoHold(r); } }, 'Hold'));
    }
    if (/^held/.test(at)) return h('section', { class: 'note', 'aria-label': 'Veto window' }, h('strong', null, 'Held: '), 'it will not publish itself' + (at.length > 6 ? ' (' + at.replace(/^held:?\s*/, '') + ')' : '') + '. It waits for you as usual.');
    if (/^publishing/.test(at)) return h('section', { class: 'note info', 'aria-label': 'Veto window' }, 'Its veto window has ended: it is being published now.');
    return null;
  }

  // Already listed (3 Nov; scripts/ingest/duplicates.js): Pending duplicate is JSON of the
  // entry Holly matched, what the new email adds and her proposed changes to that entry.
  function listedOf(r) {
    try { var o = JSON.parse(str(r.duplicate)); return o && o.key ? o : null; } catch (e) { return null; }
  }
  var LISTED_FROM = { 'hand-written': 'hand-written item', pipeline: 'published submission', waiting: 'submission not yet published' };
  var CHANGE_LABELS = { body: 'Text', link_text: 'Link text', link_url: 'Link', link2_text: 'Second link text', link2_url: 'Second link' };

  function listedBox(r) {
    var d = listedOf(r);
    if (!d) return null;
    var ch = d.changes || {};
    var keys = Object.keys(ch).filter(function (k) { return CHANGE_LABELS[k] && str(ch[k]); });
    return h('section', { class: 'note warn', 'aria-label': 'Already listed' },
      d.same_sender === false ? h('div', null, h('strong', null, 'Sender different to original poster: '),
        d.source === 'hand-written' ? 'this entry was added by hand, so no original sender is on record. Check the change is genuine.'
          : 'this email is not from the address that sent the entry in. Check the change is genuine.') : null,
      h('strong', null, 'Already listed: '),
      d.url ? h('a', { href: str(d.url), target: '_blank', rel: 'noopener' }, str(d.title)) : str(d.title),
      ' (' + (LISTED_FROM[d.source] || d.source) + '; Holly ' + Math.round((Number(d.confidence) || 0) * 100) + '% sure)',
      h('div', { class: 'meta' }, d.details ? 'This email adds: ' + str(d.details) : 'Holly found nothing new in this email.'),
      keys.length ? h('div', { class: 'meta' }, 'Add details would change: ' + keys.map(function (k) { return CHANGE_LABELS[k]; }).join(', ') + '.') : null,
      h('div', { class: 'meta' }, d.sure && d.url ? 'The sender was told it is already on the website, with its link.' : 'The sender got the usual thank-you.'));
  }

  function mergeForm(r) {
    var d = listedOf(r) || {};
    var ch = d.changes || {};
    var inputs = {};
    var kids = [h('p', null, 'Add these details to "' + str(d.title) + '"? This item is then marked done; nothing is sent to anyone.')];
    if (d.official) kids.push(h('div', { class: 'note' }, 'The listed entry is official, so its wording stays as it is: only links can be added.'));
    Object.keys(CHANGE_LABELS).forEach(function (k) {
      if (k === 'body' && d.official) return;
      var id = 'mg-' + k;
      inputs[k] = k === 'body' ? h('textarea', { class: 'f', id: id, rows: 8 }, str(ch[k])) : h('input', { class: 'f', id: id, value: str(ch[k]) });
      kids.push(h('label', { class: 'f', for: id }, CHANGE_LABELS[k] + (k === 'body' ? ' (the whole new text; leave empty to keep it as it is)' : ' (leave empty for no change)')), inputs[k]);
    });
    kids.push(h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add details')));
    return h('form', { onsubmit: function (e) {
      e.preventDefault();
      var fields = {};
      Object.keys(inputs).forEach(function (k) { fields[k] = inputs[k].value; });
      act('pending', r.id, 'merge', { fields: fields }, 'Details added');
    } }, kids);
  }

  function itemCard(r, inDetail) {
    var c = h('div', { class: 'card' });
    add(c, [h('h2', null, str(r.title) || '(no title)'), itemMeta(r), itemBadges(r)]);
    add(c, windowBox(r));
    add(c, listedBox(r));
    if (r._offers) {
      add(c, h('div', { class: 'two' },
        h('div', null, h('h3', null, r._official ? 'Their words (official)' : 'Their wording'), h('div', { class: 'text' }, str(r.own_text))),
        h('div', null, h('h3', null, 'Our rewrite'), h('div', { class: 'text' }, str(r.summary)))));
    } else {
      add(c, h('div', { class: 'text' }, str(r.summary)));
    }
    var extra = [];
    if (str(r.cost)) extra.push('Cost: ' + str(r.cost));
    if (str(r.contact)) extra.push('Contact: ' + str(r.contact));
    if (str(r.link_url)) extra.push('Link: ' + (str(r.link_text) ? str(r.link_text) + ' – ' : '') + str(r.link_url));
    if (str(r.link2_url)) extra.push('Second link: ' + (str(r.link2_text) ? str(r.link2_text) + ' – ' : '') + str(r.link2_url));
    if (extra.length) add(c, h('div', { class: 'meta' }, extra.join(' · ')));
    add(c, images(r));
    if (truthy(r.people_in_image)) add(c, peopleTick('Pending', r.id, r, 'The photo may show children. Tick only if their parents are happy for it to appear.'));
    add(c, suggestStrip(r));
    add(c, h('label', { class: 'f', for: 'cat-' + r.id }, 'Category'));
    add(c, categorySelect(r));
    add(c, itemActions(r, inDetail));
    if (inDetail) add(c, [h('h3', null, 'Edit'), itemForm(r)]);
    return c;
  }

  function images(r) {
    var box = h('div', { class: 'imgs' });
    var m = str(r.message_id);
    if (!m || m.indexOf('rss:') === 0 || !/^[A-Za-z0-9]{6,40}$/.test(m)) return box;
    // An item with its own image shows just that one, not every image in the email
    // (27 Oct: seven events from one email each showed all nine, signature logos included).
    var fill = function (all) {
      box.replaceChildren();
      var mine = all.filter(function (p) { return p.partId === str(r.image_part_id); });
      // An item with no image of its own shows none, even when another item from the
      // same email has loaded them (10 Nov: a hamper draw showed all of a club's images).
      var list = mine.length ? mine : (str(r.image_part_id) || truthy(r.people_in_image) ? all : []);
      if (!list.length) return;
      list.forEach(function (p) {
        var src = '/admin/img/mail/' + m + '/' + p.partId;
        var isMain = p.partId === str(r.image_part_id);
        box.appendChild(h('a', { href: src, target: '_blank', rel: 'noopener', class: isMain ? 'main-img' : null,
          title: (isMain ? 'Image used for this item: ' : '') + (p.filename || 'image') },
        h('img', { src: src, alt: (isMain ? 'Used: ' : '') + (p.filename || 'image from the email'), loading: 'lazy' })));
      });
    };
    if (S.imgs[m]) fill(S.imgs[m]);
    else if (str(r.image_part_id) || truthy(r.people_in_image)) {
      box.appendChild(h('span', { class: 'meta' }, 'Loading images…'));
      api('/admin/api/mail-images?m=' + encodeURIComponent(m)).then(function (res) {
        S.imgs[m] = res.ok ? res.json.images : [];
        fill(S.imgs[m]);
        if (!res.ok) box.appendChild(h('span', { class: 'meta' }, 'Images could not be loaded.'));
      });
    }
    return box;
  }

  var SUGGEST_LABELS = { own: 'Own photo', organiser: 'Organiser\'s site', library: 'Library' };
  var flaggedPeople = function (s) { return s.people === 'unknown'; };

  function suggestStrip(r) {
    var list = r._suggest;
    if (!list) return null;
    var choice = str(r.image_choice);
    var canChoose = S.data.pending.headers.indexOf('image_choice') >= 0;
    var box = h('section', { class: 'suggest', 'aria-label': 'Suggested images' }, h('h3', null, 'Suggested images'));
    if (!list.length) { add(box, h('p', { class: 'meta' }, 'None found for this event.')); return box; }
    if (!canChoose) add(box, h('div', { class: 'note warn' }, 'Add an image_choice column at the end of Pending to choose here.'));
    var choose = function (sid) {
      return async function () {
        if (S.busy) return;
        S.busy = true;
        var res = await api('/admin/api/suggest', { id: r.id, sid: sid, expected: choice });
        S.busy = false;
        if (res.ok) { r.image_choice = res.json.value; toast(res.json.message || 'Saved'); }
        else {
          if (res.json.current !== undefined) r.image_choice = res.json.current;
          toast(res.status === 409 && res.json.current !== undefined ? 'Changed in the Sheet since you loaded the page. Not saved.' : (res.json.error || 'Not saved'), true);
        }
        render();
      };
    };
    var anyFlag = false;
    var tiles = list.map(function (s) {
      var chosen = choice === s.id;
      var flag = flaggedPeople(s);
      if (flag) anyFlag = true;
      var blocked = flag && !truthy(r.people_ok);
      var label = SUGGEST_LABELS[s.source] || s.source;
      var links = [];
      if (s.source === 'library') {
        links.push(/pixabay\.com/i.test(str(s.page))
          ? h('a', { href: 'https://pixabay.com', target: '_blank', rel: 'noopener noreferrer' }, 'Images from Pixabay')
          : h('a', { href: 'https://www.pexels.com', target: '_blank', rel: 'noopener noreferrer' }, 'Photos provided by Pexels'));
      }
      if (/^https:\/\//i.test(str(s.page))) links.push(h('a', { href: str(s.page), target: '_blank', rel: 'noopener noreferrer' }, s.source === 'library' ? 'Photo page' : 'Source page'));
      return h('figure', { class: 'sg' + (chosen ? ' chosen' : '') },
        h('span', { class: 'sg-src' }, label),
        /^data:image\/jpeg;base64,/.test(str(s.thumb))
          ? h('img', { src: str(s.thumb), alt: str(s.alt) || ('Suggested image: ' + label) })
          : h('div', { class: 'sg-none' }, 'No preview'),
        h('figcaption', null,
          str(s.caption) ? h('div', { class: 'sg-credit' }, str(s.caption)) : null,
          flag ? h('span', { class: 'badge bad' }, 'May show people') : null,
          links.length ? h('div', { class: 'sg-links' }, links) : null),
        h('button', { class: 'btn' + (chosen ? ' primary' : ''), disabled: chosen || blocked || !canChoose,
          title: blocked ? 'Tick "People OK" first' : null, 'aria-pressed': chosen ? 'true' : 'false', onclick: choose(s.id) },
        chosen ? 'Chosen' : 'Choose'));
    });
    add(box, h('div', { class: 'sg-list' }, tiles));
    if (anyFlag && !truthy(r.people_in_image)) add(box, peopleTick('Pending', r.id, r, 'A suggested image may show people. Tick only if that is all right to publish.'));
    add(box, h('div', { class: 'actions' },
      h('button', { class: 'btn', disabled: choice === 'none' || !canChoose, 'aria-pressed': choice === 'none' ? 'true' : 'false', onclick: choose('none') },
        choice === 'none' ? 'No image chosen' : 'None of these')));
    return box;
  }

  function peopleTick(tab, key, row, text) {
    var id = 'ppl-' + tab + '-' + key;
    return h('label', { class: 'tick', for: id },
      h('input', { type: 'checkbox', id: id, checked: truthy(row.people_ok), onchange: async function (e) {
        var box = e.target;
        box.disabled = true;
        var want = box.checked ? 'yes' : '';
        var r = await edit(tab, key, 'people_ok', str(row.people_ok) === '' ? '' : row.people_ok, want);
        if (r.ok) { row.people_ok = r.value; toast(want ? 'People OK recorded' : 'People OK removed'); }
        else {
          toast(r.status === 409 && r.current !== undefined ? 'Changed in the Sheet (now "' + r.current + '"). Not saved.' : r.error, true);
          if (r.current !== undefined) row.people_ok = r.current;
        }
        render();
      } }),
      h('span', null, 'People OK. ' + text));
  }

  function categorySelect(r) {
    return h('select', { class: 'f', id: 'cat-' + r.id, onchange: async function (e) {
      var sel = e.target;
      var r2 = await edit('Pending', r.id, 'category', r.category, sel.value);
      if (r2.ok) { r.category = r2.value; toast('Category saved'); }
      else { toast(r2.status === 409 ? 'Changed in the Sheet (now "' + r2.current + '"). Not saved.' : r2.error, true); if (r2.current !== undefined) r.category = r2.current; }
      render();
    } }, ['event', 'notice'].map(function (v) {
      return h('option', { value: v, selected: lower(r.category) === v ? true : null }, v === 'event' ? 'Event' : 'Notice');
    }));
  }

  // Reject a submission (3 Nov): optional reason, kept in Pending reject_reason and shown in
  // Previous submissions. Never sent: the sender's sorry note (if any) is drafted as before.
  function itemRejectForm(r) {
    var why = h('input', { class: 'f', id: 'irj', maxlength: 300 });
    return h('form', { onsubmit: function (e) { e.preventDefault(); act('pending', r.id, 'reject', { reason: why.value }, 'Rejected'); } },
      h('p', null, 'Reject "' + str(r.title) + '"? Nothing is published.'),
      h('label', { class: 'f', for: 'irj' }, 'Why? (optional; kept in the Pending tab for Previous submissions, never sent)'), why,
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'submit' }, 'Reject')));
  }

  // Regular activity (extract.js holdRegular, 8 Nov): Holly held it because the pipeline has no
  // regulars category. 22 Nov (Jon, after the Harvington Guides groups were approved as
  // one-off events): no Approve button; Kryten adds it to Regular activities, then Added to Regular activities.
  function regularOf(r) { return /Regular activity: add it to the Regular activities page/.test(str(r.notes)); }

  function itemActions(r, inDetail) {
    var blocked = needsTick(r);
    var why = blocked ? 'Tick "People OK" first' : null;
    var listed = listedOf(r);
    var approve = function (action, label, primary) {
      return h('button', { class: 'btn' + (primary && !listed ? ' primary' : ''), disabled: blocked, title: why, onclick: function () {
        if (listed && !window.confirm('Holly thinks this is already listed as "' + str(listed.title) + '".\n\nPublish it as a new item anyway?')) return;
        act('pending', r.id, action, null, 'Approved');
      } }, label);
    };
    var a = [];
    // Already listed: Add details (Holly's proposal, editable) comes first.
    if (listed) {
      a.push(h('button', { class: 'btn primary', onclick: function () { overlay('Add details', mergeForm(r)); } }, 'Add details'));
      // Replace with the organiser's version (15 Nov, Jon): the organiser's own version wins over
      // what we gleaned elsewhere. Not for official entries, nor when the same sender sent both.
      if (!listed.official && listed.same_sender !== true) {
        a.push(h('button', { class: 'btn', disabled: blocked, title: why || 'For when this email is from the organiser: publishes this item and takes the listed entry off the website', onclick: function () {
          if (window.confirm('Replace "' + str(listed.title) + '" with this version?\n\nUse this when the sender is the organiser. This item is published and the listed entry is taken off the website; its picture is kept if this item has none.')) act('pending', r.id, 'replace', null, 'Replacing');
        } }, "Replace with the organiser's version"));
      }
    }
    var regular = !listed && regularOf(r);
    // Already listed (4 Nov, Jon): no Approve button; publishing as new is a small link below.
    // Regular activity (22 Nov, Jon): the same, with Done already once Kryten has added it.
    if (!listed && !regular) {
      if (r._offers) { a.push(approve('approve_own', 'Approve their wording', true)); a.push(approve('approve_rewrite', 'Approve rewrite', false)); }
      else a.push(approve('approve', 'Approve', true));
    }
    if (!inDetail) a.push(h('button', { class: 'btn', onclick: function () { overlay('Edit item', itemForm(r)); } }, 'Edit'));
    a.push(h('button', { class: 'btn danger', onclick: function () { overlay('Reject item', itemRejectForm(r)); } }, 'Reject'));
    // Done already (1 Nov): dealt with another way; nothing publishes, no sorry note.
    // Regular activity (10 Dec, Jon: "Done already" didn't say enough): the same done action,
    // labelled and confirmed for what it means here.
    if (regular) a.push(h('button', { class: 'btn primary', title: 'Tap once Kryten has added it to the Regular activities page with your OK: nothing else is published and no note is sent', onclick: function () {
      if (window.confirm('Has "' + str(r.title) + '" been added to the Regular activities page?\n\nTap OK only once Kryten has shown you the entry and added it. This closes the submission: nothing else is published and no note goes to the sender. Their Contributions list shows it as done.')) act('pending', r.id, 'done', null, 'Added to Regular activities');
    } }, 'Added to Regular activities'));
    else a.push(h('button', { class: 'btn', title: 'Already on the site or dealt with another way: nothing is published and no note is sent', onclick: function () {
      if (window.confirm('Mark "' + str(r.title) + '" as done already?\n\nNothing is published and no note goes to the sender. Their Contributions list shows it as done.')) act('pending', r.id, 'done', null, 'Done already');
    } }, 'Done already'));
    if (r._trust && !listed && !regular) {
      a.push(h('button', { class: 'btn', disabled: blocked, title: why, onclick: function () {
        if (window.confirm('Trust ' + r._trust + ' and approve this item?\n\nFuture items from it publish without asking, except anything with people in images, political or commercial content, official notices, anonymous or out-of-scope mail, classified ads or low confidence. Its other waiting items are not approved. To undo, delete its row in the Trusted tab.')) {
          act('pending', r.id, 'trust', null, 'Trusted');
        }
      } }, 'Trust this source'));
    }
    if (str(r.gmail_link)) a.push(h('a', { class: 'btn link', href: str(r.gmail_link), target: '_blank', rel: 'noopener' }, itemOrigin(r) === 'feed' ? 'Open source page' : 'Open in Gmail'));
    a.push(sheetLink('Pending', r._row));
    if (regular) {
      var oneOff = h('p', { class: 'anyway' }, 'Holly thinks this is a regular activity, so it goes on the Regular activities page, not Events. To approve it, ask Kryten to add it: he shows you the full entry (day, time, place, what it is, contact) for your OK first. Once it is on the page, tap Added to Regular activities. Really a one-off? ',
        h('button', { class: 'btn link', type: 'button', disabled: blocked, title: why, onclick: function () {
          if (window.confirm('Holly thinks "' + str(r.title) + '" is a regular activity, which belongs on the Regular activities page.\n\nPublish it as a one-off event anyway?')) act('pending', r.id, r._offers ? 'approve_own' : 'approve', null, 'Approved');
        } }, 'Publish as a one-off event…'));
      return h('div', null, h('div', { class: 'actions' }, a), oneOff);
    }
    if (!listed) return h('div', { class: 'actions' }, a);
    var action = r._offers ? 'approve_own' : 'approve';
    var anyway = h('p', { class: 'anyway' }, 'Not the same thing? ',
      h('button', { class: 'btn link', type: 'button', disabled: blocked, title: why, onclick: function () {
        if (window.confirm('Holly thinks this is already listed as "' + str(listed.title) + '".\n\nPublish it as a new item anyway?')) act('pending', r.id, action, null, 'Approved');
      } }, 'Publish as a new item…'));
    return h('div', null, h('div', { class: 'actions' }, a), anyway);
  }

  function itemForm(r) {
    var headers = S.data.pending.headers;
    var fields = [];
    var f = function (name, label, kind) {
      if (headers.indexOf(name) < 0) return;
      var id = 'f-' + name + '-' + r.id;
      var input = kind === 'area'
        ? h('textarea', { class: 'f', id: id, rows: 8 }, str(r[name]))
        : h('input', { class: 'f', id: id, type: kind || 'text', value: str(r[name]) });
      fields.push({ name: name, input: input });
      return [h('label', { class: 'f', for: id }, label), input];
    };
    var form = h('form', { onsubmit: function (e) { e.preventDefault(); saveItem(r, fields, msg); } });
    if (r._official) add(form, h('div', { class: 'note warn' }, 'Official, own words: fix obvious typos and broken links only. Bigger changes are refused.'));
    add(form, f('title', 'Title'));
    if (r._offers) { add(form, f('own_text', r._official ? 'Their words' : 'Their wording', 'area')); add(form, f('summary', 'Our rewrite', 'area')); }
    else add(form, f('summary', 'Text', 'area'));
    add(form, f('event_date', 'Date', 'date'));
    add(form, f('end_date', 'End date (several days)', 'date'));
    add(form, f('village', 'Village'));
    add(form, f('link2_text', 'Second link: label (e.g. Report to West Mercia Police)'));
    add(form, f('link2_url', 'Second link: address (https://… or mailto:…)'));
    var msg = h('div', { 'aria-live': 'polite' });
    add(form, msg);
    add(form, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save edits')));
    return form;
  }

  async function saveItem(r, fields, msg) {
    msg.replaceChildren();
    var changed = fields.filter(function (x) { return x.input.value.trim() !== str(r[x.name]); });
    if (!changed.length) { toast('No changes to save'); return; }
    if (r._official) {
      var big = changed.filter(function (x) { return ['title', 'summary', 'own_text'].indexOf(x.name) >= 0 && !isTypoFix(str(r[x.name]), x.input.value); });
      if (big.length) { msg.appendChild(h('div', { class: 'note bad' }, 'That is more than a typo fix (' + big.map(function (x) { return x.name; }).join(', ') + '). Official statements are published in their own words.')); return; }
    }
    for (var i = 0; i < changed.length; i += 1) {
      var x = changed[i];
      var res = await edit('Pending', r.id, x.name, r[x.name], x.input.value);
      if (!res.ok) {
        if (res.status === 409 && res.current !== undefined) {
          msg.appendChild(h('div', { class: 'note bad' }, res.error + '. "' + x.name + '" now reads:', h('div', { class: 'text' }, res.current), 'Your edit to it was not saved; edits listed before it were.'));
          r[x.name] = res.current;
        } else msg.appendChild(h('div', { class: 'note bad' }, x.name + ': ' + res.error));
        return;
      }
      r[x.name] = res.value;
    }
    toast('Saved');
    closeOverlay();
    render();
  }

  /* -------------------------------------------------------------- replies -- */

  function repliesList(d) {
    var t = d.replies;
    var els = [];
    if (t.error) return { els: [errorNote(t, 'Replies')] };
    var rows = t.rows.filter(function (r) { return !S.done['reply:' + r.reply_id]; });
    if (!rows.length) els.push(h('p', { class: 'empty' }, 'No drafts waiting.'));
    var sel = wide() ? pickSelected('reply', rows, 'reply_id') : null;
    rows.forEach(function (r) {
      els.push(entry('reply', r.reply_id, function () { return replySummary(r); }, function () { return replyCard(r); }, r));
    });
    var owed = owedList(d, true);
    if (owed.length) els.push(h('h2', { class: 'section' }, 'Still owed a reply'), owed);
    els.push(sentSection(d.sent || [], 'sentR', 'Sent'));
    return { els: els, selected: sel ? function () { return replyCard(sel); } : null };
  }

  // Sent history (Replies screen: every reply and outreach email; Outreach view: nudges only),
  // newest first, folded until opened. Each row opens to the text as it went.
  function sentSection(rows, key, title) {
    var open = !!S[key];
    var els = [h('h2', { class: 'section' }, title + ' (' + rows.length + ')'),
      h('button', { class: 'btn link', onclick: function () { S[key] = !S[key]; render(); } }, open ? 'Hide sent' : 'Show sent')];
    if (!open) return h('div', { class: 'sent' }, els);
    if (!rows.length) return h('div', { class: 'sent' }, els, h('p', { class: 'empty' }, 'Nothing sent yet.'));
    var q = h('input', { class: 'f', type: 'search', placeholder: 'Search sent', value: S[key + 'Q'] || '', 'aria-label': 'Search sent',
      oninput: function () { S[key + 'Q'] = q.value; draw(); } });
    var box = h('div');
    var draw = function () {
      var words = lower(q.value).split(/\s+/).filter(Boolean);
      var hits = rows.filter(function (r) {
        var hay = lower([r.name, r.to, r.subject, r.body, r.type].join(' '));
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
      box.replaceChildren.apply(box, hits.length ? hits.map(function (r) {
        return h('details', { class: 'card' },
          h('summary', null, h('b', null, str(r.subject) || '(no subject)'),
            h('div', { class: 'meta' }, ['To ' + (str(r.name) ? str(r.name) + ' (' + str(r.to) + ')' : str(r.to)), 'sent ' + when(r.sent_at), str(r.type)].filter(Boolean).join(' · '))),
          h('div', { class: 'text' }, str(r.body)));
      }) : [h('p', { class: 'empty' }, 'Nothing matches.')]);
    };
    draw();
    return h('div', { class: 'sent' }, els, q, box);
  }

  function replyHead(r) {
    var b = [h('span', { class: 'badge' }, str(r.type) === 'change' ? 'change request' : (str(r.type) || 'reply'))];
    if (str(r.hold_reason)) b.push(h('span', { class: 'badge warn' }, str(r.hold_reason)));
    if (str(r.class)) b.push(h('span', { class: 'badge' }, str(r.class)));
    return [h('h2', null, str(r.subject) || '(no subject)'),
      h('div', { class: 'meta' }, 'To ' + str(r.to) + (r.created_at ? ' · drafted ' + when(r.created_at) : '')),
      h('div', { class: 'badges' }, b)];
  }
  // Their email (the one this draft answers), loaded from Gmail once and kept in S.mail.
  // Outreach drafts answer nothing: they say so instead.
  function theirMail(r) {
    var m = str(r.message_id);
    var box = h('div', { class: 'their' });
    if (!/^[A-Za-z0-9]{6,40}$/.test(m)) {
      add(box, [h('div', { class: 'meta' }, str(r.type) === 'outreach' ? 'Outreach: Holly\'s own first email to ' + str(r.to) + ', not a reply.' : 'No email to show.'),
        str(r.notes) ? h('div', { class: 'meta' }, str(r.notes)) : null]);
      return box;
    }
    var fill = function (t) {
      box.replaceChildren();
      if (!t || t.error) { add(box, h('div', { class: 'meta' }, 'Their email could not be loaded.')); return; }
      add(box, [h('div', { class: 'meta' }, ['From ' + (str(t.from) || str(r.to)), str(t.date)].filter(Boolean).join(' · ')),
        h('div', { class: 'text' }, str(t.text) || '(no text)'),
        // Their signature block and the earlier emails quoted below it, folded.
        str(t.more) ? h('details', { class: 'their-more' }, h('summary', null, 'Show the rest (signature and earlier emails)'),
          h('div', { class: 'text' }, str(t.more))) : null]);
    };
    S.mail = S.mail || {};
    if (S.mail[m]) fill(S.mail[m]);
    else {
      add(box, h('span', { class: 'meta' }, 'Loading their email…'));
      api('/admin/api/mail-text?m=' + encodeURIComponent(m)).then(function (res) {
        S.mail[m] = res.ok ? res.json : { error: true };
        fill(S.mail[m]);
      });
    }
    return box;
  }
  // Desktop list: their email (left); the draft to review is in the right-hand panel.
  function replySummary(r) {
    return [h('h2', null, str(r.subject) || '(no subject)'), h('div', { class: 'badges' }, h('span', { class: 'badge' }, str(r.type) || 'reply')),
      h('h3', { class: 'their-h' }, str(r.type) === 'outreach' ? 'Why' : 'Their email'), theirMail(r)];
  }

  function replyCard(r) {
    var c = h('div', { class: 'card' }, replyHead(r));
    // Phone: no side panel, so their email sits above the draft, folded.
    if (!wide()) add(c, h('details', { class: 'their-fold' }, h('summary', null, str(r.type) === 'outreach' ? 'Why this email' : 'Their email'), theirMail(r)));
    // Your own thread: Holly drafted nothing; reply in Gmail, then Done (a skip).
    if (str(r.type) === 'own') {
      add(c, [h('div', { class: 'note' }, 'Your own thread: you wrote to them yourself, so Holly hasn\'t drafted anything. Reply in Gmail, then tap Done.'),
        h('div', { class: 'actions' },
          /^[A-Za-z0-9]{6,40}$/.test(str(r.message_id)) ? h('a', { class: 'btn primary', href: 'https://mail.google.com/mail/u/0/#all/' + str(r.message_id), target: '_blank', rel: 'noopener' }, 'Reply in Gmail') : null,
          h('button', { class: 'btn', onclick: function () { act('reply', r.reply_id, 'reject', null, 'Done'); } }, 'Done'),
          sheetLink('Replies', r._row))]);
      return c;
    }
    var ch = str(r.type) === 'change' ? changeOf(r) : null;
    if (ch) add(c, changeBox(r, ch));
    add(c, [h('h3', { class: 'their-h' }, ch ? 'Holly\'s reply, sent once the change is made' : 'Holly\'s reply'), h('div', { class: 'text' }, str(r.body))]);
    if (str(r.notes)) add(c, h('div', { class: 'meta' }, 'Notes: ' + str(r.notes)));
    add(c, whatToSay(r));
    var made = ch && ch.changes && str(r.change_status) !== 'applied';
    add(c, h('div', { class: 'actions' },
      h('button', { class: 'btn primary', onclick: function () {
        var q = made ? 'Make this change to the website, then send the reply to ' + str(r.to) + '?'
          : ch ? 'Have you made the change? Send this reply to ' + str(r.to) + ' as it stands?' : 'Send this reply to ' + str(r.to) + ' as it stands?';
        if (window.confirm(q)) act('reply', r.reply_id, 'approve', null, made ? 'Making the change, then sending' : 'Sent');
      } }, made ? 'Approve: change and send' : 'Approve'),
      h('button', { class: 'btn', onclick: function () { overlay('Edit reply', replyEditForm(r)); } }, 'Edit'),
      h('button', { class: 'btn', onclick: function () { overlay('Redraft reply', redraftForm(r)); } }, 'Redraft'),
      h('button', { class: 'btn danger', onclick: function () { overlay('Reject reply', rejectForm(r)); } }, 'Reject'),
      // You answered them yourself in Gmail (2 Nov): closes the draft, not counted as a rejection.
      h('button', { class: 'btn', onclick: function () {
        if (window.confirm('Mark this as replied in Gmail? Holly\'s draft is closed and nothing is sent. It is not counted as a rejection or learned from.')) {
          act('reply', r.reply_id, 'reject', { reason: 'Replied in Gmail' }, 'Marked replied in Gmail');
        }
      } }, 'Replied in Gmail'),
      h('button', { class: 'btn', onclick: function () {
        if (window.confirm('Close this email, no reply needed? Nothing is sent to them.')) act('reply', r.reply_id, 'close', null, 'Closed');
      } }, 'Close'),
      sheetLink('Replies', r._row)));
    return c;
  }

  // Change requests (9 Dec 2026, Jon): the Replies row's change column (scripts/ingest/changereq.js).
  function changeOf(r) {
    try { var o = JSON.parse(str(r.change)); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  var CHANGE_FIELDS = { forWho: 'Who it\'s for', runBy: 'Run by', endDate: 'Last day', expires: 'Hidden from', link: 'Link', link2: 'Second link',
    body: 'Text', what: 'What', where: 'Where', time: 'Time', note: 'Note', frequency: 'How often', about: 'About', cost: 'Cost', booking: 'Booking',
    bring: 'Bring', phone: 'Phone', email: 'Email', date: 'Date', title: 'Title', food: 'Food', type: 'Type', covers: 'Covers', base: 'Based in', contact: 'Contact', other: 'Other' };
  function changeValue(field, v) {
    v = str(v);
    if (!v) return '(empty)';
    if (field === 'link' || field === 'link2') {
      try { var l = JSON.parse(v); return str(l.text) + ' (' + str(l.url) + ')'; } catch (e) { return v; }
    }
    return v;
  }
  function changeBox(r, ch) {
    var st = str(r.change_status);
    var box = h('div', { class: 'change-box' });
    if (!(ch.changes && ch.changes.length)) {
      add(box, [h('h3', { class: 'their-h' }, 'Change request: make it by hand'),
        h('div', { class: 'note' }, 'Holly couldn\'t draft this change' + (str(ch.cannot) ? ': ' + str(ch.cannot) : '.') + ' Make it yourself (or ask Kryten), then Approve sends the reply.')]);
      return box;
    }
    add(box, [h('h3', { class: 'their-h' }, 'The change'),
      h('div', { class: 'meta' }, str(ch.label), ch.page ? [' · ', h('a', { href: str(ch.page), target: '_blank', rel: 'noopener' }, 'page')] : null)]);
    var rows = ch.changes.map(function (x) {
      if (x.field === 'remove') return h('tr', null, h('td', { colspan: 3 }, h('b', null, 'Remove the whole entry')));
      return h('tr', null, h('th', null, CHANGE_FIELDS[x.field] || str(x.field)), h('td', { class: 'old' }, changeValue(x.field, x.old)), h('td', { class: 'new' }, changeValue(x.field, x.new)));
    });
    add(box, h('table', { class: 'change-table' }, h('tr', null, h('th', null, 'Field'), h('th', null, 'Now'), h('th', null, 'Becomes')), rows));
    if (st === 'applying') add(box, h('div', { class: 'note' }, 'Being made now: the reply goes once it is saved. If this stays for more than a few minutes, Approve again.'));
    if (st === 'applied') add(box, h('div', { class: 'note' }, 'Made. Approve sends the reply.'));
    if (st === 'failed') add(box, h('div', { class: 'note bad' }, 'The change could not be made (see the notes) and nothing was sent. Make it by hand or ask Kryten, or Reject.'));
    return box;
  }

  function replyEditForm(r) {
    var text = h('textarea', { class: 'f', id: 'rb', rows: 16, maxlength: 3000 }, str(r.body));
    var why = h('input', { class: 'f', id: 'rw', maxlength: 300 });
    return h('form', { onsubmit: function (e) {
      e.preventDefault();
      if (text.value.trim().length < 10) { toast('The reply is empty', true); return; }
      act('reply', r.reply_id, 'edit', { body: text.value, reason: why.value }, 'Sent (edited)');
    } },
    h('p', { class: 'meta' }, 'To ' + str(r.to) + '. It is sent exactly as it stands' + (str(r.type) === 'change' && (changeOf(r).changes || []).length && str(r.change_status) !== 'applied' ? ', once the change above is made.' : '.')),
    h('label', { class: 'f', for: 'rb' }, 'Reply'), text,
    h('label', { class: 'f', for: 'rw' }, 'Why did you change it? (optional, kept in the Reply feedback tab, never sent)'), why,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Send edited reply')));
  }

  // What to say (1 Nov): an optional brief on every draft; Holly writes the reply afresh
  // from it (a redraft whose instruction says so), and the new draft replaces this one.
  function whatToSay(r) {
    var id = 'wts-' + str(r.reply_id).replace(/[^A-Za-z0-9-]/g, '');
    var box = h('textarea', { class: 'f', id: id, rows: 2, maxlength: 450, placeholder: 'Optional: what should the reply say? e.g. Thank her, say the hall is free on the 14th and ask her to confirm the time.' });
    var btn = h('button', { class: 'btn', type: 'submit' }, 'Write it this way');
    return h('form', { class: 'wts', onsubmit: function (e) {
      e.preventDefault();
      if (box.value.trim().length < 5) { toast('Say what the reply should say first', true); return; }
      btn.disabled = true;
      act('reply', r.reply_id, 'redraft', { reason: 'Write the reply afresh, saying: ' + box.value.trim() }, 'Holly is rewriting it');
    } }, h('label', { class: 'f', for: id }, 'What to say'), box, h('div', { class: 'actions' }, btn));
  }

  function redraftForm(r) {
    var text = h('textarea', { class: 'f', id: 'rr', rows: 5, maxlength: 500, required: true });
    return h('form', { onsubmit: function (e) {
      e.preventDefault();
      if (text.value.trim().length < 3) { toast('Say what Holly should change', true); return; }
      act('reply', r.reply_id, 'redraft', { reason: text.value }, 'Redraft requested');
    } },
    h('label', { class: 'f', for: 'rr' }, 'What should Holly change? (required; kept in the Reply feedback tab, never sent)'), text,
    h('p', { class: 'meta' }, 'Holly writes a new draft from their email, the old draft and this. The new draft appears here in a minute or so.'),
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Redraft')));
  }

  function rejectForm(r) {
    var why = h('input', { class: 'f', id: 'rj', maxlength: 300 });
    return h('form', { onsubmit: function (e) { e.preventDefault(); act('reply', r.reply_id, 'reject', { reason: why.value }, 'Rejected'); } },
      h('p', null, 'Nothing is sent to ' + str(r.to) + '.'),
      h('label', { class: 'f', for: 'rj' }, 'Why? (optional, kept in the Reply feedback tab, never sent)'), why,
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'submit' }, 'Reject reply')));
  }

  /* ----------------------------------------------------------------- owed -- */

  function owedList(d, embedded) {
    if (!Array.isArray(d.owed)) return embedded ? [] : [errorNote(d.owed, 'Replies')];
    var list = d.owed.filter(function (o) { return !S.done['reply:' + o.holding.reply_id]; });
    if (!list.length) return embedded ? [] : [h('p', { class: 'empty' }, 'Nobody is still owed a reply.')];
    var els = embedded ? [] : [h('p', { class: 'meta' }, 'Emails that had a holding reply over 48 hours ago and no real reply since.')];
    list.forEach(function (o) {
      var hd = o.holding;
      var dr = o.draft;
      els.push(h('div', { class: 'card' },
        h('h2', null, str(hd.subject) || '(no subject)'),
        h('div', { class: 'meta' }, 'From ' + str(hd.to) + ' · holding reply sent ' + when(hd.sent_at)),
        h('div', { class: 'badges' }, dr
          ? h('span', { class: dr.status === 'awaiting' ? 'badge warn' : 'badge' }, dr.status === 'awaiting' ? 'Draft waiting for you' : 'Last draft: ' + str(dr.status))
          : h('span', { class: 'badge' }, 'No draft')),
        h('div', { class: 'actions' },
          dr && dr.status === 'awaiting' ? h('button', { class: 'btn primary', onclick: function () {
            S.view = 'replies'; S.sel.reply = dr.reply_id; render(); window.scrollTo(0, 0);
          } }, 'Open draft') : null,
          h('button', { class: 'btn', onclick: function () {
            if (window.confirm('Close this email, no reply needed? Nothing is sent; any draft still waiting is closed.')) act('reply', hd.reply_id, 'close', null, 'Closed');
          } }, 'Close, no reply needed'),
          sheetLink('Replies', hd._row))));
    });
    return els;
  }

  /* --------------------------------------------------------------- photos -- */

  function consent(r) { return PHOTO_CONSENT.indexOf(lower(r.people)) >= 0; }

  // Where a published photo is on the site (_pages from the state, pages in a copies
  // group): one link per page, to the live page in a new tab. null = not known.
  function onSite(pages) {
    if (!Array.isArray(pages)) return h('div', { class: 'onsite meta' }, 'On the website (pages unknown)');
    var ok = pages.filter(function (p) { return /^https:[/][/]/.test(str(p.url)); });
    if (!ok.length) return h('div', { class: 'onsite meta' }, 'On the website (not used on any page)');
    var links = [];
    ok.forEach(function (p, i) {
      if (i) links.push(' · ');
      links.push(h('a', { href: p.url, target: '_blank', rel: 'noopener', onclick: function (e) { e.stopPropagation(); } }, str(p.label)));
    });
    return h('div', { class: 'onsite meta' }, 'On the website: ', links);
  }

  // Yes or no in a box over the page (over an overlay too), with the photo's page links
  // (or, for several photos, list: nodes naming each with its links).
  function ask(message, pages, yes, list) {
    return new Promise(function (resolve) {
      var box;
      var esc = function (e) { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      var done = function (v) { box.remove(); document.removeEventListener('keydown', esc, true); resolve(v); };
      var no = h('button', { class: 'btn', onclick: function () { done(false); } }, 'Cancel');
      box = h('div', { class: 'ask', role: 'alertdialog', 'aria-modal': 'true' },
        h('div', { class: 'box' }, h('p', { class: 'msg' }, message), list || onSite(pages),
          h('div', { class: 'actions' }, h('button', { class: 'btn danger', onclick: function () { done(true); } }, yes), no)));
      document.addEventListener('keydown', esc, true);
      document.body.appendChild(box);
      no.focus();
    });
  }

  // The Photos menu: S.pf '' = waiting for a decision; PAST = organisers' images whose
  // event is over; BIN = the To delete folder; else a folder path under Lenches Photos
  // ("Rous Lench / Churches"), matched against the Photos tab's path, subfolders included.
  // A photo whose file is in To delete shows only there (the run leaves its path as it was).
  var PAST = ':past';
  var BIN = ':bin';
  function inFolder(r, path) { var p = str(r.path); return p === path || p.indexOf(path + ' / ') === 0; }
  function photoFolders(d) { return Array.isArray(d.photoFolders) ? d.photoFolders : []; }
  function binFiles(d) { return Array.isArray(d && d.toDelete) ? d.toDelete : []; }
  function binOf(id) { return binFiles(S.data).find(function (b) { return b.id === id; }) || null; }
  function isRejectedFolder(f) { return f.names.some(function (n) { return lower(n) === 'rejected'; }); }
  // An organiser's image whose event's last day (end date, else date) is before today (UK).
  function pastEvent(d, r) { var e = r._organiser && str(r._organiser.end); return Boolean(e && str(d.today) && e < str(d.today)); }
  function liveRows(d) { return d.photos.rows.filter(function (r) { return !binOf(r.drive_id); }); }
  function photoRows(d) {
    var rows = liveRows(d);
    if (!S.pf) return rows.filter(function (r) { return r._waiting && !S.done['photo:' + r.drive_id]; });
    if (S.pf === PAST) {
      return rows.filter(function (r) { return pastEvent(d, r); }).slice().sort(function (a, b) {
        return str(a._organiser.end).localeCompare(str(b._organiser.end)) || str(a.filename).localeCompare(str(b.filename));
      });
    }
    return rows.filter(function (r) { return inFolder(r, S.pf); }).slice().sort(function (a, b) {
      return str(a.path).localeCompare(str(b.path)) || str(a.filename).localeCompare(str(b.filename));
    });
  }
  function pickFolder(path, key) {
    S.pf = path; S.sel.photo = null; S.picked = {};
    render(); window.scrollTo(0, 0);
    if (key) { var el = findKey(document.querySelector('nav .tree'), key); if (el) el.focus(); }
  }

  /* ------------------------------------------------------ photo folders -- */

  // The Photos folder menu (desktop sidebar) and the Move to… list come only from the live
  // Drive folders in the state (photoFolders), never from names in code, so a folder made
  // in Drive appears after Reload. Which folders are open is kept in this browser; if that
  // can't be read, all start collapsed.
  var OPEN_KEY = 'lenches-admin-open-folders';
  function loadOpen() {
    try {
      var v = JSON.parse(window.localStorage.getItem(OPEN_KEY) || '[]');
      var o = {};
      if (Array.isArray(v)) v.forEach(function (id) { if (typeof id === 'string') o[id] = true; });
      return o;
    } catch (e) { return {}; }
  }
  function saveOpen() {
    try { window.localStorage.setItem(OPEN_KEY, JSON.stringify(Object.keys(S.openF))); } catch (e) { /* kept for this visit only */ }
  }
  S.openF = loadOpen();

  // { root, list, byId, kids (parent id -> folders), byPath (path -> id; '' if two share it) }
  function folderModel(d) {
    var root = str(d.photosRoot);
    var list = photoFolders(d).map(function (f) {
      return { id: f.id, parent: f.parent, names: f.names, path: f.names.join(' / '), name: f.names[f.names.length - 1], level: f.names.length };
    });
    var byId = Object.create(null);
    var byPath = Object.create(null);
    var kids = Object.create(null);
    list.forEach(function (f) { byId[f.id] = f; byPath[f.path] = f.path in byPath ? '' : f.id; });
    list.forEach(function (f) {
      if (!byId[f.parent]) f.parent = (f.level > 1 && byPath[f.names.slice(0, -1).join(' / ')]) || root;
      (kids[f.parent] = kids[f.parent] || []).push(f);
    });
    return { root: root, list: list, byId: byId, byPath: byPath, kids: kids };
  }
  // The Drive folder a photo is in, from its Photos-tab path ('' = not known: reload).
  function folderIdOf(m, r) { var p = str(r.path); return p ? (m.byPath[p] || '') : m.root; }
  function findKey(tree, key) {
    if (!tree) return null;
    return Array.prototype.find.call(tree.querySelectorAll('[role="treeitem"]'), function (x) { return x.getAttribute('data-key') === key; }) || null;
  }

  var hoverTimer = null;
  var hoverKey = '';
  function clearHover() { clearTimeout(hoverTimer); hoverTimer = null; hoverKey = ''; }

  // The folder tree. opts.move = the photos being moved (the Move to… list, any width,
  // large buttons; picking a folder calls opts.onPick); none = the sidebar menu, where
  // picking shows the folder and (desktop) every folder is a drop target.
  // Keyboard: Up/Down, Home/End, Right opens (or goes to the first subfolder), Left
  // closes (or goes to the parent), Enter or Space picks.
  function folderTree(d, opts) {
    var m = folderModel(d);
    var t = d.photos;
    var rows = t.error ? [] : liveRows(d);
    var count = function (path) { return t.error ? '' : rows.filter(function (r) { return inFolder(r, path); }).length; };
    var waiting = t.error ? '' : rows.filter(function (r) { return r._waiting && !S.done['photo:' + r.drive_id]; }).length;
    var past = t.error ? '' : rows.filter(function (r) { return pastEvent(d, r); }).length;
    var binN = d.toDelete && d.toDelete.error ? '!' : binFiles(d).length;
    var focusKey = '';
    var tree = h('div', { class: 'tree', role: 'tree', 'aria-label': opts.move ? 'Folders to move to' : 'Photo folders', onkeydown: keys });
    var filter = h('input', {
      class: 'f ffilter', type: 'search', placeholder: 'Filter folders', 'aria-label': 'Filter folders', value: S.ff, 'data-nofocus': true,
      oninput: function () { S.ff = filter.value; draw(); },
      onkeydown: function (e) { if (e.key === 'ArrowDown') { e.preventDefault(); var x = tree.querySelector('[role="treeitem"]'); if (x) x.focus(); } }
    });
    var tools = h('div', { class: 'ftools' }, filter, h('div', { class: 'fbtns' },
      h('button', { class: 'btn link', type: 'button', onclick: function () {
        m.list.forEach(function (f) { if (m.kids[f.id]) S.openF[f.id] = true; });
        saveOpen(); draw();
      } }, 'Expand all'),
      h('button', { class: 'btn link', type: 'button', onclick: function () { S.openF = {}; saveOpen(); draw(); } }, 'Collapse all')));

    // Folders shown: all under open folders; with a filter, those whose path matches and
    // the folders above them (opened).
    function visible() {
      var q = lower(S.ff);
      var hit = Object.create(null);
      if (q) {
        m.list.forEach(function (f) {
          if (lower(f.path).indexOf(q) < 0) return;
          for (var x = f; x; x = m.byId[x.parent]) hit[x.id] = true;
        });
      }
      var out = [];
      var walk = function (parent) {
        (m.kids[parent] || []).forEach(function (f) {
          if (q && !hit[f.id]) return;
          out.push(f);
          if (q || S.openF[f.id]) walk(f.id);
        });
      };
      walk(m.root);
      return out;
    }

    // Already in this folder: every photo being moved (or dragged) is in it.
    var allIn = function (list, f) { return list.every(function (r) { return str(r.path) === f.path; }); };

    // The menu's own entries (no folder): Waiting, Past events, To delete.
    var SPECIAL = { waiting: ['', 'Waiting for a decision'], past: [PAST, "Organisers' images whose event is over"], bin: [BIN, 'Files waiting for you to empty in Drive'] };
    function item(key, f, label, n) {
      var level = f ? f.level : 1;
      var hasKids = Boolean(f && m.kids[f.id]);
      var open = hasKids && Boolean(S.ff || S.openF[f.id]);
      var here = Boolean(opts.move && f && allIn(opts.move, f));
      var rej = Boolean(f && isRejectedFolder(f));
      var sp = SPECIAL[key];
      var el = h('div', {
        role: 'treeitem', 'data-key': key, 'aria-level': String(level), tabindex: '-1',
        'aria-expanded': hasKids ? String(open) : null,
        'aria-current': !opts.move && S.pf === (f ? f.path : sp ? sp[0] : null) ? 'page' : null,
        'aria-disabled': here || (opts.move && rej) ? 'true' : null,
        class: 'fi' + (f && level === 1 ? ' top' : '') + (key === 'bin' ? ' bin' : ''),
        title: f ? f.path + (rej ? ' (rejected photos go to To delete now)' : '') : sp[1],
        style: 'padding-left:' + (4 + (level - 1) * 14) + 'px',
        onclick: function () { activate(key); }
      },
      h('span', { class: 'tw', 'aria-hidden': 'true', onclick: hasKids ? function (e) { e.stopPropagation(); toggle(key); } : null }, hasKids ? (open ? '▾' : '▸') : ''),
      h('span', { class: 'nm' }, label),
      here ? h('span', { class: 'here' }, 'already here') : null,
      n === '' ? null : h('span', { class: 'n' }, String(n)));
      if ((f || key === 'bin') && !opts.move && wide()) dropTarget(el, f, key);
      return el;
    }

    function draw() {
      clearHover();
      var els = opts.move ? [] : [item('waiting', null, 'Waiting', waiting), item('past', null, 'Past events', past)];
      visible().forEach(function (f) { els.push(item(f.id, f, f.name, count(f.path))); });
      if (!els.length) els.push(h('p', { class: 'meta' }, S.ff ? 'No folder matches.' : 'No folders.'));
      if (!S.ff || lower('To delete').indexOf(lower(S.ff)) >= 0) els.push(item('bin', null, 'To delete', opts.move ? '' : binN));
      tree.replaceChildren.apply(tree, els);
      var cur = findKey(tree, focusKey) || tree.querySelector('[aria-current]') || tree.querySelector('[role="treeitem"]');
      if (cur) cur.tabIndex = 0;
    }

    function toggle(key) {
      if (S.openF[key]) delete S.openF[key]; else S.openF[key] = true;
      saveOpen();
      focusKey = key;
      draw();
      var el = findKey(tree, key);
      if (el) el.focus();
    }

    function activate(key) {
      if (key === 'bin' && opts.move) { opts.onPick(null); return; }
      if (SPECIAL[key]) { pickFolder(SPECIAL[key][0], key); return; }
      var f = m.byId[key];
      if (!f) return;
      if (!opts.move) { pickFolder(f.path, key); return; }
      if (allIn(opts.move, f)) { toast('Already in ' + f.path); return; }
      if (isRejectedFolder(f)) { toast('Rejected photos go to To delete now: pick To delete (last in the list)', true); return; }
      opts.onPick(f);
    }

    function keys(e) {
      var items = Array.prototype.slice.call(tree.querySelectorAll('[role="treeitem"]'));
      var i = items.indexOf(document.activeElement);
      if (i < 0) return;
      var el = items[i];
      var key = el.getAttribute('data-key');
      var exp = el.getAttribute('aria-expanded');
      var go = function (j) {
        if (j < 0 || j >= items.length) return;
        items.forEach(function (x) { x.tabIndex = -1; });
        items[j].tabIndex = 0;
        items[j].focus();
        focusKey = items[j].getAttribute('data-key');
      };
      if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(items.length - 1);
      else if (e.key === 'ArrowRight') {
        if (exp === 'false') toggle(key);
        else if (exp === 'true') go(i + 1);
      } else if (e.key === 'ArrowLeft') {
        if (exp === 'true' && !S.ff) toggle(key);
        else {
          var lv = Number(el.getAttribute('aria-level'));
          for (var j = i - 1; j >= 0; j -= 1) if (Number(items[j].getAttribute('aria-level')) < lv) { go(j); break; }
        }
      } else if (e.key === 'Enter' || e.key === ' ') activate(key);
      else return;
      e.preventDefault();
    }

    // Desktop: drop photos on a folder. Not on the folder they are all already in (To
    // delete is never listed; it keeps its own Compare copies flow). A closed folder
    // opens after a second's hover, so its subfolders can be reached.
    // To delete takes any photo (always with a confirm); a Rejected folder takes none.
    function dropTarget(el, f, key) {
      var over = function (e) {
        if (!S.drag) return;
        if (!f) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('drop'); return; }
        if (isRejectedFolder(f)) { el.classList.add('nodrop'); e.dataTransfer.dropEffect = 'none'; return; }
        if (m.kids[f.id] && !S.openF[f.id] && !S.ff && hoverKey !== key) {
          clearHover();
          hoverKey = key;
          hoverTimer = setTimeout(function () { S.openF[f.id] = true; saveOpen(); draw(); }, 1000);
        }
        if (allIn(S.drag, f)) { el.classList.add('nodrop'); e.dataTransfer.dropEffect = 'none'; return; }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        el.classList.add('drop');
      };
      el.addEventListener('dragenter', over);
      el.addEventListener('dragover', over);
      el.addEventListener('dragleave', function (e) {
        // Moving onto the name or count inside it is not leaving it.
        var b = el.getBoundingClientRect();
        if (e.clientX > b.left && e.clientX < b.right && e.clientY > b.top && e.clientY < b.bottom) return;
        el.classList.remove('drop', 'nodrop');
        if (hoverKey === key) clearHover();
      });
      el.addEventListener('drop', function (e) {
        e.preventDefault();
        el.classList.remove('drop', 'nodrop');
        clearHover();
        var list = S.drag;
        S.drag = null;
        if (list && !f) binRows(list);
        else if (list && !isRejectedFolder(f) && !allIn(list, f)) moveRows(list, f);
      });
    }

    draw();
    return h('div', { class: opts.move ? 'folders move-tree' : 'folders' }, tools, tree);
  }

  /* ------------------------------------------------- moving photos about -- */

  function pickedRows() {
    var t = S.data.photos;
    return t.error ? [] : t.rows.filter(function (r) { return S.picked[r.drive_id]; });
  }
  function nPhotos(n) { return n === 1 ? '1 photo' : n + ' photos'; }
  function relPath(folder) { return str(folder).replace(/^Lenches Photos( \/ )?/, ''); }
  function moveError(res) {
    return res.status === 409 && res.json.currentPath ? 'moved in Drive since you loaded the page (now in ' + res.json.currentPath + ')' : bad(res);
  }

  // Tick box on a photo in the list: picks it for a multi-photo drag or Move to….
  function pickBox(r) {
    return h('label', { class: 'pick', title: 'Select', onclick: function (e) { e.stopPropagation(); } },
      h('input', { type: 'checkbox', checked: S.picked[r.drive_id], 'aria-label': 'Select ' + str(r.filename), onchange: function (e) {
        if (e.target.checked) S.picked[r.drive_id] = true; else delete S.picked[r.drive_id];
        fillPickBar(document.getElementById('pickbar'));
      } }));
  }

  // The multi-select bar above the list (hidden while nothing is ticked).
  function fillPickBar(bar) {
    if (!bar) return;
    var picked = pickedRows();
    bar.hidden = !picked.length;
    if (!picked.length) { bar.replaceChildren(); return; }
    var view = S.viewRows || [];
    bar.replaceChildren.apply(bar, [
      h('b', null, picked.length + ' selected'),
      wide() ? h('span', { class: 'meta' }, 'Drag one onto a folder to move them all') : null,
      h('span', { class: 'spacer' }),
      view.length > picked.length ? h('button', { class: 'btn link', onclick: function () {
        view.forEach(function (r) { S.picked[r.drive_id] = true; }); render();
      } }, 'Select all ' + view.length) : null,
      h('button', { class: 'btn primary', onclick: function () { moveTo(pickedRows()); } }, 'Move to…'),
      h('button', { class: 'btn', onclick: function () { S.picked = {}; render(); } }, 'Clear')].filter(Boolean));
  }

  // Desktop: a list entry can be dragged onto a folder; if it is ticked, every ticked photo goes.
  function dragSource(el, r) {
    el.draggable = true;
    el.addEventListener('dragstart', function (e) {
      var list = S.picked[r.drive_id] ? pickedRows() : [r];
      S.drag = list;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', list.map(function (x) { return str(x.filename); }).join('\n'));
      var ghost = h('div', { class: 'ghost' }, list.length === 1 ? str(r.filename) : nPhotos(list.length));
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, 12, 12);
      setTimeout(function () { ghost.remove(); }, 0);
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', function () {
      S.drag = null;
      clearHover();
      el.classList.remove('dragging');
      document.querySelectorAll('.tree .drop, .tree .nodrop').forEach(function (x) { x.classList.remove('drop', 'nodrop'); });
    });
  }

  // Phone (and the multi-select bar): the same folders as large buttons, full screen.
  function moveTo(list) {
    if (!list.length) return;
    var names = list.map(function (r) { return str(r.filename); });
    overlay('Move to…', h('div', null,
      h('p', { class: 'meta' }, list.length === 1 ? 'Moving ' + names[0] + '. Pick a folder.'
        : 'Moving ' + nPhotos(list.length) + ': ' + names.slice(0, 5).join(', ') + (names.length > 5 ? ' and ' + (names.length - 5) + ' more' : '') + '. Pick a folder.'),
      folderTree(S.data, { move: list, onPick: function (f) { closeOverlay(); if (f) moveRows(list, f); else binRows(list); } })));
  }

  // A published photo changes its village/subject on the site: confirm first, naming each
  // one with its page links.
  function confirmPublished(list, pub, dest) {
    var off = dest.names.some(function (n) { return lower(n) === 'rejected' || str(n).charAt(0) === '_'; });
    var one = list.length === 1;
    var msg = (one ? str(pub[0].filename) + ' is ON THE WEBSITE.'
      : pub.length + ' of these ' + list.length + ' photos ' + (pub.length === 1 ? 'is' : 'are') + ' ON THE WEBSITE.') +
      '\n\nMoving to ' + dest.path + ': this changes ' + (pub.length === 1 ? 'its' : 'their') + ' village/subject on the website.' +
      (off ? ' In a Rejected folder or a folder starting with _ ' + (pub.length === 1 ? 'it comes' : 'they come') + ' off the site on the next daily photos run, and pages using ' + (pub.length === 1 ? 'it lose the picture.' : 'them lose the pictures.') : '') +
      '\n\nYou can Undo straight after.\n\n' + (one ? 'Move it?' : 'Move all ' + list.length + '?');
    var names = pub.map(function (r) { return h('div', { class: 'pubrow' }, h('b', null, str(r.filename)), onSite(r._pages)); });
    return ask(msg, null, 'Move', h('div', { class: 'publist' }, names));
  }

  // Move photos one by one with the stale-checked move (each carries the folder the page
  // loaded). One failure doesn't stop the rest; failures are listed. Then Undo for 8 seconds.
  async function moveRows(list, dest) {
    if (S.busy) { toast('Wait for the last move to finish', true); return; }
    var m = folderModel(S.data);
    var todo = list.filter(function (r) { return str(r.path) !== dest.path; });
    if (!todo.length) { toast('Already in ' + dest.path); return; }
    var pub = todo.filter(function (r) { return str(r.published_at); });
    if (pub.length && !(await confirmPublished(todo, pub, dest))) return;
    S.busy = true;
    var moved = [];
    var failed = [];
    try {
      for (var i = 0; i < todo.length; i += 1) {
        var r = todo[i];
        if (todo.length > 1) toast('Moving ' + (i + 1) + ' of ' + todo.length + '…');
        var from = folderIdOf(m, r);
        if (!from) { failed.push({ r: r, error: 'its folder is not in the list (press Reload)' }); continue; }
        var res = await fileOp({ op: 'move', id: r.drive_id, expectedParent: from, to: dest.id });
        if (res.ok) {
          moved.push({ r: r, from: from });
          r.path = relPath(res.json.folder);
          delete S.files[r.drive_id];
          delete S.picked[r.drive_id];
        } else failed.push({ r: r, error: moveError(res) });
      }
    } finally { S.busy = false; }
    render();
    var text = moved.length
      ? 'Moved ' + (moved.length === 1 ? moved[0].r.filename : nPhotos(moved.length)) + ' to ' + dest.path + '. Village and subject follow on the next photos run.'
      : 'Nothing moved.';
    undoBox(text, failed, moved.length ? function () { undoMoves(moved, dest); } : null);
  }

  async function undoMoves(moved, dest) {
    if (S.busy) { toast('Wait for the last move to finish', true); return; }
    S.busy = true;
    var back = 0;
    var failed = [];
    try {
      for (var i = 0; i < moved.length; i += 1) {
        var x = moved[i];
        var res = await fileOp({ op: 'move', id: x.r.drive_id, expectedParent: dest.id, to: x.from });
        if (res.ok) { x.r.path = relPath(res.json.folder); delete S.files[x.r.drive_id]; back += 1; }
        else failed.push({ r: x.r, error: moveError(res) });
      }
    } finally { S.busy = false; }
    render();
    undoBox(back ? 'Moved ' + nPhotos(back) + ' back.' : 'Nothing moved back.', failed, null);
  }

  // The result of a move, bottom of the screen: Undo for 8 seconds. Failures stay listed
  // until closed.
  var undoTimer = null;
  function undoBox(text, failed, onUndo) {
    var old = document.querySelector('.undo');
    if (old) old.remove();
    var t = document.querySelector('.toast');
    if (t) t.remove();
    clearTimeout(undoTimer);
    var box;
    var close = function () { clearTimeout(undoTimer); box.remove(); };
    var undo = onUndo ? h('button', { class: 'btn primary', onclick: function () { close(); onUndo(); } }, 'Undo') : null;
    box = h('div', { class: 'undo' + (failed.length ? ' bad' : ''), role: 'status' },
      h('div', { class: 'msg' }, text,
        failed.length ? [h('div', null, 'Not moved (' + failed.length + '):'),
          h('ul', null, failed.map(function (x) { return h('li', null, str(x.r.filename) + ': ' + x.error); }))] : null),
      h('div', { class: 'actions' }, undo, h('button', { class: 'btn', onclick: close }, 'Close')));
    document.body.appendChild(box);
    undoTimer = setTimeout(function () {
      if (!failed.length) box.remove();
      else if (undo) undo.remove();
    }, 8000);
  }

  /* ------------------------------------------------------------ To delete -- */

  function rowOf(id) { var t = S.data.photos; return t.error ? null : t.rows.find(function (r) { return r.drive_id === id; }) || null; }
  function nowIso() { return new Date().toISOString().replace(/[.][0-9]+Z$/, 'Z'); }

  // After a move into To delete: the file shows there at once (as the Worker records it).
  function binned(r, from, binId) {
    var list = binFiles(S.data);
    if (!Array.isArray(S.data.toDelete)) S.data.toDelete = list;
    if (!binOf(r.drive_id)) {
      list.unshift({ id: r.drive_id, name: str(r.filename), folderId: binId, inside: '', from: { id: from, path: str(r.path), source: 'recorded' },
        movedAt: nowIso(), movedBy: 'panel', prevStatus: str(r.status) || 'new' });
    }
    r.status = 'rejected';
    r._waiting = false;
    delete S.picked[r.drive_id];
    delete S.files[r.drive_id];
  }

  // What a move to To delete does to a photo on the website (the daily photos run's rule).
  var BIN_SITE = 'Moving it to To delete takes it off the site on the next daily photos run (early morning): its picture files are removed, the site is rebuilt and pages using it lose the picture. Until that run nothing changes on the site. Restore (or Undo) puts it back where it was; if the run has already taken it down, the next run after the restore puts it back at the same web address.';

  // Into To delete, always with a confirm; marked rejected. reject = the Reject button.
  // Each move is stale-checked (status and folder the page loaded); one failure doesn't stop
  // the rest. Then Undo (Restore) for 8 seconds.
  async function binRows(list, reject) {
    if (S.busy) { toast('Wait for the last move to finish', true); return; }
    var m = folderModel(S.data);
    var todo = list.filter(function (r) { return !binOf(r.drive_id); });
    if (!todo.length) { toast('Already in To delete'); return; }
    var pub = todo.filter(function (r) { return str(r.published_at); });
    var one = todo.length === 1;
    var what = one ? str(todo[0].filename) : nPhotos(todo.length);
    var msg = (reject ? 'Reject ' + what + '? ' : 'Move ' + what + ' to To delete? ') +
      (one ? 'It goes' : 'They go') + ' into the To delete folder in Lenches Photos and ' + (one ? 'is' : 'are') + ' marked rejected. Nothing is deleted: you empty To delete yourself in Drive.';
    if (pub.length) {
      msg += '\n\n' + (one ? 'It is' : pub.length + ' of them ' + (pub.length === 1 ? 'is' : 'are')) + ' ON THE WEBSITE. ' + BIN_SITE;
    }
    var yes = await ask(msg, null, reject ? 'Reject' : 'Move to To delete',
      pub.length ? h('div', { class: 'publist' }, pub.map(function (r) { return h('div', { class: 'pubrow' }, h('b', null, str(r.filename)), onSite(r._pages)); })) : h('div'));
    if (!yes) return;
    S.busy = true;
    var moved = [];
    var failed = [];
    try {
      for (var i = 0; i < todo.length; i += 1) {
        var r = todo[i];
        if (todo.length > 1) toast('Moving ' + (i + 1) + ' of ' + todo.length + '…');
        var from = folderIdOf(m, r);
        if (!from) { failed.push({ r: r, error: 'its folder is not in the list (press Reload)' }); continue; }
        var res = await fileOp({ op: 'discard', id: r.drive_id, expected: r.status === undefined ? '' : r.status, expectedParent: from, confirmPublished: Boolean(str(r.published_at)) });
        if (res.ok) { binned(r, from, res.json.folderId); moved.push(r); }
        else failed.push({ r: r, error: moveError(res) });
      }
    } finally { S.busy = false; }
    render();
    var text = moved.length ? (reject ? 'Rejected ' : 'Moved ') + (moved.length === 1 ? moved[0].filename : nPhotos(moved.length)) + (reject ? ': moved to To delete.' : ' to To delete.') +
      (moved.some(function (r) { return str(r.published_at); }) ? ' The daily photos run takes it off the site.' : '') : 'Nothing moved.';
    undoBox(text, failed, moved.length ? function () { restoreFiles(moved.map(function (r) { return binOf(r.drive_id); }).filter(Boolean)); } : null);
  }

  // Back out of To delete to where each came from (Restore, or Undo of a move in).
  async function restoreFiles(list) {
    if (S.busy) { toast('Wait for the last move to finish', true); return; }
    S.busy = true;
    var back = [];
    var failed = [];
    try {
      for (var i = 0; i < list.length; i += 1) {
        var b = list[i];
        var res = await fileOp({ op: 'restore', id: b.id, expectedParent: b.folderId });
        var r = rowOf(b.id);
        if (res.ok) {
          S.data.toDelete = binFiles(S.data).filter(function (x) { return x.id !== b.id; });
          if (r) {
            r.path = relPath(res.json.folder);
            r.status = res.json.status;
            r._waiting = ['', 'new'].indexOf(lower(r.status)) >= 0;
            delete S.files[r.drive_id];
          }
          back.push(res.json.message);
        } else failed.push({ r: { filename: b.name }, error: moveError(res) });
      }
    } finally { S.busy = false; }
    render();
    undoBox(back.length === 1 ? back[0] : back.length ? 'Restored ' + nPhotos(back.length) + '.' : 'Nothing restored.', failed, null);
  }

  function binView(d) {
    var els = [];
    if (!wide()) els.push(folderPicker(d));
    els.push(h('p', { class: 'meta' }, 'Files in the To delete folder in ', photosLink('Lenches Photos'),
      '. The panel never deletes anything: empty it yourself in Drive when you are sure. Restore puts a file back where it came from.'));
    if (d.toDelete && d.toDelete.error) { els.push(errorNote(d.toDelete, 'To delete')); return { els: els }; }
    els.push(h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: tidyView }, 'One-off tidy: old Rejected folders…')));
    var list = binFiles(d);
    if (!list.length) els.push(h('p', { class: 'empty' }, 'To delete is empty.'));
    var sel = wide() ? pickSelected('bin', list, 'id') : null;
    list.forEach(function (b) {
      els.push(entry('bin', b.id, function () { return binSummary(b); }, function () { return binCard(b); }, b));
    });
    return { els: els, selected: sel ? function () { return binCard(sel); } : null };
  }

  function binFacts(b) {
    var r = rowOf(b.id);
    var from = b.from && !b.from.error
      ? 'From: ' + (b.from.path || 'Lenches Photos (top level)') + (b.from.source === 'sheet' ? ' (from the Photos tab)' : '')
      : 'From: not known' + (b.from && b.from.error ? ' (' + b.from.error + ')' : '');
    var moved = b.movedAt ? 'Moved ' + (b.movedBy === 'run' ? 'on or before ' + day(b.movedAt) + ' (noticed by the photos run)' : when(b.movedAt)) : 'Moved: when not known (moved in Drive)';
    return { r: r, lines: [from, moved, b.inside ? 'In To delete / ' + b.inside : ''].filter(Boolean) };
  }

  function binWarning(b, r) {
    if (r && str(r.published_at)) {
      return h('div', { class: 'note bad' }, 'Still ON THE WEBSITE: the next daily photos run takes it off, and pages using it lose the picture. Restore it before then and nothing changes.', onSite(r._pages));
    }
    if (lower(b.prevStatus) === 'approved') {
      return h('div', { class: 'note warn' }, 'It was approved before the move. Restore sets it back to approved, and the next photos run puts it back on the site at the same web address.');
    }
    return null;
  }

  function binSummary(b) {
    var f = binFacts(b);
    return [h('h2', null, str(b.name)), f.lines.map(function (l) { return h('div', { class: 'meta' }, l); }),
      f.r && str(f.r.published_at) ? h('div', { class: 'badges' }, h('span', { class: 'badge bad' }, 'On the website')) : null];
  }

  function binCard(b) {
    var f = binFacts(b);
    var src = '/admin/img/drive/' + encodeURIComponent(b.id);
    var why = !f.r ? 'No Photos row for this file: move it in Drive' : b.from && b.from.error ? b.from.error : '';
    return h('div', { class: 'card photo bin' },
      h('a', { href: src + '?size=1600', target: '_blank', rel: 'noopener' }, h('img', { src: src + '?size=600', alt: str(b.name), loading: 'lazy' })),
      h('h2', null, str(b.name)),
      f.lines.map(function (l) { return h('div', { class: 'meta' }, l); }),
      binWarning(b, f.r),
      why ? h('div', { class: 'note warn' }, 'Restore is not possible here: ' + why) : null,
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', disabled: why ? true : null, title: why || null, onclick: function () { restoreFiles([b]); } }, 'Restore'),
        f.r && str(f.r.drive_link) ? h('a', { class: 'btn link', href: str(f.r.drive_link), target: '_blank', rel: 'noopener' }, 'Open in Drive') : null,
        f.r ? sheetLink('Photos', f.r._row) : null));
  }

  // The one-off tidy: everything still in a Rejected folder, or marked rejected outside To
  // delete, listed first; nothing moves until you say yes. Safe to run again (it then finds
  // nothing, or only what was rejected the old way since).
  function tidyView() {
    var box = h('div', null, h('p', { class: 'meta' }, 'Looking in Lenches Photos…'));
    overlay('One-off tidy', box);
    api('/admin/api/photo-tidy').then(function (res) {
      if (!res.ok) { box.replaceChildren(h('div', { class: 'note bad' }, 'Could not list: ' + bad(res))); return; }
      var list = res.json.files;
      if (!list.length) { box.replaceChildren(h('p', null, 'Nothing to tidy: no file is in a Rejected folder, and every rejected photo is already in To delete.')); return; }
      var movable = list.filter(function (f) { return f.hasRow; });
      box.replaceChildren(
        h('p', null, list.length + ' file' + (list.length === 1 ? '' : 's') + ' found. Nothing has moved yet. Check the list, then move ' + (movable.length === list.length ? 'them' : 'the ' + movable.length + ' with a Photos row') + ' into To delete.'),
        h('table', { class: 'h' }, h('thead', null, h('tr', null, h('th', null, 'File'), h('th', null, 'Where'), h('th', null, 'Why'))),
          h('tbody', null, list.map(function (f) {
            return h('tr', null, h('td', null, str(f.name), f.published ? h('div', { class: 'badge bad' }, 'On the website') : null),
              h('td', null, f.path || 'Lenches Photos (top level)'),
              h('td', null, f.reason + (f.hasRow ? '' : ' · no Photos row: move it in Drive')));
          }))),
        h('div', { class: 'actions' }, movable.length ? h('button', { class: 'btn danger', onclick: function () { tidyMove(movable, box); } }, 'Move these ' + movable.length + ' to To delete') : null));
    });
  }

  async function tidyMove(list, box) {
    var pub = list.filter(function (f) { return f.published; });
    if (!(await ask('Move ' + nPhotos(list.length) + ' into To delete and mark ' + (list.length === 1 ? 'it' : 'them') + ' rejected? Nothing is deleted.' +
      (pub.length ? '\n\n' + pub.length + ' of them ' + (pub.length === 1 ? 'is' : 'are') + ' ON THE WEBSITE. ' + BIN_SITE : ''), null, 'Move to To delete', h('div')))) return;
    var done = 0;
    var failed = [];
    for (var i = 0; i < list.length; i += 1) {
      var f = list[i];
      box.replaceChildren(h('p', { class: 'meta' }, 'Moving ' + (i + 1) + ' of ' + list.length + '…'));
      var res = await fileOp({ op: 'discard', id: f.id, expected: f.status, expectedParent: f.folderId, confirmPublished: f.published });
      if (res.ok) done += 1; else failed.push(str(f.name) + ': ' + moveError(res));
    }
    box.replaceChildren(h('p', null, 'Moved ' + nPhotos(done) + ' to To delete.'), failed.length ? h('ul', null, failed.map(function (x) { return h('li', null, x); })) : null,
      h('p', { class: 'meta' }, 'Reloading…'));
    await load(true);
  }

  // Phone: a dropdown above the list.
  function folderPicker(d) {
    return h('select', { class: 'f', 'aria-label': 'Photo folder', onchange: function (e) { pickFolder(e.target.value); } },
      h('option', { value: '', selected: S.pf === '' ? true : null }, 'Waiting for a decision'),
      h('option', { value: PAST, selected: S.pf === PAST ? true : null }, 'Past events'),
      photoFolders(d).map(function (f) {
        var p = f.names.join(' / ');
        return h('option', { value: p, selected: S.pf === p ? true : null }, p);
      }),
      h('option', { value: BIN, selected: S.pf === BIN ? true : null }, 'To delete'));
  }

  function photosList(d) {
    var t = d.photos;
    if (t.error) return { els: [errorNote(t, 'Photos')] };
    if (S.pf === BIN) return binView(d);
    var rows = photoRows(d);
    var els = [];
    if (!wide()) els.push(folderPicker(d));
    if (d.photoFolders && d.photoFolders.error) els.push(errorNote(d.photoFolders, 'Drive folders'));
    els.push(h('p', { class: 'meta' }, S.pf === PAST
      ? "Organisers' images (from the Image fetch tab) whose event ended before today. Nothing moves by itself: move them to To delete here when you are ready."
      : S.pf
        ? 'Every photo in ' + S.pf + ', whatever its status. A move shows here at once, or after the next photos run if made in Drive.'
        : 'Approved photos are published by the daily photos run (early morning).'));
    if (S.pf === PAST && rows.length) {
      els.push(h('div', { class: 'toolbar' }, h('button', { class: 'btn danger', onclick: function () { binRows(photoRows(S.data)); } },
        'Move all ' + rows.length + ' shown to To delete')));
    }
    if (!rows.length) els.push(h('p', { class: 'empty' }, S.pf === PAST ? 'No past events with organisers\' images.' : S.pf ? 'No photos in this folder.' : 'No photos waiting.'));
    S.viewRows = rows;
    var bar = h('div', { class: 'pickbar', id: 'pickbar', role: 'region', 'aria-label': 'Selected photos' });
    fillPickBar(bar);
    els.push(bar);
    var sel = wide() ? pickSelected('photo', rows, 'drive_id') : null;
    rows.forEach(function (r) {
      var el = entry('photo', r.drive_id, function () { return [pickBox(r), photoSummary(r)]; }, function () { return photoCard(r, false); }, r);
      if (wide()) dragSource(el, r);
      els.push(el);
    });
    return { els: els, selected: sel ? function () { return photoCard(sel, true); } : null };
  }

  function photoBadges(r) {
    var b = [];
    var st = lower(r.status);
    if (!r._waiting) b.push(h('span', { class: st === 'approved' ? 'badge info' : 'badge' }, st ? st.charAt(0).toUpperCase() + st.slice(1) : 'New'));
    if (str(r.published_at)) b.push(h('span', { class: 'badge info' }, 'On the website'));
    if (r._organiser) b.push(h('span', { class: 'badge info' }, "Organiser's image"));
    if (consent(r)) b.push(h('span', { class: 'badge bad' }, (lower(r.people) === 'children' ? 'Children' : lower(r.people) === 'unknown' ? 'People: not checked' : 'Identifiable people') + (truthy(r.people_ok) ? ' · OK given' : '')));
    if (str(r.duplicate_of)) b.push(h('span', { class: 'badge warn' }, 'Possible duplicate'));
    return h('div', { class: 'badges' }, b);
  }

  function photoSummary(r) {
    return [h('h2', { class: 'fname', title: str(r.filename) }, str(r.filename)), h('div', { class: 'meta' }, [str(r.village), str(r.subject)].filter(Boolean).join(' · ')), photoBadges(r),
      str(r.published_at) ? onSite(r._pages) : null];
  }

  function photoCard(r, inDetail) {
    var src = '/admin/img/drive/' + encodeURIComponent(r.drive_id);
    var c = h('div', { class: 'card photo' }, inDetail ? null : pickBox(r),
      h('a', { href: src + '?size=1600', target: '_blank', rel: 'noopener' }, h('img', { src: src + '?size=600', alt: str(r.alt_text) || str(r.filename), loading: 'lazy' })),
      photoSummary(r));
    if (str(r.path)) add(c, h('div', { class: 'meta' }, 'In Lenches Photos / ' + str(r.path)));
    if (r._organiser) add(c, h('div', { class: 'meta' }, 'For: ' + str(r._organiser.event) + (str(r._organiser.source_page) ? ' · from ' + str(r._organiser.source_page) : '') +
      (pastEvent(S.data, r) ? ' · event over (' + day(r._organiser.end) + ')' : '')));
    if (str(r.credit)) add(c, h('div', { class: 'meta' }, 'Credit: ' + str(r.credit)));
    add(c, photoText(r));
    if (consent(r)) add(c, peopleTick('Photos', r.drive_id, r, 'Tick only if everyone shown is happy to appear (for children, their parents).'));
    var tid = 'tg-' + r.drive_id;
    var target = h('input', { class: 'f', id: tid, value: str(r.target), placeholder: 'e.g. home, church-lench' });
    add(c, h('form', { class: 'small', onsubmit: async function (e) {
      e.preventDefault();
      var res = await edit('Photos', r.drive_id, 'target', r.target, target.value);
      if (res.ok) { r.target = res.value; toast('Target saved'); }
      else { toast(res.status === 409 ? 'Changed in the Sheet (now "' + res.current + '"). Not saved.' : res.error, true); if (res.current !== undefined) r.target = res.current; }
      render();
    } }, h('label', { class: 'f', for: tid }, 'Target (where it is used)'),
    h('div', { class: 'toolbar' }, h('div', { class: 'spacer' }, target), h('button', { class: 'btn', type: 'submit' }, 'Save'))));
    var blocked = consent(r) && !truthy(r.people_ok);
    var decide = function (action, value, text) {
      act('photo', r.drive_id, action, { expected: r.status }, text).then(function (ok) {
        if (ok) { r.status = value; r._waiting = false; render(); }
      });
    };
    // Reject = into To delete, marked rejected (the same move as Move to To delete).
    add(c, h('div', { class: 'actions' },
      h('button', { class: 'btn primary', disabled: blocked, title: blocked ? 'Tick "People OK" first' : null, onclick: function () {
        decide('approve', 'approved', 'Approved');
      } }, 'Approve'),
      h('button', { class: 'btn danger', onclick: function () { binRows([r], true); } }, 'Reject'),
      h('button', { class: 'btn', onclick: function () { binRows([r]); } }, 'Move to To delete'),
      str(r.duplicate_of) ? h('button', { class: 'btn', onclick: function () { overlay('Possible duplicates', copiesView(r)); } }, 'Compare copies') : null,
      wide() ? null : h('button', { class: 'btn', onclick: function () { moveTo([r]); } }, 'Move to…'),
      str(r.drive_link) ? h('a', { class: 'btn link', href: str(r.drive_link), target: '_blank', rel: 'noopener' }, 'Open in Drive') : null,
      sheetLink('Photos', r._row)));
    add(c, fileBox(r, inDetail));
    return c;
  }

  // The run's drafts, editable: the description (a note for the editor) and the alt text
  // (read out on the website). Each field is stale-checked on its own.
  function photoText(r) {
    var did = 'de-' + r.drive_id;
    var aid = 'al-' + r.drive_id;
    var desc = h('textarea', { class: 'f', id: did, rows: 3, maxlength: 300 }, str(r.description));
    var alt = h('input', { class: 'f', id: aid, maxlength: 125, value: str(r.alt_text) });
    return h('form', { class: 'small', onsubmit: async function (e) {
      e.preventDefault();
      var changed = [['description', desc], ['alt_text', alt]].filter(function (x) { return x[1].value.trim() !== str(r[x[0]]); });
      if (!changed.length) { toast('No changes to save'); return; }
      for (var i = 0; i < changed.length; i += 1) {
        var name = changed[i][0];
        var res = await edit('Photos', r.drive_id, name, r[name] === undefined ? '' : r[name], changed[i][1].value);
        if (!res.ok) {
          toast(res.status === 409 && res.current !== undefined ? name + ' was changed in the Sheet (now "' + res.current + '"). Not saved.' : name + ': ' + res.error, true);
          if (res.current !== undefined) r[name] = res.current;
          render();
          return;
        }
        r[name] = res.value;
      }
      toast('Saved');
      render();
    } },
    h('label', { class: 'f', for: did }, 'Description (a note for you, not shown on the site)'), desc,
    h('label', { class: 'f', for: aid }, 'Alt text (read out on the website to people using screen readers; up to 125 characters)'), alt,
    h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'submit' }, 'Save text')));
  }

  /* ---------------------------------------------------------- photo files -- */

  function fileOp(body) { return api('/admin/api/photo-file', body); }
  function bad(res) { return res.json.error || ('HTTP ' + res.status); }

  // Rename, move and new folder, in the card itself. The file's live Drive name and folder
  // load when the section opens (open already in the desktop detail) and are kept in
  // S.files until a change, so the stale checks use Drive's own values.
  function fileBox(r, inDetail) {
    var id = r.drive_id;
    var inner = h('div', null);
    var started = false;
    var fill = async function () {
      started = true;
      if (!S.files[id]) {
        inner.replaceChildren(h('p', { class: 'meta' }, 'Loading from Drive…'));
        var res = await api('/admin/api/photo-file?id=' + encodeURIComponent(id));
        if (!res.ok) { inner.replaceChildren(h('div', { class: 'note bad' }, 'Could not load: ' + bad(res))); return; }
        S.files[id] = res.json;
      }
      inner.replaceChildren.apply(inner, fileParts(r, S.files[id].file, S.files[id].folders));
    };
    var det = h('details', { class: 'filebox', open: inDetail || S.open[id] ? true : null, ontoggle: function () {
      if (!inDetail) S.open[id] = det.open;
      if (det.open && !started) fill();
    } }, h('summary', null, 'Rename or move'), inner);
    if (det.open) fill();
    return det;
  }

  function splitExt(name) {
    var m = String(name).match(/^(.+?)(\.[A-Za-z0-9]{1,5})$/);
    return m ? { stem: m[1], ext: m[2] } : { stem: String(name), ext: '' };
  }

  function folderSelect(id, folders, current) {
    return h('select', { class: 'f', id: id }, folders.map(function (f) {
      return h('option', { value: f.id, selected: f.id === current ? true : null }, f.path);
    }));
  }

  // Folders are made in Google Drive itself, never by the panel, so they belong to Jon.
  function photosLink(text) {
    var id = str(S.data && S.data.photosRoot);
    return id ? h('a', { href: 'https://drive.google.com/drive/folders/' + encodeURIComponent(id), target: '_blank', rel: 'noopener' }, text) : text;
  }
  function newFolderNote() {
    return h('p', { class: 'meta' }, 'Need a new folder? Make it in Google Drive so it belongs to you: open ',
      photosLink('Lenches Photos'), ', go into the village (or General) folder, click New, then New folder. Press Reload here and it appears in the list.');
  }

  // After any change: drop the cached Drive state and redraw (the section reloads).
  function changed(r) { delete S.files[r.drive_id]; render(); }

  function fileParts(r, file, folders) {
    var out = [h('p', { class: 'meta' }, file.name + ' · in ' + file.folder)];
    if (file.toDelete) {
      out.push(h('div', { class: 'note warn' }, 'This file is in To delete. To use it again, Restore it from To delete (last in the Photos menu).'));
      return out;
    }

    var parts = splitExt(file.name);
    var nid = 'fn-' + r.drive_id;
    // "Will be saved as": the name after the clash check (core-N if the name is in use
    // anywhere under Lenches Photos), fetched as you type; checked again on Save.
    var willBe = h('p', { class: 'meta', 'aria-live': 'polite' });
    var shown = '';
    var seq = 0;
    var timer = null;
    var preview = function () {
      clearTimeout(timer);
      shown = '';
      willBe.textContent = '';
      if (!nameIn.value.trim() || nameIn.value.trim() === parts.stem) return;
      var mine = ++seq;
      timer = setTimeout(async function () {
        var res = await api('/admin/api/photo-name?id=' + encodeURIComponent(r.drive_id) + '&name=' + encodeURIComponent(nameIn.value));
        if (mine !== seq) return;
        if (!res.ok) { willBe.textContent = bad(res); return; }
        shown = res.json.name;
        willBe.textContent = 'Will be saved as ' + shown + (res.json.numbered ? ' (' + res.json.wanted + ' is already in use)' : '');
      }, 400);
    };
    // Pre-filled only with the photos run's suggestion for a name that doesn't describe
    // the picture (Photos tab suggested_name; '-' = the name is fine); else empty.
    var sugg = str(r.suggested_name).trim();
    if (sugg === '-' || str(r.filename) !== file.name || sugg.toLowerCase() === parts.stem.toLowerCase()) sugg = '';
    var nameIn = h('input', { class: 'f', id: nid, value: sugg, maxlength: 120, placeholder: 'Type a new name', oninput: preview });
    if (sugg) preview();
    out.push(h('form', { onsubmit: async function (e) {
      e.preventDefault();
      seq += 1;
      clearTimeout(timer);
      if (!nameIn.value.trim()) { toast('Type a new name first', true); return; }
      var res = await fileOp({ op: 'rename', id: r.drive_id, expected: file.name, name: nameIn.value });
      if (res.ok) {
        r.filename = res.json.name;
        r.suggested_name = '-';
        toast('Renamed to ' + res.json.name + (shown && shown !== res.json.name ? ' (' + shown + ' was taken meanwhile)'
          : !shown && res.json.numbered ? ' (' + res.json.wanted + ' is already in use)' : ''));
        changed(r);
      }
      else { toast(res.status === 409 && res.json.current ? 'Renamed in Drive since you loaded it (now "' + res.json.current + '"). Not changed.' : bad(res), true); if (res.status === 409) changed(r); }
    } },
    h('label', { class: 'f', for: nid }, 'New name' + (parts.ext ? ' (' + parts.ext + ' is kept)' : '')),
    h('div', { class: 'toolbar' }, h('div', { class: 'spacer' }, nameIn), h('button', { class: 'btn', type: 'submit' }, 'Rename')),
    sugg ? h('p', { class: 'meta' }, 'Suggested from the picture, as the current name doesn\'t describe it. Check or change it, then press Rename.') : null,
    willBe,
    h('p', { class: 'meta' }, file.published
      ? 'It stays at the same web address: the site keeps the name it was first published under.'
      : 'Characters such as / \\ : * ? " < > | are dropped.')));

    var mid = 'fm-' + r.drive_id;
    var dest = folderSelect(mid, folders, file.folderId);
    out.push(h('form', { onsubmit: async function (e) {
      e.preventDefault();
      if (dest.value === file.folderId) { toast('It is already in that folder'); return; }
      var to = folders.find(function (f) { return f.id === dest.value; });
      if (file.published && !(await ask(file.name + ' is ON THE WEBSITE.\n\nMoving it to ' + to.path + ' changes the village and subject it is shown under on the site. In a Rejected folder or a folder starting with _ it comes off the site on the next daily photos run, and pages using it lose the picture. To undo, move it back: before that run nothing changes; after it, if it came off the site, also click Approve and the next run puts it back at the same web address.\n\nMove it?', r._pages, 'Move'))) return;
      var res = await fileOp({ op: 'move', id: r.drive_id, expectedParent: file.folderId, to: dest.value });
      if (res.ok) {
        r.path = res.json.folder.replace(/^Lenches Photos( \/ )?/, '');
        toast('Moved to ' + res.json.folder + '. Village and subject in the Photos tab follow on the next photos run.');
        changed(r);
      } else { toast(res.status === 409 && res.json.currentPath ? 'Moved in Drive since you loaded it (now in ' + res.json.currentPath + '). Not changed.' : bad(res), true); if (res.status === 409) changed(r); }
    } },
    h('label', { class: 'f', for: mid }, 'Move to folder (village or General, then subject)'),
    h('div', { class: 'toolbar' }, h('div', { class: 'spacer' }, dest), h('button', { class: 'btn', type: 'submit' }, 'Move'))));

    out.push(newFolderNote());
    return out;
  }

  function bytes(n) {
    if (!n) return '';
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';
  }

  // Every copy in the group side by side, with Keep this one / Move to To delete.
  function copiesView(r) {
    var box = h('div', null, h('p', { class: 'meta' }, 'Loading copies…'));
    var show = async function () {
      var res = await api('/admin/api/photo-group?id=' + encodeURIComponent(r.drive_id));
      if (!res.ok) { box.replaceChildren(h('div', { class: 'note bad' }, 'Could not load: ' + bad(res))); return; }
      var list = res.json.members;
      var els = [h('p', { class: 'meta' }, list.length > 1
        ? ['Copies that look the same (same picture, perhaps resized). "To delete" is a folder directly in ', photosLink('Lenches Photos'),
          ': nothing is binned, you empty it yourself in Drive. If it is not there yet, make it in Drive first (New, then New folder, named To delete).']
        : 'No other copy found: the copy it was flagged against may have been removed or edited since.')];
      els.push(h('div', { class: 'copies' }, list.map(function (m) { return copyCard(m, list, show); })));
      box.replaceChildren.apply(box, els);
    };
    show();
    return box;
  }

  function copyCard(m, list, again) {
    var src = '/admin/img/drive/' + encodeURIComponent(m.drive_id);
    var facts = [
      m.missing ? (m.refused || 'Not found in Drive') : 'In ' + m.folder,
      m.width && m.height ? m.width + ' × ' + m.height : '',
      bytes(m.size),
      m.created ? 'Added ' + when(m.created) : ''
    ].filter(Boolean);
    var live = !m.missing && !m.toDelete;
    var c = h('div', { class: 'card' },
      live ? h('a', { href: src + '?size=1600', target: '_blank', rel: 'noopener' }, h('img', { src: src + '?size=400', alt: m.name || m.filename, loading: 'lazy' })) : null,
      h('h3', null, m.name || m.filename),
      h('div', { class: 'meta' }, facts.join(' · ')),
      h('div', { class: 'badges' },
        h('span', { class: 'badge' }, 'Status: ' + (m.status || 'new')),
        m.published ? h('span', { class: 'badge bad' }, 'On the website') : h('span', { class: 'badge' }, 'Not published'),
        m.toDelete ? h('span', { class: 'badge warn' }, 'In To delete') : null),
      m.published ? onSite(m.pages) : null);
    if (live) {
      add(c, h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: function () { keepOne(m, list, again); } }, 'Keep this one'),
        h('button', { class: 'btn danger', onclick: async function () {
          if (!window.confirm('Move ' + (m.name || m.filename) + ' to To delete and mark it rejected?')) return;
          if (await discard(m)) again();
        } }, 'Move to To delete')));
    }
    return c;
  }

  // One copy to To delete. A copy on the website needs a second, explicit yes.
  async function discard(m) {
    var name = m.name || m.filename;
    var body = { op: 'discard', id: m.drive_id, expected: m.status, expectedParent: m.folderId };
    if (m.published) {
      if (!(await ask(name + ' is ON THE WEBSITE. Moving it takes it off the site on the next photos run, and any page that names it loses the picture.\n\nTake it down and move it to To delete?', m.pages, 'Take down and move'))) return false;
      body.confirmPublished = true;
    }
    var res = await fileOp(body);
    if (res.ok) {
      var r = rowOf(m.drive_id);
      if (r) binned(r, m.folderId, res.json.folderId);
      toast(res.json.message);
      return true;
    }
    toast(name + ': ' + bad(res), true);
    return false;
  }

  async function keepOne(keep, list, again) {
    var others = list.filter(function (m) { return m.drive_id !== keep.drive_id && !m.missing && !m.toDelete; });
    if (!others.length) { toast('No other copies to move'); return; }
    if (!window.confirm('Keep ' + (keep.name || keep.filename) + ' and move these to To delete (marked rejected)?\n\n' +
      others.map(function (m) { return '• ' + (m.name || m.filename) + ' (' + m.folder + ')' + (m.published ? ' – ON THE WEBSITE' : ''); }).join('\n'))) return;
    for (var i = 0; i < others.length; i += 1) await discard(others[i]);
    again();
    render();
  }

  /* ---------------------------------------------------------- suggestions -- */

  // Local trades / Where to eat suggestions (Listing suggestions tab), confirmed by the
  // suggester, waiting for Jon (admin/suggestions.mjs). Approve, Edit (Save and approve) and
  // Reject all go through decide() (sug_ok / sug_no); the suggester's address never reaches
  // this page.
  var SG_FIELDS = {
    trades: [['name', 'Name'], ['trade', 'Trade (section)'], ['what', 'What they do'], ['covers', 'Covers'], ['base', 'Base'],
      ['contact', 'Contact name'], ['phone', 'Phone'], ['phone2', 'Second phone'], ['email', 'Email'], ['other', 'Other way to contact']],
    eat: [['name', 'Name'], ['area', 'Area (section)'], ['where', 'Where'], ['type', 'Type'], ['food', 'Food'], ['phone', 'Phone'], ['note', 'Note']]
  };
  var SG_TAGS = [['garden', 'Garden'], ['children', 'Good for children'], ['dogs', 'Dogs welcome']];

  function sgRows(d) {
    if (!d.listingSuggestions || d.listingSuggestions.error) return [];
    return d.listingSuggestions.rows.filter(function (r) { return !S.done['suggestion:' + r.id]; })
      .sort(function (a, b) { return str(a.confirmed_at).localeCompare(str(b.confirmed_at)); });
  }

  function suggestionsView(d) {
    var t = d.listingSuggestions;
    if (!t || t.error) return [errorNote(t || { error: 'not loaded' }, 'Listing suggestions')];
    var rows = sgRows(d);
    var els = [h('h2', { class: 'section' }, 'Waiting (' + rows.length + ')')];
    if (!rows.length) els.push(h('p', { class: 'empty' }, 'Nothing waiting.'));
    rows.forEach(function (r) { els.push(sgCard(r)); });
    return els;
  }

  // The entry as it would go on the page, one fact per line.
  function sgFacts(kind, e) {
    var out = [];
    (SG_FIELDS[kind] || []).forEach(function (f) { if (f[0] !== 'name' && str(e[f[0]])) out.push([f[1], str(e[f[0]])]); });
    if (e.website && e.website.url) out.push(['Website', e.website.text + ' (' + e.website.url + ')']);
    var tags = SG_TAGS.filter(function (t) { return e[t[0]] === true; }).map(function (t) { return t[1]; });
    if (tags.length) out.push(['Tags', tags.join(', ')]);
    return out;
  }

  function sgCard(r) {
    var e = r._draft || {};
    var c = h('div', { class: 'card sg-card' },
      h('div', { class: 'meta' }, 'Suggestion · ' + str(r._label) + (str(r.confirmed_at) ? ' · confirmed ' + when2(r.confirmed_at) : '')),
      h('h2', null, str(r.name) || '(no name)'),
      h('dl', { class: 'sg-said' },
        h('dt', null, r.kind === 'eat' ? 'Type' : 'Trade'), h('dd', null, str(r.trade)),
        h('dt', null, 'Phone or website'), h('dd', null, str(r.contact)),
        h('dt', null, 'Area or village'), h('dd', null, str(r.area) || '—')),
      str(r.why) ? h('div', { class: 'fbnotes' }, h('b', null, 'Why (only you see this)'), h('div', { class: 'fbtext' }, str(r.why))) : null,
      r._never ? h('div', { class: 'note warn' }, 'On the never-list, don\'t add: ' + r._never + '. Reject it.') : null,
      (r._similar || []).length ? h('div', { class: 'note warn' }, 'Already listed? Similar name: ' + r._similar.map(function (n) { return '"' + n + '"'; }).join(', ')) : null,
      h('div', { class: 'fbnotes' }, h('b', null, 'Approve adds'), h('dl', { class: 'sg-said' }, [h('dt', null, 'Name'), h('dd', null, str(e.name))].concat(
        sgFacts(r.kind, e).map(function (f) { return [h('dt', null, f[0]), h('dd', null, f[1])]; })))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: function () {
          if (window.confirm('Add ' + str(e.name) + ' to ' + str(r._label) + ' as shown? The site rebuilds in a few minutes.')) act('suggestion', r.id, 'approve', null, 'Approved');
        } }, 'Approve'),
        h('button', { class: 'btn', onclick: function () { overlay('Edit suggestion', sgEditForm(r)); } }, 'Edit'),
        h('button', { class: 'btn danger', onclick: function () { overlay('Reject suggestion', sgRejectForm(r)); } }, 'Reject'),
        sheetLink('Listing suggestions', r._row)));
    return c;
  }

  function sgEditForm(r) {
    var e = r._draft || {};
    var opts = (S.data.listingOptions || {})[r.kind] || [];
    var inputs = {};
    var rows = (SG_FIELDS[r.kind] || []).map(function (f) {
      var id = 'sg-' + f[0];
      var el;
      if (f[0] === 'trade' || f[0] === 'area') {
        var list = opts.slice();
        if (str(e[f[0]]) && list.indexOf(e[f[0]]) < 0) list.unshift(e[f[0]]);
        if (f[0] === 'trade') {
          el = h('input', { class: 'f', id: id, value: str(e[f[0]]), list: 'sg-trades', required: true });
          return [h('label', { class: 'f', for: id }, f[1] + ' (pick one, or type a new section)'), el,
            h('datalist', { id: 'sg-trades' }, list.map(function (o) { return h('option', { value: o }); })), (inputs[f[0]] = el, null)];
        }
        el = h('select', { class: 'f', id: id }, opts.map(function (o) { return h('option', { value: o, selected: o === e.area ? true : null }, o); }));
      } else {
        el = h('input', { class: 'f', id: id, value: str(e[f[0]]), maxlength: 300, required: ['name', 'type'].indexOf(f[0]) >= 0 ? true : null });
      }
      inputs[f[0]] = el;
      return [h('label', { class: 'f', for: id }, f[1]), el];
    });
    var w = e.website || {};
    var wText = h('input', { class: 'f', id: 'sg-wtext', value: str(w.text), maxlength: 80 });
    var wUrl = h('input', { class: 'f', id: 'sg-wurl', value: str(w.url), maxlength: 300, placeholder: 'https://' });
    var tags = r.kind === 'eat' ? SG_TAGS.map(function (t) {
      var cb = h('input', { type: 'checkbox', id: 'sg-' + t[0], checked: e[t[0]] === true ? true : null });
      inputs[t[0]] = cb;
      return h('label', { class: 'chk', for: 'sg-' + t[0] }, cb, ' ' + t[1]);
    }) : null;
    return h('form', { onsubmit: function (ev) {
      ev.preventDefault();
      var fields = {};
      Object.keys(inputs).forEach(function (k) { fields[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value; });
      if (str(wUrl.value)) fields.website = { text: wText.value, url: wUrl.value };
      act('suggestion', r.id, 'edit', { fields: fields }, 'Approved (edited)');
    } },
      h('p', null, 'This is the entry exactly as it will go on the ' + str(r._label) + ' page. Leave a box empty to leave that line out.'),
      rows,
      h('label', { class: 'f', for: 'sg-wtext' }, 'Website: text shown'), wText,
      h('label', { class: 'f', for: 'sg-wurl' }, 'Website: address'), wUrl,
      tags ? h('div', { class: 'sg-tags' }, h('p', { class: 'meta' }, 'Tick only when the place or a source says so.'), tags) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save and approve'),
        h('button', { class: 'btn', type: 'button', onclick: closeOverlay }, 'Cancel')));
  }

  function sgRejectForm(r) {
    var why = h('input', { class: 'f', id: 'sgr', maxlength: 300 });
    return h('form', { onsubmit: function (e) { e.preventDefault(); act('suggestion', r.id, 'reject', { reason: why.value }, 'Rejected'); } },
      h('p', null, 'Nothing goes on the page and nothing is sent to the person who suggested it. Their address is deleted.'),
      h('label', { class: 'f', for: 'sgr' }, 'Why? (optional, kept for you only)'), why,
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'submit' }, 'Reject')));
  }

  /* ------------------------------------------------------------- feedback -- */

  // Reader feedback (Feedback tab). _state comes from the server (admin/feedback.js):
  // waiting, postponed, approved (awaiting build), reply (a reply draft waiting).
  var FB_TYPES = { update: 'Suggested update', correction: 'Correction', other: 'Other feedback' };

  function fbRows(d, state) {
    if (!d.feedback || d.feedback.error) return [];
    return d.feedback.rows.filter(function (r) { return r._state === state && !S.done['feedback:' + r.id]; });
  }
  // Highest rating first (not rated yet last), then oldest first.
  function fbOrder(a, b) {
    var ra = Number(a.rating) || 0;
    var rb = Number(b.rating) || 0;
    return rb - ra || str(a.received).localeCompare(str(b.received));
  }
  function when2(s) { return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(str(s)) ? when(s) : str(s); }
  function postponedTo(r) { var m = lower(r.status).match(/^postponed until (\d{4}-\d{2}-\d{2})$/); return m ? m[1] : ''; }

  function feedbackView(d) {
    var t = d.feedback;
    if (!t || t.error) return [errorNote(t || { error: 'not loaded' }, 'Feedback')];
    var els = [h('p', { class: 'meta' }, 'From the "Suggest an update" form on every page. Claude rates suggestions and corrections at the next ingestion run (every two hours).')];
    var section = function (title, rows, empty) {
      els.push(h('h2', { class: 'section' }, title + ' (' + rows.length + ')'));
      if (!rows.length && empty) els.push(h('p', { class: 'empty' }, empty));
      rows.forEach(function (r) { els.push(fbCard(r)); });
    };
    section('Waiting', fbRows(d, 'waiting').sort(fbOrder), 'Nothing waiting.');
    var replies = fbRows(d, 'reply').sort(function (a, b) { return Number(fbTheyReplied(b)) - Number(fbTheyReplied(a)); });
    if (replies.length) section('Reply drafts', replies);
    section('Approved, awaiting build', fbRows(d, 'approved'), 'Nothing approved and waiting.');
    var later = fbRows(d, 'postponed').sort(function (a, b) { return postponedTo(a).localeCompare(postponedTo(b)); });
    if (later.length) {
      els.push(h('h2', { class: 'section' }, 'Postponed (' + later.length + ')'),
        h('button', { class: 'btn link', onclick: function () { S.fbLater = !S.fbLater; render(); } }, S.fbLater ? 'Hide postponed' : 'Show postponed'));
      if (S.fbLater) later.forEach(function (r) { els.push(fbCard(r)); });
    }
    var done = fbRows(d, 'done').sort(function (a, b) { return fbLast(b).localeCompare(fbLast(a)); });
    if (done.length) {
      els.push(h('h2', { class: 'section' }, 'History (' + done.length + ')'),
        h('button', { class: 'btn link', onclick: function () { S.fbHist = !S.fbHist; render(); } }, S.fbHist ? 'Hide history' : 'Show history'));
      if (S.fbHist) {
        var q = h('input', { class: 'f', type: 'search', placeholder: 'Search history', value: S.fbQ || '', 'aria-label': 'Search history',
          oninput: function () { S.fbQ = q.value; draw(); } });
        var box = h('div');
        var draw = function () {
          var words = lower(S.fbQ).split(/\s+/).filter(Boolean);
          var hits = done.filter(function (r) {
            var hay = lower([r.page_title, r.page_url, r.message, r.notes, r.conversation, r.reply_draft, r.status, r.type].join(' '));
            return words.every(function (w) { return hay.indexOf(w) >= 0; });
          });
          box.replaceChildren.apply(box, hits.length ? hits.map(fbCard) : [h('p', { class: 'empty' }, 'Nothing matches.')]);
        };
        draw();
        els.push(q, box);
      }
    }
    return els;
  }

  // Latest date on a row, for History's newest-first order.
  function fbLast(r) {
    return [r.received, r.decided, r.implemented, str(r.reply_sent).replace(/^skipped /, '')].map(str).sort().pop() || '';
  }
  // The conversation cell as [{ when, who, text }], oldest first.
  function fbConversation(r) {
    var c = str(r.conversation);
    if (!c) return [];
    return c.split(/\n\n(?=\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\] [A-Za-z]+:\n)/).map(function (block) {
      var m = block.match(/^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\] ([A-Za-z]+):\n([\s\S]*)$/);
      return m ? { when: m[1], who: m[2], text: m[3] } : { when: '', who: '', text: block };
    });
  }
  function fbTheyReplied(r) {
    var c = fbConversation(r);
    return r._state === 'reply' && c.length > 0 && c[c.length - 1].who === 'Reader';
  }

  function fbCard(r) {
    var b = [h('span', { class: 'badge' + (r.type === 'correction' ? ' warn' : '') }, FB_TYPES[r.type] || str(r.type) || 'Feedback')];
    if (str(r.rating)) b.push(h('span', { class: 'badge ' + (Number(r.rating) >= 4 ? 'ok' : Number(r.rating) <= 2 ? 'bad' : 'info') }, 'Rating ' + str(r.rating) + '/5'));
    else if (r.type !== 'other') b.push(h('span', { class: 'badge' }, 'Not rated yet'));
    if (postponedTo(r)) b.push(h('span', { class: 'badge' }, 'Postponed until ' + day(postponedTo(r))));
    if (r._state === 'reply' || r._state === 'done') b.push(h('span', { class: 'badge ' + (lower(r.status) === 'rejected' ? 'bad' : 'ok') }, lower(r.status) === 'rejected' ? 'Rejected' : lower(r.status) === 'implemented' ? 'Implemented' : str(r.status)));
    if (fbTheyReplied(r)) b.push(h('span', { class: 'badge warn' }, 'They replied'));
    if (str(r.email)) b.push(h('span', { class: 'badge info' }, 'Email given'));
    var page = /^https:[/][/]/.test(str(r.page_url))
      ? h('a', { href: r.page_url, target: '_blank', rel: 'noopener' }, str(r.page_title) || str(r.page_url)) : str(r.page_title) || 'page unknown';
    var c = h('div', { class: 'card' },
      h('h2', null, page),
      h('div', { class: 'meta' }, 'Received ' + when(r.received) + (str(r.email) ? ' · ' + str(r.email) : '')),
      h('div', { class: 'badges' }, b),
      h('div', { class: 'fbtext' }, str(r.message)));
    if (str(r.commentary)) add(c, h('div', { class: 'meta' }, h('b', null, 'Claude: '), str(r.commentary)));
    if (str(r.notes)) add(c, h('div', { class: 'fbnotes' }, h('b', null, 'Notes'), h('div', { class: 'fbtext' }, str(r.notes))));
    if (r._state === 'done') {
      var dates = [str(r.decided) ? 'Decided ' + when2(r.decided) : '', str(r.implemented) ? 'implemented ' + when2(r.implemented) : '',
        /^skipped /.test(str(r.reply_sent)) ? 'no reply sent' : str(r.reply_sent) ? 'reply sent ' + when2(r.reply_sent) : ''].filter(Boolean).join(' · ');
      if (dates) add(c, h('div', { class: 'meta' }, dates));
    }
    var conv = fbConversation(r);
    if (conv.length) {
      add(c, h('div', { class: 'fbnotes' }, h('b', null, 'Conversation'), conv.map(function (m) {
        return h('div', { class: 'fbmsg' }, h('div', { class: 'meta' }, (m.who === 'Reader' ? 'They wrote' : m.who === 'Holly' ? 'We sent' : m.who) + (m.when ? ' · ' + when2(m.when) : '')),
          h('div', { class: 'fbtext' }, m.text));
      })));
    } else if (r._state === 'done' && str(r.reply_sent) && !/^skipped /.test(str(r.reply_sent)) && str(r.reply_draft)) {
      add(c, h('div', { class: 'fbnotes' }, h('b', null, 'Reply sent'), h('div', { class: 'fbtext' }, str(r.reply_draft))));
    }
    if (r._state === 'reply') {
      add(c, h('div', { class: 'fbdraft' }, h('b', null, str(r.reply_draft) ? (fbTheyReplied(r) ? 'Holly\'s answer to ' : 'Reply draft to ') + str(r.email) : 'Drafting the reply…'),
        str(r.reply_draft) ? h('div', { class: 'fbtext' }, str(r.reply_draft)) : null));
    }
    add(c, h('div', { class: 'actions' }, fbActions(r), sheetLink('Feedback', r._row)));
    return c;
  }

  function fbActions(r) {
    var go = function (action, extra, done) { return act('feedback', r.id, action, extra, done); };
    var note = h('button', { class: 'btn', onclick: function () { overlay('Add note', fbNoteForm(r)); } }, 'Add note');
    if (r._state === 'waiting' || r._state === 'postponed') {
      return [
        h('button', { class: 'btn primary', onclick: function () { go('approve', null, 'Approved'); } }, 'Approve'),
        h('button', { class: 'btn danger', onclick: function () { overlay('Reject', fbRejectForm(r)); } }, 'Reject'),
        h('button', { class: 'btn', onclick: function () { overlay('Postpone', fbPostponeForm(r)); } }, 'Postpone'),
        note];
    }
    if (r._state === 'approved') {
      return [
        h('button', { class: 'btn primary', onclick: function () {
          var msg = str(r.email)
            ? 'Mark implemented?\n\nHolly drafts a reply to ' + str(r.email) + ' saying what changed, from your notes (add a note first if you have not). The draft waits here for Send, Edit or Skip.'
            : 'Mark implemented? No email was given, so no reply is drafted.';
          if (window.confirm(msg)) go('done', null, 'Implemented');
        } }, 'Mark implemented'),
        note];
    }
    if (r._state === 'reply') {
      var ready = Boolean(str(r.reply_draft));
      var conv = fbConversation(r).length > 0;
      return [
        h('button', { class: 'btn primary', disabled: !ready, onclick: function () {
          if (window.confirm('Send this reply to ' + str(r.email) + ' as it stands?')) go('send', null, 'Reply sent');
        } }, 'Send'),
        h('button', { class: 'btn', disabled: !ready, onclick: function () { overlay('Edit reply', fbEditForm(r)); } }, 'Edit'),
        h('button', { class: 'btn danger', onclick: function () {
          if (window.confirm((conv ? 'Close the conversation without replying?' : 'Skip the reply?') + ' Nothing is sent, and their email address is deleted.')) go('skip', null, conv ? 'Closed' : 'Reply skipped');
        } }, conv ? 'Close, no reply' : 'Skip'),
        note];
    }
    return [note];
  }

  function fbRejectForm(r) {
    var why = h('input', { class: 'f', id: 'fbr', maxlength: 300 });
    return h('form', { onsubmit: function (e) { e.preventDefault(); act('feedback', r.id, 'reject', { reason: why.value }, 'Rejected'); } },
      h('p', null, str(r.email)
        ? 'Holly drafts a short reply to ' + str(r.email) + ' saying we won’t be making this change. It waits under Reply drafts for Send, Edit or Skip; nothing is sent until then.'
        : 'No email was given, so no reply is drafted.'),
      str(r.email) ? [h('label', { class: 'f', for: 'fbr' }, 'Why? (optional; Holly uses it for the reply, never sent as written)'), why] : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'submit' }, 'Reject')));
  }

  function fbPostponeForm(r) {
    var tomorrow = new Date(Date.parse(str(S.data.today) + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
    var date = h('input', { class: 'f', id: 'fbd', type: 'date', min: tomorrow, required: true });
    return h('form', { onsubmit: function (e) {
      e.preventDefault();
      if (!date.value) { toast('Choose a date', true); return; }
      act('feedback', r.id, 'postpone', { date: date.value }, 'Postponed');
    } },
    h('p', { class: 'meta' }, 'Hidden from Waiting until this date, then it comes back.'),
    h('label', { class: 'f', for: 'fbd' }, 'Postpone until'), date,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Postpone')));
  }

  function fbNoteForm(r) {
    var text = h('textarea', { class: 'f', id: 'fbn', rows: 4, maxlength: 500, required: true });
    var busy = false;
    return h('form', { onsubmit: async function (e) {
      e.preventDefault();
      if (busy) return;
      if (text.value.trim().length < 2) { toast('Type a note first', true); return; }
      busy = true;
      var res = await api('/admin/api/feedback-note', { id: r.id, expected: str(r.notes) === '' ? '' : r.notes, note: text.value });
      busy = false;
      if (!res.ok) {
        toast(res.status === 409 ? 'The notes changed in the Sheet since you loaded the page. Nothing saved; reloaded.' : (res.json.error || ('HTTP ' + res.status)), true);
        if (res.status === 409) { closeOverlay(); load(true); }
        return;
      }
      r.notes = res.json.value;
      toast('Note added');
      closeOverlay();
      render();
    } },
    h('p', { class: 'meta' }, 'Added under the notes with today\'s date and time; earlier notes are kept. Holly uses the notes to say what changed when you mark it implemented. Never sent as written.'),
    h('label', { class: 'f', for: 'fbn' }, 'Note'), text,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add note')));
  }

  function fbEditForm(r) {
    var text = h('textarea', { class: 'f', id: 'fbe', rows: 14, maxlength: 3000 }, str(r.reply_draft));
    return h('form', { onsubmit: function (e) {
      e.preventDefault();
      if (text.value.trim().length < 10) { toast('The reply is empty', true); return; }
      act('feedback', r.id, 'edit', { body: text.value }, 'Reply sent (edited)');
    } },
    h('p', { class: 'meta' }, 'To ' + str(r.email) + ', from website@. It is sent exactly as it stands.'),
    h('label', { class: 'f', for: 'fbe' }, 'Reply'), text,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Send edited reply')));
  }

  /* ------------------------------------------------------------ contacts -- */

  // Contacts tab (scripts/contacts fills it daily; ignore rows never reach the page).
  // Loaded when the screen opens. Each Save is one stale-checked cell write; a profile
  // field also sets profile_source to "manual" so the daily run stops rewriting it.
  var C_FIELDS = [['name', 'Name'], ['organisation', 'Organisation'], ['village', 'Village'], ['role', 'Role'], ['profile', 'Profile']];
  // Same list as admin/contacts.js STATUSES; value -> label and a line for the dropdown.
  var C_STATUSES = [['contributor', 'Contributor', 'sends events, notices or photos'], ['lead', 'Lead', 'a potential contributor'],
    ['collaborator', 'Collaborator', 'helps run the site or newsletter'], ['official', 'Official', 'council, councillor, police'],
    ['organiser', 'Organiser', 'runs a club, group, hall or event'], ['business', 'Business', 'a local business or trade'],
    ['media', 'Media', 'newsletter, Facebook group, press'], ['other', 'Other', '']];
  var C_KNOWN = C_STATUSES.map(function (x) { return x[0]; }).concat(['ignore', '']);
  var C_LIMITS = { name: 120, organisation: 120, village: 60, role: 120, profile: 2000, notes: 5000 };

  async function loadContacts() {
    S.cLoading = true;
    var r = await api('/admin/api/contacts');
    S.cLoading = false;
    S.contacts = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'contacts') render();
  }

  function cDay(s) {
    var v = str(s);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    return new Date(v + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function plural(n, one, many) { var k = Number(n) || 0; return k + ' ' + (k === 1 ? one : many); }
  function cBadge(st) {
    var s = lower(st);
    var known = C_STATUSES.find(function (x) { return x[0] === s; });
    return h('span', { class: 'badge ' + (s === 'contributor' || s === 'collaborator' ? 'ok' : s === 'lead' ? 'info' : known || !s ? '' : 'warn') },
      known ? known[1] : str(st) || 'Not set');
  }
  // No email for a year (from today in the UK).
  function cQuiet(r) {
    var last = str(r.last_contact);
    var today = str(S.data && S.data.today);
    return /^\d{4}-\d{2}-\d{2}$/.test(last) && today && (Date.parse(today) - Date.parse(last)) / 864e5 > 365;
  }
  function cFind(email) {
    var t = S.contacts;
    if (!t || t.error) return null;
    return t.rows.find(function (r) { return r.email === email; }) || null;
  }

  function contactsView() {
    var t = S.contacts;
    if (!t) {
      if (!S.cLoading) loadContacts();
      return [h('p', { class: 'loading' }, 'Loading contacts…')];
    }
    if (t.error) return [errorNote(t, 'Contacts'), h('button', { class: 'btn', onclick: function () { S.contacts = null; render(); } }, 'Try again')];
    var open = S.contact ? cFind(S.contact) : null;
    if (open) return contactPage(open);
    S.contact = '';
    var cur = S.cTab === 'outreach' || S.cTab === 'orgs' ? S.cTab : 'list';
    var tab = function (key, label, reset) {
      return h('button', { class: 'btn' + (cur === key ? '' : ' link'), 'aria-pressed': cur === key ? 'true' : 'false',
        onclick: function () { S.cTab = key; if (reset) reset(); render(); } }, label);
    };
    var tabs = h('div', { class: 'actions' },
      tab('list', 'All contacts'),
      tab('outreach', 'Outreach', function () { S.outreach = null; }),
      tab('orgs', 'Organisations', function () { S.orgs = null; }));
    return [tabs].concat(cur === 'outreach' ? outreachView() : cur === 'orgs' ? orgsView() : contactList(t.rows));
  }

  /* ------------------------------------------------------- organisations -- */

  async function loadOrgs() {
    S.gLoading = true;
    var r = await api('/admin/api/orgs');
    S.gLoading = false;
    S.orgs = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'contacts') render();
  }

  // One next_check write (stale-checked against what the list loaded), then a fresh list.
  // confirm (Done): also records today as the day they confirmed their entry.
  async function gNext(e, value, what, confirm) {
    var body = { id: e.id, expected: e.next_check, value: value };
    if (confirm) { body.confirm = true; body.expected_confirmed = e.confirmed || ''; }
    var res = await api('/admin/api/orgnext', body);
    toast(res.ok ? what : (res.json.error || ('HTTP ' + res.status)), !res.ok);
    S.orgs = null;
    render();
  }

  async function gDraft(e, btn) {
    btn.disabled = true;
    btn.textContent = 'Requesting…';
    var res = await api('/admin/api/orgcheck', { id: e.id });
    toast(res.ok ? res.json.message : (res.json.error || ('HTTP ' + res.status)), !res.ok);
    if (res.ok) {
      watchDraft('check for ' + (e.name || e.id), '');
      // Shown on the card until the draft lands (the list still says due until then).
      S.gAsked = S.gAsked || {};
      S.gAsked[e.id] = { at: Date.now(), chase: e.state === 'chase' };
    }
    S.orgs = null;
    render();
  }

  // Other addresses (Org outreach other_emails): saved as typed, stale-checked.
  async function gEmails(e, value, btn) {
    btn.disabled = true;
    var res = await api('/admin/api/orgemails', { id: e.id, expected: e.other_emails, value: value });
    toast(res.ok ? 'Saved: other addresses for ' + e.name : (res.json.error || ('HTTP ' + res.status)), !res.ok);
    btn.disabled = false;
    if (res.ok) { S.orgs = null; render(); }
  }

  function orgEmails(e) {
    var n = e.other_emails ? e.other_emails.split(',').length : 0;
    var box = h('textarea', { class: 'f', rows: '2', 'aria-label': 'Other addresses for ' + e.name, placeholder: 'secretary@example.org, chair@example.org' }, e.other_emails);
    var save = h('button', { class: 'btn', onclick: function () { gEmails(e, box.value, save); } }, 'Save addresses');
    return h('details', { class: 'org-emails' },
      h('summary', null, 'Other addresses' + (n ? ' (' + n + ')' : '')),
      h('p', { class: 'meta' }, 'Anyone who writes for this group from another address, separated by commas. Mail from any of them counts as contact; Holly still writes only to the address above. Contacts whose organisation is "' + e.name + '" count too.'),
      box, h('div', { class: 'actions' }, save));
  }

  // A listing's address (Org outreach email): saved as typed, stale-checked.
  async function gListingEmail(e, value, btn) {
    btn.disabled = true;
    var res = await api('/admin/api/listingemail', { id: e.id, expected: e.email_cell, expected_source: e.email_source, value: value });
    toast(res.ok ? 'Saved: email for ' + e.name : (res.json.error || ('HTTP ' + res.status)), !res.ok);
    btn.disabled = false;
    if (res.ok) { S.orgs = null; render(); }
  }

  // Listings whose address isn't in the repo: the address Holly writes to, typed or found.
  function listingEmail(e) {
    var box = h('input', { class: 'f', type: 'email', 'aria-label': 'Email for ' + e.name, placeholder: 'name@example.co.uk', value: e.email_cell || '' });
    var save = h('button', { class: 'btn', onclick: function () { gListingEmail(e, box.value, save); } }, 'Save email');
    var src = e.email_source === 'website' ? 'found on their website' : e.email_source === 'panel' ? 'typed by you' : e.email_source;
    return h('details', { class: 'org-emails' },
      h('summary', null, e.email_cell ? 'Email (' + src + ')' : 'Add an email'),
      h('p', { class: 'meta' }, 'The address Holly writes to for this listing. Kept in the Sheet only, never shown on the site. Leave blank to clear it.'),
      box, h('div', { class: 'actions' }, save));
  }

  function orgRow(e, o) {
    var acts = [];
    var asked = S.gAsked && S.gAsked[e.id];
    if (asked && (e.state !== 'due' && e.state !== 'chase' || Date.now() - asked.at > 10 * 60 * 1000)) { delete S.gAsked[e.id]; asked = null; }
    if (asked) {
      var t = new Date(asked.at);
      acts.push(h('div', { class: 'note' }, (asked.chase ? 'Chaser' : 'Check') + ' requested at ' + t.getHours() + ':' + ('0' + t.getMinutes()).slice(-2)
        + '. Holly is drafting it: it appears under Replies in a minute or two for you to Approve.'));
    } else if ((e.state === 'due' || e.state === 'chase') && o.count < o.cap) {
      var draft = h('button', { class: 'btn', onclick: function () { gDraft(e, draft); } }, e.state === 'chase' ? 'Draft chaser' : 'Draft check');
      acts.push(draft);
    }
    if (e.state === 'held') {
      if (e.next_check) acts.push(h('button', { class: 'btn link', onclick: function () { gNext(e, '', 'Cleared: ' + e.name); } }, 'Clear'));
    } else if (e.state !== 'noemail' && e.state !== 'draft' && e.state !== 'regular') {
      acts.push(h('button', { class: 'btn link', onclick: function () { gNext(e, addMonths(o.today, 12), 'Done: ' + e.name + ' is next due in a year', true); } }, 'Done'));
      if (e.state === 'due') acts.push(h('button', { class: 'btn link', onclick: function () { gNext(e, addMonths(o.today, 3), 'Snoozed for 3 months'); } }, 'Snooze 3 months'));
      acts.push(h('button', { class: 'btn link', onclick: function () {
        if (window.confirm('Never check ' + e.name + '?\n\nThey drop off the organisation lists for good (Clear undoes it). Nothing else changes.')) gNext(e, 'never', 'Never: ' + e.name);
      } }, 'Never'));
    }
    return h('div', { class: 'card crow' },
      h('div', null,
        h('div', { class: 'crow-top' }, h('b', null, e.name), h('span', null, ' · '),
          h('a', { href: e.pageUrl, target: '_blank', rel: 'noopener' }, e.pageName)),
        h('div', { class: 'meta' }, [e.email, e.why].filter(Boolean).join(' · ').replace(/\d{4}-\d{2}-\d{2}/g, cDay)),
        h('div', { class: 'meta' }, e.shown.join(' · ')),
        e.addresses > 1 ? h('div', { class: 'meta' }, (e.addresses - 1) + ' other address' + (e.addresses > 2 ? 'es count' : ' counts') + ' as this group') : null,
        (e.domains || []).length ? h('div', { class: 'meta' }, 'Anyone @' + e.domains.join(', @') + ' counts as this group too') : null,
        acts.length ? h('div', { class: 'actions' }, acts) : null,
        e.listing && !e.shown.some(function (l) { return l === e.email; }) ? listingEmail(e) : null,
        e.state !== 'noemail' ? orgEmails(e) : null));
  }

  function orgsView() {
    var o = S.orgs;
    if (!o) {
      if (!S.gLoading) loadOrgs();
      return [h('p', { class: 'loading' }, 'Loading organisations…')];
    }
    if (o.error) return [errorNote(o, 'Organisations'), h('button', { class: 'btn', onclick: function () { S.orgs = null; render(); } }, 'Try again')];
    // Organisations or Listings (Local trades and Where to eat, 5 Nov): the same check, two lists.
    var kind = S.gKind === 'listings' ? 'listings' : 'orgs';
    var L = {};
    Object.keys(o.lists).forEach(function (k) {
      L[k] = o.lists[k].filter(function (e) { return kind === 'listings' ? !!e.listing : !e.listing; });
    });
    var kindTab = function (k, label) {
      return h('button', { class: 'btn' + (kind === k ? '' : ' link'), 'aria-pressed': kind === k ? 'true' : 'false', onclick: function () { S.gKind = k; render(); } }, label);
    };
    var section = function (title, hint, list) {
      return h('div', null, h('h2', { class: 'section' }, title + ' (' + list.length + ')'), h('p', { class: 'meta' }, hint),
        list.length ? list.map(function (e) { return orgRow(e, o); }) : h('p', { class: 'empty' }, 'None at the moment.'));
    };
    return [
      h('div', { class: 'actions' }, kindTab('orgs', 'Groups and services'), kindTab('listings', 'Commercial Listings')),
      kind === 'listings' ? h('p', { class: 'meta' }, 'Every Local trades and Where to eat entry. Holly tells them they are listed free, shows their entry and asks if they would like anything changed or added. Addresses come from the entry or their website (found by Kryten\'s address finder), or type one under Add an email.') : null,
      h('p', { class: 'meta' }, 'Once a year Holly asks each organisation to check its entry on the site. The draft appears under Replies for you to Approve, Edit, Redraft or Reject, and never goes by itself. '
        + o.count + ' of ' + o.cap + ' drafts used today. When someone replies, read it in Gmail, update the site if needed, then tap Done.'),
      o.count >= o.cap ? h('div', { class: 'note' }, 'Today\'s ' + o.cap + ' drafts are used: Draft check comes back tomorrow.') : null,
      section('Due a check', 'Not checked yet, or last checked a year ago.', L.due),
      section('Chaser due', 'Checked 3 weeks ago or more with no reply.', L.chase),
      section('Replied', 'They emailed after the check: read it in Gmail, then tap Done.', L.replied),
      section('Draft waiting', 'A check or chaser is waiting for your Approve.', L.draft),
      section('Waiting for a reply', 'Checked or chased in the last 3 weeks.', L.waiting.concat(L.chased)),
      section('No reply', 'Chased 3 weeks ago or more with no reply: taken as all fine until next year.', L.noreply),
      section('In regular contact', 'They emailed us in the last 3 months, so no check is needed (it lapses 3 months after their last email).', L.regular || []),
      section('Done, snoozed or never', 'Held back until the date shown, or for good.', L.held),
      section('No email', kind === 'listings' ? 'No address yet: add one if you find it, or check by phone or Facebook.' : 'No address to write to: check these by phone or on their website.', L.noemail)
    ];
  }

  /* ------------------------------------------------------------ outreach -- */

  async function loadOutreach() {
    S.oLoading = true;
    var r = await api('/admin/api/outreach');
    S.oLoading = false;
    S.outreach = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'contacts') render();
  }

  function addMonths(day, n) {
    var d = new Date(day + 'T12:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 10);
  }

  // One next_nudge write (stale-checked against what the list loaded), then a fresh list.
  async function oNext(e, value, what) {
    var res = await api('/admin/api/contact', { email: e.email, field: 'next_nudge', expected: e.next_nudge, value: value });
    if (res.ok) {
      var row = cFind(e.email);
      if (row) row.next_nudge = res.json.value;
      toast(what);
    } else {
      toast(cSaveError(res, 'Next nudge'), true);
    }
    S.outreach = null;
    render();
  }

  async function oDraft(e, btn) {
    btn.disabled = true;
    var res = await api('/admin/api/nudge', { email: e.email });
    toast(res.ok ? res.json.message : (res.json.error || ('HTTP ' + res.status)), !res.ok);
    if (res.ok) watchDraft('nudge to ' + (e.name || e.email), e.email);
    S.outreach = null;
    render();
  }

  function outreachRow(e, o) {
    var title = e.name || e.email;
    var draft = h('button', { class: 'btn', onclick: function () { oDraft(e, draft); } }, 'Draft nudge');
    var acts = e.held
      ? [e.next_nudge ? h('button', { class: 'btn link', onclick: function () { oNext(e, '', 'Cleared: ' + title + ' can be nudged again'); } }, 'Clear') : null]
      : [o.week < o.cap ? draft : null,
        o.hasNextNudge ? h('button', { class: 'btn link', onclick: function () { oNext(e, addMonths(o.today, 3), 'Snoozed for 3 months'); } }, 'Snooze 3 months') : null,
        o.hasNextNudge ? h('button', { class: 'btn link', onclick: function () {
          if (window.confirm('Never nudge ' + title + '?\n\nThey drop off the outreach lists for good (Clear undoes it). Nothing else changes.')) oNext(e, 'never', 'Never nudge: ' + title);
        } }, 'Never nudge') : null];
    return h('div', { class: 'card crow' },
      h('div', null,
        h('div', { class: 'crow-top' }, h('button', { class: 'btn link', onclick: function () { S.contact = e.email; render(); window.scrollTo(0, 0); } }, h('b', null, title)),
          e.organisation ? h('span', null, ' · ' + e.organisation) : null, h('span', { class: 'crow-badges' }, cBadge(e.status))),
        h('div', { class: 'meta' }, [e.why, e.held ? 'held back: ' + e.held : '', e.last_contact && e.kind !== 'quiet' ? 'last email ' + e.last_contact : '']
          .filter(Boolean).join(' · ').replace(/\d{4}-\d{2}-\d{2}/g, cDay)),
        h('div', { class: 'actions' }, acts)));
  }

  function outreachView() {
    var o = S.outreach;
    if (!o) {
      if (!S.oLoading) loadOutreach();
      return [h('p', { class: 'loading' }, 'Loading outreach…')];
    }
    if (o.error) return [errorNote(o, 'Outreach'), h('button', { class: 'btn', onclick: function () { S.outreach = null; render(); } }, 'Try again')];
    var section = function (title, hint, list) {
      return h('div', null, h('h2', { class: 'section' }, title + ' (' + list.length + ')'), h('p', { class: 'meta' }, hint),
        list.length ? list.map(function (e) { return outreachRow(e, o); }) : h('p', { class: 'empty' }, 'Nobody at the moment.'));
    };
    return [
      h('p', { class: 'meta' }, 'Holly drafts the email; it appears under Replies for you to Approve, Edit, Redraft or Reject, and never goes by itself. '
        + o.week + ' of ' + o.cap + ' drafts used this week.'),
      o.week >= o.cap ? h('div', { class: 'note' }, 'This week\'s ' + o.cap + ' drafts are used: Draft nudge comes back as the week moves on.') : null,
      o.hasNextNudge ? null : h('div', { class: 'note bad' }, 'Snooze and Never nudge need a next_nudge column at the end of the Contacts tab (column P).'),
      section('Seasonal due', 'Sent something around this time last year, nothing yet this year.', o.seasonal),
      section('Gone quiet', 'Contributors, organisers and collaborators with no email for 3 to 12 months.', o.quiet),
      section('Leads to chase', 'Offered or seemed likely to send something, but haven\'t yet.', o.lead),
      section('Held back', 'Snoozed, set to never, a draft waiting, or nudged in the last 4 months.', o.held),
      sentSection(o.sent || [], 'sentO', 'Sent nudges')
    ];
  }

  function contactList(rows) {
    var F = S.cf || (S.cf = { q: '', status: '', village: '', org: '' });
    var opts = function (key) {
      var seen = {};
      rows.forEach(function (r) { var v = str(r[key]); if (v) seen[v] = true; });
      return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b); });
    };
    var sel = function (label, key, list) {
      var id = 'cf-' + key;
      var el = h('select', { class: 'f', id: id, onchange: function () { F[key] = el.value; draw(); } },
        h('option', { value: '' }, 'All'), list.map(function (v) { return h('option', { value: v, selected: F[key] === v ? true : null }, v); }));
      return h('div', { class: 'cfilter' }, h('label', { class: 'f', for: id }, label), el);
    };
    var q = h('input', { class: 'f', type: 'search', placeholder: 'Search name, email, organisation, role, notes…', value: F.q,
      'aria-label': 'Search contacts', oninput: function () { F.q = q.value; draw(); } });
    var statuses = opts('status').map(lower).filter(function (v, i, a) { return a.indexOf(v) === i; });
    var head = h('p', { class: 'meta' });
    var box = h('div', { class: 'clist' });
    var draw = function () {
      var words = lower(F.q).split(/\s+/).filter(Boolean);
      var hits = rows.filter(function (r) {
        if (F.status && lower(r.status) !== F.status) return false;
        if (F.village && str(r.village) !== F.village) return false;
        if (F.org && str(r.organisation) !== F.org) return false;
        var hay = lower([r.name, r.email, r.other_emails, r.organisation, r.village, r.role, r.profile, r.notes, r.contributions, r.status].join(' '));
        return words.every(function (w) { return hay.indexOf(w) >= 0; });
      });
      head.textContent = hits.length === rows.length ? plural(rows.length, 'person', 'people') : hits.length + ' of ' + plural(rows.length, 'person', 'people');
      box.replaceChildren.apply(box, hits.length ? hits.map(contactRow) : [h('p', { class: 'empty' }, rows.length ? 'Nobody matches.' : 'No contacts yet.')]);
    };
    draw();
    return [h('h2', { class: 'section' }, 'Contacts'), head, q,
      h('div', { class: 'cfilters' }, sel('Status', 'status', statuses), sel('Village', 'village', opts('village')), sel('Organisation', 'org', opts('organisation'))),
      box];
  }

  function contactRow(r) {
    var title = str(r.name) || str(r.email);
    var bits = [str(r.role), str(r.village), str(r.last_contact) ? 'last ' + cDay(r.last_contact) : '',
      plural(r.contribution_count, 'item', 'items') + ', ' + plural(r.message_count, 'email', 'emails')].filter(Boolean);
    return h('div', { class: 'card crow' },
      h('button', { class: 'crow-open', onclick: function () { S.contact = r.email; render(); window.scrollTo(0, 0); } },
        h('div', { class: 'crow-top' }, h('b', null, title), str(r.organisation) ? h('span', null, ' · ' + str(r.organisation)) : null,
          h('span', { class: 'crow-badges' }, cQuiet(r) ? h('span', { class: 'badge warn' }, 'Quiet a year') : null, cBadge(r.status))),
        h('div', { class: 'meta' }, bits.join(' · '))),
      h('button', { class: 'btn crow-del', 'aria-label': 'Delete ' + title, onclick: function () { cDelete(r); } }, 'Delete'));
  }

  // Removes the row from the Sheet (logged in Deleted contacts so old mail can't bring them back).
  async function cDelete(r) {
    var title = str(r.name) || str(r.email);
    if (!window.confirm('Delete ' + title + ' from Contacts?\n\nThis removes the row from the Sheet. They are only added again if they write in as a contributor after today. Their newsletter subscription is not affected.')) return;
    var res = await api('/admin/api/contact-delete', { email: r.email, expected: str(r.status) === '' ? '' : r.status });
    if (res.ok) {
      S.contacts.rows = S.contacts.rows.filter(function (x) { return x !== r; });
      if (S.contact === r.email) S.contact = '';
      toast(res.json.message || 'Deleted');
    } else {
      toast(res.status === 409 && res.json.current !== undefined ? title + ' was changed in the Sheet since you loaded the page. Not deleted; reloaded.' : (res.json.error || ('HTTP ' + res.status)), true);
      if (res.status === 409) S.contacts = null;
    }
    render();
  }

  function cSaveError(res, what) {
    return res.status === 409 && res.json.current !== undefined
      ? what + ' was changed in the Sheet since you loaded the page (now "' + res.json.current + '"). Not saved.'
      : what + ': ' + (res.json.error || ('HTTP ' + res.status));
  }

  async function cSave(r, field, value, what) {
    var res = await api('/admin/api/contact', { email: r.email, field: field, expected: str(r[field]) === '' ? '' : r[field], value: value });
    if (res.ok) {
      r[field] = res.json.value;
      if (res.json.profileSource) r.profile_source = res.json.profileSource;
      toast(res.json.message === 'Saved.' ? what + ' saved' : res.json.message);
    } else {
      toast(cSaveError(res, what), true);
      if (res.status === 409 && res.json.current !== undefined) r[field] = res.json.current;
    }
    render();
    return res.ok;
  }

  // Village (1 Nov): a dropdown of the Lenches and nearby places, or one Jon types.
  var C_VILLAGES = ['Church Lench', 'Rous Lench', 'Ab Lench', 'Atch Lench', 'Sheriffs Lench',
    'Harvington', 'Abbots Morton', 'Norton', 'Evesham', 'Pershore'];
  function cVillage(r) {
    var cur = str(r.village);
    var known = C_VILLAGES.filter(function (v) { return lower(v) === lower(cur); })[0];
    var mode = !cur ? '' : known || 'own';
    var pick = h('select', { class: 'f', id: 'c-village', onchange: function () { own.hidden = pick.value !== 'own'; if (!own.hidden) own.focus(); } },
      h('option', { value: '', selected: mode === '' ? true : null }, 'Not set'),
      C_VILLAGES.map(function (v) { return h('option', { value: v, selected: mode === v ? true : null }, v); }),
      h('option', { value: 'own', selected: mode === 'own' ? true : null }, 'Somewhere else…'));
    var own = h('input', { class: 'f', id: 'c-village-own', maxlength: C_LIMITS.village, placeholder: 'e.g. Inkberrow', 'aria-label': 'Village',
      value: mode === 'own' ? cur : '' });
    own.hidden = mode !== 'own';
    return h('form', { class: 'cfield', onsubmit: async function (e) {
      e.preventDefault();
      var want = pick.value === 'own' ? own.value.trim() : pick.value;
      if (pick.value === 'own' && !want) { toast('Type the place first', true); return; }
      if (want === cur) { toast('No changes to save'); return; }
      await cSave(r, 'village', want, 'Village');
    } },
    h('label', { class: 'f', for: 'c-village' }, 'Village'),
    h('div', { class: 'crow-edit' }, pick, h('button', { class: 'btn', type: 'submit' }, 'Save')), own);
  }

  function cField(r, field, label, hint) {
    if (field === 'village') return cVillage(r);
    var id = 'c-' + field;
    var multi = field === 'profile' || field === 'notes';
    // Empty profile or notes: a two-line box (1 Nov), so the page is shorter.
    var rows = !str(r[field]) ? 2 : field === 'notes' ? 4 : 5;
    var el = multi ? h('textarea', { class: 'f', id: id, rows: rows, maxlength: C_LIMITS[field] }, str(r[field]))
      : h('input', { class: 'f', id: id, maxlength: C_LIMITS[field], value: str(r[field]) });
    return h('form', { class: 'cfield', onsubmit: async function (e) {
      e.preventDefault();
      if (el.value.trim() === str(r[field])) { toast('No changes to save'); return; }
      await cSave(r, field, el.value, label);
    } },
    h('label', { class: 'f', for: id }, label, hint ? h('span', { class: 'meta' }, ' ' + hint) : null),
    h('div', { class: 'crow-edit' }, el, h('button', { class: 'btn', type: 'submit' }, 'Save')));
  }

  function cStatus(r) {
    var cur = lower(r.status);
    var mode = C_KNOWN.indexOf(cur) >= 0 ? cur : 'own';
    var pick = h('select', { class: 'f', id: 'c-status', onchange: function () { own.hidden = pick.value !== 'own'; } },
      h('option', { value: '', selected: mode === '' ? true : null }, 'Not set'),
      C_STATUSES.map(function (o) { return h('option', { value: o[0], selected: mode === o[0] ? true : null }, o[1] + (o[2] ? ' — ' + o[2] : '')); }),
      h('option', { value: 'ignore', selected: mode === 'ignore' ? true : null }, 'Ignore — blocked for good (the next run clears them)'),
      h('option', { value: 'own', selected: mode === 'own' ? true : null }, 'A status of your own…'));
    var own = h('input', { class: 'f', id: 'c-status-own', maxlength: 40, placeholder: 'e.g. former committee', 'aria-label': 'Your status',
      value: mode === 'own' ? str(r.status) : '' });
    own.hidden = mode !== 'own';
    return h('form', { class: 'cfield', onsubmit: async function (e) {
      e.preventDefault();
      var want = pick.value === 'own' ? own.value.trim() : pick.value;
      if (pick.value === 'own') {
        if (!want) { toast('Type your status first', true); return; }
        if (C_KNOWN.indexOf(want.toLowerCase()) >= 0) { toast('"' + want + '" is in the list: pick it there', true); return; }
      }
      if (want === str(r.status)) { toast('No changes to save'); return; }
      if (want === 'ignore' && !window.confirm('Mark this contact as ignore?\n\nThe next daily contacts run clears the row down to the email address and status, and they disappear from this list. They are never added again unless you change the status in the Sheet. (To let them back if they contribute later, use Delete instead.)')) return;
      var ok = await cSave(r, 'status', want, 'Status');
      if (ok && want === 'ignore') { S.contacts.rows = S.contacts.rows.filter(function (x) { return x !== r; }); S.contact = ''; render(); }
    } },
    h('label', { class: 'f', for: 'c-status' }, 'Status ', cBadge(r.status), cQuiet(r) ? h('span', { class: 'badge warn' }, 'Quiet a year') : null),
    h('div', { class: 'crow-edit' }, pick, h('button', { class: 'btn', type: 'submit' }, 'Save')), own);
  }

  // Messages (1 Nov): every email between us and this contact, newest first, from Gmail
  // (/admin/api/contact-messages, admin/messages.js): date, who wrote it, just the words.
  var MSG_WHO = { them: 'Them', holly: 'Holly', you: 'You' };
  var MSG_PAGE = 10;
  var msgDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  function cMessages(r) {
    var box = h('div', { class: 'card msgs' }, h('h2', null, 'Messages'));
    var key = lower(r.email);
    S.msgs = S.msgs || {};
    // Ten at a time (1 Nov), so Contributions stays near; Show older adds the next ten.
    var fill = function (t, shown) {
      box.replaceChildren(h('h2', null, 'Messages'));
      if (!t || t.error) { add(box, h('p', { class: 'meta' }, 'Could not load their emails' + (t && t.error ? ': ' + t.error : '') + '.')); return; }
      if (!t.messages.length) { add(box, h('p', { class: 'empty' }, 'No emails with them yet (the newsletter is left out).')); return; }
      var n = Math.min(shown || MSG_PAGE, t.messages.length);
      var left = t.messages.length - n;
      add(box, [h('p', { class: 'meta' }, 'Newest first' + (t.messages.length >= t.max ? ', the latest ' + t.max : '') + '. The newsletter and automatic emails are left out.'),
        t.messages.slice(0, n).map(function (m) {
          return h('div', { class: 'msg ' + m.who },
            h('div', { class: 'msg-h' }, h('b', null, MSG_WHO[m.who] || m.who), ' · ', m.at ? msgDate.format(new Date(m.at)).replace(/^(\w+),/, '$1') : '', m.subject ? ' · ' + m.subject : ''),
            h('div', { class: 'text' }, m.text || '(no text)'));
        }),
        h('div', { class: 'actions' },
          left > 0 ? h('button', { class: 'btn', type: 'button', onclick: function () {
            S.msgShown = S.msgShown || {}; S.msgShown[key] = n + MSG_PAGE; fill(t, n + MSG_PAGE);
          } }, 'Show older (' + Math.min(MSG_PAGE, left) + ' more)') : null,
          n > MSG_PAGE ? h('button', { class: 'btn link', type: 'button', onclick: function () {
            S.msgShown[key] = MSG_PAGE; fill(t, MSG_PAGE); box.scrollIntoView({ block: 'start' });
          } }, 'Show fewer') : null)]);
    };
    if (S.msgs[key]) fill(S.msgs[key], S.msgShown && S.msgShown[key]);
    else {
      add(box, h('p', { class: 'loading' }, 'Loading their emails…'));
      api('/admin/api/contact-messages?email=' + encodeURIComponent(r.email)).then(function (res) {
        S.msgs[key] = res.ok ? res.json : { error: res.json.error || ('HTTP ' + res.status) };
        if (!res.ok) { var e = S.msgs[key]; delete S.msgs[key]; fill(e); return; }
        fill(S.msgs[key]);
      });
    }
    return box;
  }

  // Draft email (1 Nov): Jon types a brief; Holly drafts the email (scripts/outreach/
  // contactmail.js) and it waits in Replies for Approve / Edit / Redraft / Reject.
  function cMailCard(r) {
    if (lower(r.status) === 'ignore' || !str(r.email)) return null;
    var who = str(r.name) || str(r.email);
    var box = h('textarea', { class: 'f', id: 'cmail-brief', rows: 3, maxlength: 600,
      placeholder: 'What should the email say? e.g. Tell them their class is now on the Regular activities page and they\'ll get the weekly newsletter.' });
    var btn = h('button', { class: 'btn primary', type: 'submit' }, 'Draft email');
    return h('form', { class: 'card', onsubmit: async function (e) {
      e.preventDefault();
      if (box.value.trim().length < 10) { toast('Say what the email is for first (at least 10 characters)', true); return; }
      btn.disabled = true;
      var res = await api('/admin/api/contactmail', { email: r.email, brief: box.value });
      toast(res.ok ? res.json.message : (res.json.error || ('HTTP ' + res.status)), !res.ok);
      if (res.ok) { box.value = ''; watchDraft('email to ' + who, r.email); }
      btn.disabled = false;
    } },
    h('h2', null, 'Email ' + who),
    h('p', { class: 'meta' }, 'Holly drafts it from your brief, with the usual opt-out line. Nothing is sent until you Approve it under Replies. Add any link you want included.'),
    h('label', { class: 'f', for: 'cmail-brief' }, 'Brief'), box,
    h('div', { class: 'actions' }, btn));
  }

  function contactPage(r) {
    var manual = lower(r.profile_source) !== 'auto';
    var list = str(r.contributions) ? str(r.contributions).split('; ') : [];
    var more = (Number(r.contribution_count) || 0) - list.length;
    return [
      h('button', { class: 'btn link', onclick: function () { S.contact = ''; render(); } }, '‹ Contacts'),
      h('div', { class: 'card' },
        h('h2', null, str(r.name) || str(r.email)),
        h('div', { class: 'meta' }, str(r.email)),
        str(r.other_emails) ? h('div', { class: 'meta' }, 'Also writes from: ' + str(r.other_emails)) : null,
        h('p', { class: 'meta' }, ['First contact ' + (cDay(r.first_contact) || 'unknown'), 'last ' + (cDay(r.last_contact) || 'unknown'),
          plural(r.message_count, 'email', 'emails'), plural(r.contribution_count, 'item', 'items')].join(' · ')),
        h('p', { class: 'meta' }, 'Profile: ', h('b', null, manual ? 'edited by you (' + (str(r.profile_source) || 'blank') + ')' : 'written by Claude (auto)'),
          manual ? ' — the daily run leaves the profile fields alone.' : ' — saving any profile field stops the daily run rewriting them.'),
        C_FIELDS.map(function (f) { return cField(r, f[0], f[1]); }),
        cStatus(r),
        cField(r, 'notes', 'Notes', '(yours; never touched by code)'),
        h('div', { class: 'actions' }, sheetLink('Contacts', r._row),
          h('button', { class: 'btn', onclick: function () { cDelete(r); } }, 'Delete contact'))),
      cMailCard(r),
      cMessages(r),
      h('div', { class: 'card' },
        h('h2', null, 'Contributions (' + (Number(r.contribution_count) || 0) + ')'),
        list.length ? h('ul', { class: 'clist-items' }, list.map(function (c) { return h('li', null, c); })) : h('p', { class: 'meta' }, 'Nothing in Pending from this address.'),
        more > 0 ? h('p', { class: 'meta' }, 'and ' + more + ' older.') : null)
    ];
  }

  /* ------------------------------------------------------------ autonomy -- */

  // Autonomy screen (admin/autonomy.js, stage 2): read-only progress per kind of item and reply.
  async function loadAutonomy() {
    S.auLoading = true;
    var r = await api('/admin/api/autonomy');
    S.auLoading = false;
    S.autonomy = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'autonomy') render();
  }

  async function autonomyIgnore(d, op) {
    var res = await api('/admin/api/autonomy-ignore', { kind: d.kind, id: d.id, op: op, expected: d.outcome });
    toast(res.ok ? (res.json.message || 'Saved') : (res.status === 409 && res.json.current !== undefined
      ? 'Changed in the Sheet since you loaded the page. Not saved; reloaded.' : (res.json.error || ('HTTP ' + res.status))), !res.ok);
    S.autonomy = null;
    render();
  }

  // Veto window card (admin/autowindow.mjs): the switch per kind, what is in its window now and
  // the audit of what published itself.
  async function windowToggle(w, kind, on) {
    var kinds = w.kinds.filter(function (k) { return k.kind === kind ? on : k.on; }).map(function (k) { return k.kind; });
    var r = await edit('Settings', '', 'auto_window', w.value, kinds.join(','));
    toast(r.ok ? (on ? 'Switched on' : 'Switched off') : (r.status === 409 ? 'Changed in the Sheet since you loaded the page; reloaded.' : r.error), !r.ok);
    S.autonomy = null;
    render();
  }
  async function windowEmails(w, on) {
    var r = await edit('Settings', '', 'auto_window_emails', w.emails ? 'TRUE' : 'FALSE', on ? 'TRUE' : 'FALSE');
    toast(r.ok ? (on ? 'Heads-up emails on' : 'Heads-up emails off') : r.error, !r.ok);
    S.autonomy = null;
    render();
  }
  async function windowAudit(a, op) {
    var res = await api('/admin/api/autonomy-audit', { id: a.id, op: op, expected: a.outcome });
    toast(res.ok ? (res.json.message || 'Saved') : (res.json.error || ('HTTP ' + res.status)), !res.ok);
    S.autonomy = null;
    S.summary = null;
    render();
  }
  function windowCard(w) {
    if (!w) return null;
    var kids = [h('p', { class: 'meta' }, 'An emailed write-up of a kind switched on here publishes itself ' + w.hours + ' hours after it arrives (counting 8am to 9pm only) unless you stop it, once that kind\'s latest ' + w.needed +
      ' decisions were all approved as written. One edit or rejection stops new ones until the latest ' + w.needed + ' are clean again. Nothing on the never-automatic list below ever gets a window.')];
    if (!w.ready) kids.push(h('div', { class: 'note warn' }, w.missing + '. Ask Kryten.'));
    w.kinds.forEach(function (k) {
      var state = !k.on ? 'Off' : k.clean ? 'On: publishing after the window' : 'On: starts at ' + w.needed + ' in a row as written (' + k.run + ' so far)';
      kids.push(h('div', { class: 'wrow' },
        h('div', null, h('strong', null, k.label + ': '), state, !k.on ? h('span', { class: 'meta' }, ' · ' + k.run + ' in a row as written') : null),
        h('button', { class: 'btn' + (k.on ? '' : ' primary'), disabled: !w.ready, onclick: function () {
          if (window.confirm(k.on ? 'Switch the veto window off for ' + k.label.toLowerCase() + '?\n\nItems already in their window still publish at their time unless you hold them; new ones wait for you.'
            : 'Switch the veto window on for ' + k.label.toLowerCase() + '?\n\nOnce their latest ' + w.needed + ' decisions are all approved as written, new ones publish themselves ' + w.hours + ' hours after arriving unless you stop them.')) windowToggle(w, k.kind, !k.on);
        } }, k.on ? 'Switch off' : 'Switch on')));
    });
    kids.push(h('div', { class: 'wrow' }, h('div', { class: 'meta' }, 'Heads-up email when items get a window: ' + (w.emails ? 'on' : 'off')),
      h('button', { class: 'btn', disabled: !w.ready, onclick: function () { windowEmails(w, !w.emails); } }, w.emails ? 'Turn emails off' : 'Turn emails on')));
    kids.push(h('h3', null, 'In their window now (' + w.waiting.length + ')'));
    kids.push(w.waiting.length ? h('ul', null, w.waiting.map(function (i) { return h('li', null, i.title + ': publishes itself ' + when(i.at) + ' (Hold it under Submissions)'); }))
      : h('p', { class: 'meta' }, 'None.'));
    kids.push(h('h3', null, 'Audit: published by themselves (' + w.auditTotal + ')'));
    kids.push(w.audit.length ? w.audit.map(function (a) {
      return h('div', { class: 'wrow' }, h('div', null, a.title || a.id, h('span', { class: 'meta' }, ' · ' + when(a.at))),
        h('span', null,
          h('button', { class: 'btn', onclick: function () { windowAudit(a, 'fine'); } }, 'Fine'), ' ',
          h('button', { class: 'btn danger', onclick: function () {
            if (window.confirm('Mark "' + (a.title || a.id) + '" as not right?\n\nIt counts as a rejection, so this kind stops publishing itself until its latest ' + w.needed + ' are clean again. Fix or remove the item itself as usual.')) windowAudit(a, 'bad');
          } }, 'Not right')));
    }) : h('p', { class: 'meta' }, 'Nothing to check.'));
    if (w.auditTotal > w.audit.length) kids.push(h('p', { class: 'meta' }, 'Showing the oldest ' + w.audit.length + ' of ' + w.auditTotal + '.'));
    return [h('h2', { class: 'section' }, 'Veto window'), h('div', { class: 'card' }, kids)];
  }

  var AU_WORDS = { unchanged: 'Approved as written', changed: 'Changed by you', rejected: 'Rejected', ignored: 'Ignored' };
  var AU_BADGE = { unchanged: 'ok', changed: 'warn', rejected: 'bad', ignored: '' };

  function auDecision(d) {
    var ign = d.verdict === 'ignored';
    var what = AU_WORDS[d.verdict] || d.outcome;
    if (d.verdict === 'changed' && d.changed) what += ' (' + d.changed.replace(/,/g, ', ').replace(/_/g, ' ') + ')';
    if (ign) what += ' (was ' + d.outcome.replace(/^ignored:/, '') + ')';
    return h('li', { class: 'au-dec' },
      d.what ? h('div', { class: 'au-what' }, d.what) : null,
      d.why ? h('div', { class: 'meta au-why' }, (d.kind === 'item' ? 'Your change: ' : 'Your reason: ') + d.why) : null,
      h('span', { class: 'badge ' + (AU_BADGE[d.verdict] || '') }, ign ? 'Ignored' : (d.verdict === 'unchanged' ? 'As written' : d.verdict === 'changed' ? 'Changed' : 'Rejected')),
      h('span', { class: 'meta' }, ' ' + [when(d.at), what].filter(Boolean).join(' · ') + ' '),
      h('button', { class: 'btn link', onclick: function () {
        if (ign || window.confirm('Ignore this decision?\n\nIt is left out of the counts and out of Holly\'s learning (use it for a test or a slip). You can count it again later.')) autonomyIgnore(d, ign ? 'restore' : 'ignore');
      } }, ign ? 'Count again' : 'Ignore'));
  }

  function auCard(t, th) {
    var pct = Math.min(100, Math.round(t.decided / th.needed * 100));
    var status = t.qualifies ? 'Ready for your decision on stage 3'
      : t.decided < th.needed ? (th.needed - t.decided) + ' more decision' + (th.needed - t.decided === 1 ? '' : 's') + ' needed'
      : t.rate < th.rate ? 'Approved as written ' + t.rate + '% of the time (needs ' + th.rate + '%)'
      : 'A rejection in the last ' + th.cleanLast + ' decisions';
    return h('div', { class: 'card au-card' },
      h('div', { class: 'au-head' }, h('b', null, t.label),
        t.qualifies ? h('span', { class: 'badge ok' }, 'Qualifies') : null),
      h('div', { class: 'meta' }, t.decided + ' decided · ' + t.unchanged + ' as written' + (t.decided ? ' (' + t.rate + '% of the latest ' + Math.min(t.decided, th.needed) + ')' : '') +
        ' · ' + t.changed + ' changed · ' + t.rejected + ' rejected'),
      h('div', { class: 'au-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(th.needed), 'aria-valuenow': String(Math.min(t.decided, th.needed)),
        'aria-label': t.label + ': ' + Math.min(t.decided, th.needed) + ' of ' + th.needed + ' decisions' },
        h('span', { style: 'width:' + pct + '%' })),
      h('div', { class: 'meta' }, status),
      t.recent && t.recent.length ? h('details', { class: 'au-more' }, h('summary', null, 'Latest decisions'),
        h('ul', { class: 'au-list' }, t.recent.map(auDecision))) : null);
  }

  /* ---------------------------------------------------- previous submissions -- */
  // Decided items, newest first (worker/src/admin/history.js): outcome, website dates (as the
  // publish run works them out), the newsletter issues that carried them, your edits, and the
  // reason for a rejection. Read-only.
  async function loadHistory() {
    S.hiLoading = true;
    var r = await api('/admin/api/history');
    S.hiLoading = false;
    S.history = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'queue' && S.filter === 'previous') render();
  }

  var HI_STATUS = { approved: ['Approved', 'ok'], auto: ['Automatic', 'info'], rejected: ['Rejected', 'bad'], done: ['Done already', 'info'] };
  var HI_FILTERS = [['all', 'All'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['done', 'Done already']];

  function hiCard(r, today) {
    var st = HI_STATUS[r.status] || [r.status.charAt(0).toUpperCase() + r.status.slice(1), 'info'];
    var lines = [];
    lines.push(h('div', { class: 'meta' }, [
      r.category === 'event' ? 'Event' + (r.eventDate ? ' on ' + day(r.eventDate) : '') : 'Notice',
      r.village, (r.origin === 'feed' ? 'Feed: ' : 'From ') + (r.from || 'unknown'),
      r.received ? 'Arrived ' + when(r.received) : '', r.decidedAt ? 'Decided ' + when(r.decidedAt) : '',
    ].filter(Boolean).join(' · ')));
    if (r.status === 'approved' || r.status === 'auto') {
      var s = r.site;
      lines.push(h('div', null, h('b', null, 'Website: '), s
        ? s.page + ' page, ' + day(s.from) + ' to ' + day(s.until) + (s.now ? ' (showing now)' : s.until < today ? ' (now off)' : '')
        : 'not shown'));
      lines.push(h('div', null, h('b', null, 'Newsletter: '), r.newsletter.length
        ? r.newsletter.map(day).join(', ') : (s && s.until >= today ? 'not yet' : 'not included')));
      if (r.edited) lines.push(h('div', { class: 'meta' }, 'Your changes: ' + (r.changed || 'edited before approval')));
      if (r.wording === 'own') lines.push(h('div', { class: 'meta' }, 'Published in their own wording'));
    }
    if (r.status === 'rejected') lines.push(h('div', null, h('b', null, 'Reason: '), r.reason || h('span', { class: 'meta' }, 'none given')));
    if (r.notes) lines.push(h('details', null, h('summary', null, 'Notes'), h('p', { class: 'meta' }, r.notes)));
    var links = [];
    if (r.gmail) links.push(h('a', { class: 'btn link', href: r.gmail, target: '_blank', rel: 'noopener' }, 'Open email'));
    if (r.link) links.push(h('a', { class: 'btn link', href: r.link, target: '_blank', rel: 'noopener' }, 'Original article'));
    var sl = sheetLink('Pending', r.row);
    if (sl) links.push(sl);
    return h('div', { class: 'card hi-card' },
      h('div', { class: 'au-head' }, h('b', null, r.title), h('span', null, r.edited ? h('span', { class: 'badge warn' }, 'Edited') : null,
        r.edited ? ' ' : null, h('span', { class: 'badge ' + st[1] }, st[0]))),
      lines, links.length ? h('div', { class: 'actions' }, links) : null);
  }

  function historyView() {
    var t = S.history;
    if (!t) {
      if (!S.hiLoading) loadHistory();
      return [h('p', { class: 'loading' }, 'Loading previous submissions…')];
    }
    if (t.error) return [errorNote(t, 'Pending'), h('button', { class: 'btn', onclick: function () { S.history = null; render(); } }, 'Try again')];
    var f = S.hiFilter || 'all';
    var rows = t.rows.filter(function (r) { return f === 'all' || (f === 'approved' ? (r.status === 'approved' || r.status === 'auto') : r.status === f); });
    var shown = S.hiShown || 25;
    var els = [
      h('div', { class: 'toolbar' }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Outcome' }, HI_FILTERS.map(function (x) {
        return h('button', { 'aria-pressed': f === x[0] ? 'true' : 'false', onclick: function () { S.hiFilter = x[0]; S.hiShown = 25; render(); } }, x[1]);
      }))),
    ];
    if (!t.hasReasonColumn) els.push(h('div', { class: 'note warn' }, 'Pending has no reject_reason column yet, so reasons for rejecting are not saved.'));
    if (!rows.length) els.push(h('p', { class: 'empty' }, 'Nothing here yet.'));
    rows.slice(0, shown).forEach(function (r) { els.push(hiCard(r, t.today)); });
    if (rows.length > shown) els.push(h('button', { class: 'btn', onclick: function () { S.hiShown = shown + 25; render(); } }, 'Show older (' + (rows.length - shown) + ' more)'));
    return els;
  }

  function autonomyView() {
    var t = S.autonomy;
    if (!t) {
      if (!S.auLoading) loadAutonomy();
      return [h('p', { class: 'loading' }, 'Loading progress…')];
    }
    if (t.error) return [errorNote(t, 'Autonomy'), h('button', { class: 'btn', onclick: function () { S.autonomy = null; render(); } }, 'Try again')];
    var th = t.thresholds;
    var section = function (title, rows, empty) {
      return [h('h2', { class: 'section' }, title), rows.length ? rows.map(function (r) { return auCard(r, th); }) : h('p', { class: 'empty' }, empty)];
    };
    var sh = t.shadow;
    return [
      windowCard(t.window),
      h('div', { class: 'note info' }, 'Apart from the veto window above, roadworks alerts and holiday mode, nothing is automatic. For any further step a kind qualifies after ' + th.needed +
        ' decisions with at least ' + th.rate + '% approved as written and no rejection in the last ' + th.cleanLast + '. Then it is your call. ' +
        'Counting from ' + when(t.countFrom) + ': earlier decisions are set aside. "Replied in Gmail" is never counted.'),
      section('Submissions', t.items, 'No decisions yet. They are counted from 2 November.'),
      section('Replies', t.replies, 'No reply decisions yet.'),
      h('h2', { class: 'section' }, 'If it had been on (last ' + th.shadowDays + ' days)'),
      h('div', { class: 'card' }, sh.qualifying.length
        ? h('p', null, sh.wouldHave + ' would have gone out by itself; you changed or rejected ' + sh.wrong + ' of them.')
        : h('p', { class: 'meta' }, 'No kind has qualified yet. Once one does, this shows what would have gone out by itself, and how many of those you changed or rejected.')),
      h('h2', { class: 'section' }, 'Never automatic'),
      h('div', { class: 'card' }, h('p', { class: 'meta' }, 'Official notices, people in images, political or commercial items, Already listed matches, regular activities, possible spam and repeats, items with a date or place missing, held mail, follow-ups and outreach always wait for you. ' +
        (t.never.decided ? t.never.decided + ' such decision' + (t.never.decided === 1 ? '' : 's') + ' so far.' : '')))
    ];
  }

  /* ------------------------------------------------------------- lessons -- */

  // Holly lessons tab (admin/lessons.js): approved ones go into every Holly draft.
  async function loadLessons() {
    S.lLoading = true;
    var r = await api('/admin/api/lessons');
    S.lLoading = false;
    S.lessons = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'lessons') render();
  }

  async function lessonPost(body, okText) {
    var res = await api('/admin/api/lesson', body);
    toast(res.ok ? (res.json.message || okText) : (res.status === 409 && res.json.current !== undefined
      ? 'Changed in the Sheet since you loaded the page. Not saved; reloaded.' : (res.json.error || ('HTTP ' + res.status))), !res.ok);
    S.lessons = null;
    render();
    return res.ok;
  }

  // Same as admin/lessons.js splitCheck: "Check: <issue> Suggested: <rewording>".
  function splitCheck(notes) {
    var t = str(notes);
    if (!/^Check:/.test(t)) return { check: '', suggested: '' };
    var m = t.match(/^([\s\S]*?)\s+Suggested:\s+([\s\S]+)$/);
    return m ? { check: m[1].trim(), suggested: m[2].trim() } : { check: t, suggested: '' };
  }

  function lessonCard(r) {
    var st = lower(r.status);
    var editing = S.lEdit === r.id;
    var chk = splitCheck(r.notes);
    var c = h('div', { class: 'card' },
      h('div', { class: 'badges' }, h('span', { class: 'badge ' + (st === 'approved' ? 'ok' : st === 'proposed' ? 'info' : '') },
        st === 'approved' ? 'In use' : st === 'proposed' ? 'Suggested' : st === 'retired' ? 'Retired' : st === 'rejected' ? 'Rejected' : (str(r.status) || 'Not set'))),
      h('div', { class: 'meta' }, [str(r.id), r.created_at ? 'added ' + when(r.created_at) : '', /(^|\s)Check:/.test(str(r.notes)) ? '' : str(r.notes)].filter(Boolean).join(' · ')),
      // A clash found by the Monday check (scripts/lessons): the issue, then its suggested
      // rewording with Accept (18 Dec, Jon); or edit, retire or delete to settle it.
      chk.check ? h('div', { class: 'note warn' }, chk.check) : null);
    // Shown under the lesson's own text, so the two read as before and after.
    var suggestion = chk.suggested ? h('div', { class: 'note' }, h('b', null, 'Suggested wording: '), chk.suggested,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onclick: function () {
        lessonPost({ op: 'accept', id: r.id, expected: r.lesson, expectedNotes: r.notes }, 'Accepted');
      } }, 'Accept'))) : null;
    if (editing) {
      var box = h('textarea', { class: 'f', rows: 3, maxlength: 300, 'aria-label': 'Lesson text' }, str(r.lesson));
      add(c, [box, h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: function () {
          if (box.value.trim() === str(r.lesson)) { S.lEdit = ''; render(); return; }
          S.lEdit = '';
          lessonPost({ op: 'edit', id: r.id, expected: r.lesson, value: box.value }, 'Saved');
        } }, 'Save'),
        h('button', { class: 'btn link', onclick: function () { S.lEdit = ''; render(); } }, 'Cancel'))]);
      return c;
    }
    add(c, [h('div', { class: 'text' }, str(r.lesson)), suggestion, h('div', { class: 'actions' },
      st === 'proposed' ? h('button', { class: 'btn primary', onclick: function () { lessonPost({ op: 'decide', id: r.id, action: 'approve' }, 'Approved'); } }, 'Approve') : null,
      st === 'proposed' ? h('button', { class: 'btn danger', onclick: function () { lessonPost({ op: 'decide', id: r.id, action: 'reject' }, 'Rejected'); } }, 'Reject') : null,
      h('button', { class: 'btn', onclick: function () { S.lEdit = r.id; render(); } }, 'Edit'),
      // Retire keeps the row but Holly stops using it; Use again brings it back (18 Dec, Jon).
      st === 'approved' ? h('button', { class: 'btn', onclick: function () { lessonPost({ op: 'status', id: r.id, action: 'retire', expected: r.status }, 'Retired'); } }, 'Retire') : null,
      st === 'retired' || st === 'rejected' ? h('button', { class: 'btn', onclick: function () { lessonPost({ op: 'status', id: r.id, action: 'restore', expected: r.status }, 'Back in use'); } }, 'Use again') : null,
      h('button', { class: 'btn link', onclick: function () {
        if (window.confirm('Delete this lesson?\n\n"' + str(r.lesson) + '"\n\nHolly stops using it from the next run. This removes the row from the Sheet.')) {
          lessonPost({ op: 'delete', id: r.id, expected: r.lesson }, 'Deleted');
        }
      } }, 'Delete'),
      sheetLink('Holly lessons', r._row))]);
    return c;
  }

  function lessonsView() {
    var t = S.lessons;
    if (!t) {
      if (!S.lLoading) loadLessons();
      return [h('p', { class: 'loading' }, 'Loading lessons…')];
    }
    if (t.error) return [errorNote(t, 'Holly lessons'), h('button', { class: 'btn', onclick: function () { S.lessons = null; render(); } }, 'Try again')];
    var by = function (st) { return t.rows.filter(function (r) { return lower(r.status) === st; }); };
    var flagged = function (r) { return /(^|\s)Check:/.test(str(r.notes)); };
    var other = t.rows.filter(function (r) { return ['approved', 'proposed'].indexOf(lower(r.status)) < 0; });
    var text = h('textarea', { class: 'f', id: 'lesson-new', rows: 2, maxlength: 300, placeholder: 'e.g. Write to council clerks formally and thank them for their help.' });
    var addForm = h('form', { class: 'card', onsubmit: function (e) {
      e.preventDefault();
      if (text.value.trim().length < 10) { toast('Type the lesson first (at least 10 characters)', true); return; }
      lessonPost({ op: 'add', value: text.value }, 'Added');
    } }, h('label', { class: 'f', for: 'lesson-new' }, 'Add a lesson'), text,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add')));
    var section = function (title, rows, empty) {
      return [h('h2', { class: 'section' }, title + ' (' + rows.length + ')'), rows.length ? rows.map(lessonCard) : h('p', { class: 'empty' }, empty)];
    };
    return [addForm,
      section('Suggested', by('proposed'), 'No suggestions waiting. New ones come each Monday.'),
      // Flagged lessons (a "Check:" note, counted in the menu) first, so they're easy to find (8 Dec, Jon).
      section('In use', by('approved').filter(flagged).concat(by('approved').filter(function (r) { return !flagged(r); })), 'No lessons in use yet.'),
      other.length ? section('Not in use', other, '') : null];
  }

  /* ------------------------------------------------------- newsletter stats -- */

  async function loadStats(pick) {
    S.nlLoading = true;
    var r = await api('/admin/api/nlstats' + (pick ? '?i=' + encodeURIComponent(pick) : ''));
    S.nlLoading = false;
    S.nl = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'stats') render();
  }

  // 8 -> "8–9am", 12 -> "12–1pm", 23 -> "11pm–12am".
  function hourLabel(hr) {
    var f = function (x) { x = x % 24; return (x % 12 || 12) + (x < 12 ? 'am' : 'pm'); };
    var a = f(hr);
    var b = f(hr + 1);
    return a.slice(-2) === b.slice(-2) ? a.slice(0, -2) + '–' + b : a + '–' + b;
  }

  function statsView() {
    var t = S.nl;
    if (!t) {
      if (!S.nlLoading) loadStats(S.nlPick);
      return [h('p', { class: 'loading' }, 'Loading newsletter stats…')];
    }
    if (t.error && !t.issues) return [errorNote(t, 'Newsletter stats'), h('button', { class: 'btn', onclick: function () { S.nl = null; render(); } }, 'Try again')];
    var els = [];
    if (!t.on) els.push(h('div', { class: 'note warn' }, 'Opens and clicks need the Worker secrets CF_ANALYTICS_TOKEN and CF_ACCOUNT_ID.'));
    if (t.error) els.push(h('div', { class: 'note bad' }, 'Opens and clicks could not be read: ' + t.error));
    if (!(t.issues || []).length) { els.push(h('p', { class: 'empty' }, 'No newsletters sent yet.')); return els; }
    var cur = t.detail ? t.detail.date : '';
    var n = function (v) { return v === null || v === undefined ? '–' : String(v); };
    els.push(h('div', { class: 'card' }, h('table', { class: 'h nlstats' },
      h('thead', null, h('tr', null, ['Issue', 'Sent', 'Bounced', 'Opens*', 'Clicks'].map(function (x) { return h('th', null, x); }))),
      h('tbody', null, t.issues.map(function (x) {
        return h('tr', { class: x.date === cur ? 'sel' : null, tabindex: '0', role: 'button', title: 'Show this issue',
          onclick: function () { S.nlPick = x.date; S.nl = null; render(); },
          onkeydown: function (e) { if (e.key === 'Enter') { S.nlPick = x.date; S.nl = null; render(); } } },
          h('td', null, day(x.date) + (x.early ? ' ★' : '')), h('td', null, n(x.sent)), h('td', null, n(x.bounced)), h('td', null, n(x.opens)), h('td', null, n(x.clicks)));
      })))));
    var d = t.detail;
    if (d) {
      var row = t.issues.filter(function (x) { return x.date === d.date; })[0] || {};
      els.push(h('div', { class: 'card' },
        h('h2', null, day(d.date)),
        h('p', null, 'Sent ' + n(row.sent) + ' · Bounced ' + n(row.bounced) + ' · Opens ' + n(row.opens) + '* · Link clicks ' + n(row.clicks)),
        row.early ? h('p', { class: 'meta' }, '★ Sent before counts began, so no opens or clicks were counted.') : null,
        d.days.length ? h('p', null, h('b', null, 'Opens by day: '), d.days.map(function (x) { return day(x.day) + ' ' + x.n; }).join(' · ')) : h('p', { class: 'meta' }, 'No opens counted yet.'),
        d.hours.length ? h('p', null, h('b', null, 'Busiest hours: '), d.hours.map(function (x) { return hourLabel(x.hour) + ' ' + x.n; }).join(' · ')) : null,
        h('h3', null, 'Most-clicked links'),
        d.links.length ? h('table', { class: 'h' }, h('tbody', null, d.links.map(function (l) {
          return h('tr', null, h('td', { class: 'run-t' }, String(l.n)), h('td', null, h('a', { href: l.url, target: '_blank', rel: 'noopener' }, l.url.replace(/^https?:\/\/(www\.)?/, ''))));
        }))) : h('p', { class: 'meta' }, 'No clicks counted yet.')));
    }
    if (t.issues.some(function (x) { return x.early; })) els.push(h('p', { class: 'meta' }, '★ Sent before counts began (28 October), so no opens or clicks were counted.'));
    els.push(h('p', { class: 'meta' }, '* Opens are approximate: some email apps open every image automatically, others block images. Clicks may include link checkers in some email services. Counts are kept for about 3 months.'));
    return els;
  }

  /* -------------------------------------------------------------------- seo -- */

  // The site's build report (admin/seo.js, lib/seo.js): pages with something to look at first.
  async function loadSeo() {
    S.seoLoading = true;
    var r = await api('/admin/api/seo');
    S.seoLoading = false;
    S.seoRep = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'seo') render();
  }

  // Four sub-pages (Jon, 26 Nov): Rankings (first), Search Console, On-page SEO, Inbound links.
  function seoView() {
    var cur = ['onpage', 'links', 'console'].indexOf(S.seoTab) >= 0 ? S.seoTab : 'ranks';
    var tab = function (key, label) {
      return h('button', { class: 'btn' + (cur === key ? '' : ' link'), 'aria-pressed': cur === key ? 'true' : 'false',
        onclick: function () { S.seoTab = key; render(); } }, label);
    };
    var tabs = h('div', { class: 'actions seo-tabs' }, tab('ranks', 'Rankings'), tab('console', 'Search Console'), tab('onpage', 'On-page SEO'), tab('links', 'Inbound links'));
    if (cur === 'links') return [tabs].concat(linksView());
    if (cur === 'ranks') return [tabs].concat(ranksView());
    var t = S.seoRep;
    if (!t) {
      if (!S.seoLoading) loadSeo();
      return [tabs, h('p', { class: 'loading' }, 'Loading the SEO report…')];
    }
    if (t.error) return [tabs, errorNote(t, 'SEO')];
    return [tabs].concat(cur === 'onpage' ? onPageView(t) : consoleView(t));
  }

  // Rankings (26 Nov, Jon): Ahrefs Rank Tracker's real positions (admin/rankings.js), phone and
  // computer, against a week ago; Top 10 opens a phrase's first page of results.
  async function loadRanks() {
    S.ranksLoading = true;
    var r = await api('/admin/api/rankings');
    S.ranksLoading = false;
    S.ranks = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'seo') render();
  }

  async function loadSerp(kw, device) {
    var k = device + '|' + kw;
    S.serps = S.serps || {};
    S.serpOpen = k;
    if (S.serps[k]) { render(); return; }
    S.serps[k] = { loading: true }; render();
    var r = await api('/admin/api/rankings?serp=' + encodeURIComponent(kw) + '&device=' + device);
    S.serps[k] = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'seo') render();
  }

  function rankCell(d, checked) {
    if (!checked) return h('td', { class: 'meta' }, 'Not checked yet');
    if (!d) return h('td', { class: 'meta' }, '–');
    var now = d.position, was = d.prev;
    var move = !now ? (was ? h('span', { class: 'bad-text' }, ' ▼ was ' + was) : null)
      : !was ? h('span', { class: 'rank-up' }, ' New')
      : was > now ? h('span', { class: 'rank-up' }, ' ▲' + (was - now))
      : was < now ? h('span', { class: 'bad-text' }, ' ▼' + (now - was)) : null;
    return h('td', { class: 'rank' }, now ? h('b', null, String(now)) : h('span', { class: 'meta' }, 'Not in top 100'), move);
  }

  function serpBox(k) {
    var s = S.serps && S.serps[k];
    if (!s) return null;
    if (s.loading) return h('p', { class: 'loading' }, 'Loading the top 10…');
    if (s.error) return h('div', { class: 'note bad' }, s.error);
    var ours = s.positions.some(function (p) { return p.ours; });
    return h('div', { class: 'serp' },
      h('p', { class: 'meta' }, 'Google’s top 10 on a ' + (s.device === 'mobile' ? 'phone' : 'computer') + (s.location ? ', from ' + s.location : '') + (ours ? '' : '. We’re not in it.')),
      h('ol', { class: 'serp-list' }, s.positions.map(function (p) {
        return h('li', { class: p.ours ? 'ours' : null, value: String(p.position) },
          h('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.title || p.url),
          h('span', { class: 'meta' }, ' ' + p.url.replace(/^https?:\/\//, '').replace(/\/$/, '') + (p.type && p.type !== 'organic' ? ' · ' + p.type.replace(/_/g, ' ') : '')));
      })));
  }

  function ranksView() {
    var t = S.ranks;
    if (!t) {
      if (!S.ranksLoading) loadRanks();
      return [h('p', { class: 'loading' }, 'Loading rankings from Ahrefs…')];
    }
    if (t.error) return [errorNote(t, 'Rankings')];
    if (t.off) return [h('div', { class: 'note' }, t.why)];
    var kws = t.keywords || [];
    if (!kws.length) return [h('p', { class: 'empty' }, 'Ahrefs hasn’t checked the phrases yet: its first check can take a day after they are added.')];
    var els0 = null;
    if (!t.checked) els0 = h('div', { class: 'note' }, 'Ahrefs hasn’t checked these phrases yet. Its first check is usually within a day of adding them; positions show here after that.');
    var top = function (dev) { return kws.filter(function (k) { return k[dev] && k[dev].position && k[dev].position <= 10; }).length; };
    var els = els0 ? [els0] : [h('p', { class: 'meta' }, plural(kws.length, 'search phrase', 'search phrases') + ': ' + top('mobile') + ' on the first page of Google on a phone, ' + top('desktop') +
      ' on a computer. Compared with ' + day(t.compared) + (t.updated ? '; Ahrefs last checked ' + day(String(t.updated).slice(0, 10)) : '') + '.')];
    var rows = [];
    kws.forEach(function (k) {
      var page = (k.mobile && k.mobile.page) || (k.desktop && k.desktop.page) || '';
      var btn = function (dev, label) {
        var key = dev + '|' + k.keyword;
        return h('button', { class: 'btn link', 'aria-pressed': S.serpOpen === key ? 'true' : 'false',
          onclick: function () { if (S.serpOpen === key) { S.serpOpen = ''; render(); } else loadSerp(k.keyword, dev); } }, label);
      };
      rows.push(h('tr', null,
        h('td', null, k.keyword, k.location ? h('div', { class: 'meta' }, k.location) : null),
        rankCell(k.mobile, !!k.updated), rankCell(k.desktop, !!k.updated),
        h('td', null, page ? (/^\//.test(page) ? h('a', { href: siteUrl() + page, target: '_blank', rel: 'noopener' }, page === '/' ? 'Home' : page) : page) : h('span', { class: 'meta' }, '–')),
        h('td', null, k.volume == null || !k.updated ? '–' : String(k.volume)),
        h('td', { class: 'nowrap' }, btn('mobile', 'Phone'), ' ', btn('desktop', 'Computer'))));
      var open = S.serpOpen && S.serpOpen.split('|').slice(1).join('|') === k.keyword ? S.serpOpen : '';
      if (open) rows.push(h('tr', { class: 'serp-row' }, h('td', { colspan: '6' }, serpBox(open))));
    });
    els.push(h('div', { class: 'card' }, h('div', { class: 'table-scroll' }, h('table', { class: 'h ranks' },
      h('thead', null, h('tr', null, ['Search phrase', 'Phone', 'Computer', 'Our page', 'Searches a month', 'Top 10'].map(function (x) { return h('th', null, x); }))),
      h('tbody', null, rows)))));
    els.push(h('p', { class: 'meta' }, 'From Ahrefs Rank Tracker (' + (t.project && t.project.name || 'project') + '). Ahrefs API units used for this view: ' + (t.units || 0) + '.'));
    return els;
  }

  function consoleView(t) {
    var sc = t.console || {};
    if (sc.error) return [h('div', { class: 'note bad' }, sc.error)];
    if (sc.off) return [h('div', { class: 'note' }, sc.why || 'Search Console is not connected.')];
    if (!sc.totals) return [h('p', { class: 'empty' }, 'No Search Console figures yet.')];
    var els = [h('div', { class: 'card' },
      h('h2', null, 'Google search, ' + day(sc.startDate) + ' to ' + day(sc.endDate)),
      h('p', null, plural(sc.totals.impressions, 'time', 'times') + ' shown in Google results, ' + plural(sc.totals.clicks, 'click', 'clicks') +
        (sc.totals.impressions ? ', average position ' + sc.totals.position : '') + '.'),
      sc.queries && sc.queries.length ? h('table', { class: 'h' },
        h('thead', null, h('tr', null, ['What people searched', 'Shown', 'Clicks', 'Position'].map(function (x) { return h('th', null, x); }))),
        h('tbody', null, sc.queries.map(function (q) {
          return h('tr', null, h('td', null, q.key), h('td', null, String(q.impressions)), h('td', null, String(q.clicks)), h('td', null, String(q.position)));
        }))) : h('p', { class: 'meta' }, 'No searches in this period yet.'))];
    var keys = Object.keys(sc.pages || {});
    keys.sort(function (a, b) { return sc.pages[b].impressions - sc.pages[a].impressions || sc.pages[b].clicks - sc.pages[a].clicks; });
    els.push(h('div', { class: 'card' },
      h('h2', null, 'Pages in Google'),
      keys.length ? h('table', { class: 'h' },
        h('thead', null, h('tr', null, ['Page', 'Shown', 'Clicks', 'Position'].map(function (x) { return h('th', null, x); }))),
        h('tbody', null, keys.slice(0, 50).map(function (k) {
          var p = sc.pages[k];
          return h('tr', null, h('td', null, /^\//.test(k) ? h('a', { href: siteUrl() + k, target: '_blank', rel: 'noopener' }, k === '/' ? 'Home' : k) : k),
            h('td', null, String(p.impressions)), h('td', null, String(p.clicks)), h('td', null, String(p.position)));
        }))) : h('p', { class: 'meta' }, 'No pages shown in this period yet.')));
    return els;
  }

  function onPageView(t) {
    if (t.none) return [h('div', { class: 'note' }, 'No search phrases are set for this website yet, so there is no page report.')];
    var pages = t.pages || [];
    var todo = pages.filter(function (p) { return p.problems.length; });
    var fine = pages.filter(function (p) { return !p.problems.length; });
    var els = [h('p', { class: 'meta' }, plural(pages.length, 'page', 'pages') + ' checked, ' + plural(todo.length, 'page', 'pages') + ' with something to look at. ' +
      plural(t.eventPages || 0, 'event page', 'event pages') + ' too (each event’s own page). As of the last site build' + (t.at ? ', ' + day(String(t.at).slice(0, 10)) : '') + '.')];
    var sc = t.console || {};
    var row = function (label, value, ok) {
      return h('tr', null, h('th', null, label), h('td', { class: ok === false ? 'bad-text' : null }, value || '–'));
    };
    todo.concat(fine).forEach(function (p) {
      var has = function (w) { return p.problems.every(function (x) { return x.indexOf(w) < 0; }); };
      els.push(h('div', { class: 'card' },
        h('h2', null, h('a', { href: siteUrl() + p.url, target: '_blank', rel: 'noopener' }, p.url === '/' ? 'Home' : p.url)),
        h('table', { class: 'h' }, h('tbody', null,
          row('Search phrase', p.keyword, p.keyword ? null : false),
          row('Search title', p.title + ' (' + p.title.length + ')', has('search title') && has('Search title')),
          row('Description', p.description + (p.description ? ' (' + p.description.length + ')' : ''), has('description') && has('Description')),
          row('Main heading', p.h1, has('main heading')),
          sc.pages ? row('In Google', sc.pages[p.url] ? plural(sc.pages[p.url].impressions, 'time', 'times') + ' shown, ' + plural(sc.pages[p.url].clicks, 'click', 'clicks') + ', position ' + sc.pages[p.url].position : 'Not shown in this period') : null)),
        p.problems.length ? h('ul', { class: 'seo-probs' }, p.problems.map(function (x) { return h('li', null, x); }))
          : h('p', { class: 'meta' }, 'All fine.')));
    });
    return els;
  }

  // Inbound links (SEO step 5, 26 Nov): the Link partners tab (admin/links.js; checked each
  // Monday by link-check.yml). Status, notes and email are stale-checked edits of one cell.
  async function loadLinks() {
    S.linksLoading = true;
    var r = await api('/admin/api/links');
    S.linksLoading = false;
    S.links = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'seo') render();
  }

  async function saveLink(p, field, value) {
    var r = await api('/admin/api/link-edit', { id: p.id, field: field, value: value, expected: p['_' + field] });
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); if (r.status === 409) S.links = null; render(); return; }
    p['_' + field] = r.json.value; p[field] = field === 'status' ? (r.json.value || 'To ask') : r.json.value;
    if (field === 'status' && r.json.value === 'Asked' && !p.asked_at) p.asked_at = S.state && S.state.today || '';
    if (S.linkEdit) delete S.linkEdit[p.id + field];
    toast(r.json.message || 'Saved');
    render();
  }

  async function linkCheckNow() {
    S.linkChecking = true; render();
    var r = await api('/admin/api/link-check-now', {});
    S.linkChecking = false;
    toast(r.ok ? r.json.message : (r.json.error || ('HTTP ' + r.status)), !r.ok);
    render();
  }

  async function linkAskDraft(p) {
    S.linkAsking = p.id; render();
    var r = await api('/admin/api/link-ask', { id: p.id });
    S.linkAsking = '';
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); render(); return; }
    p.request = Object.assign({}, p.request, { waiting: true });
    p.ask = { why: 'Not drafted: a draft to them is already waiting for you (Replies)' };
    toast(r.json.message || 'Draft requested');
    render();
  }

  // The request line on a row: waiting in Replies, sent, chased.
  function linkRequestLine(p) {
    var q = p.request || {};
    var bits = [];
    if (q.requestSent) bits.push('Request sent ' + day(q.requestSent));
    if (q.chaseSent) bits.push('chaser sent ' + day(q.chaseSent));
    if (q.waiting) bits.push((q.requestSent ? 'Chaser' : 'Request') + ' waiting for you in Replies');
    return bits.join(' · ');
  }

  var LINK_BADGE = { 'To ask': 'warn', Asked: 'info', Linking: 'ok', 'Link gone': 'bad' };

  // Why a partner needs Jon now ('' = it doesn't). 27 Nov, Jon: those needing attention at the top.
  function linkNeeds(p) {
    var q = p.request || {};
    if (p.status === 'Link gone') return 'Link gone: ask them to put it back';
    if (q.waiting) return 'Draft waiting for you in Replies';
    if (p.ask && p.ask.kind === 'chase') return 'Chaser due';
    if (p.ask && p.ask.kind === 'request') return 'Ready to ask';
    if (p.status === 'To ask' && !p.url) return 'Add their website address (in the Sheet)';
    if (p.status === 'To ask' && !p.email) return 'Add their email to ask them';
    return '';
  }

  // Sections, those needing attention first (27 Nov, Jon).
  var LINK_GROUPS = [
    { key: 'needs', title: 'Needs you' },
    { key: 'asked', title: 'Asked: waiting for them' },
    { key: 'linking', title: 'Linking to us' },
    { key: 'later', title: 'Not asked yet' },
    { key: 'closed', title: 'Declined or not now' },
  ];
  function linkGroup(p) {
    if (linkNeeds(p)) return 'needs';
    if (p.status === 'Asked') return 'asked';
    if (p.status === 'Linking') return 'linking';
    if (p.status === 'Declined' || p.status === 'Not now') return 'closed';
    return 'later';
  }

  function linksView() {
    var t = S.links;
    if (!t) {
      if (!S.linksLoading) loadLinks();
      return [h('p', { class: 'loading' }, 'Loading link partners…')];
    }
    if (t.error) return [errorNote(t, 'Inbound links')];
    var check = h('button', { class: 'btn', disabled: S.linkChecking ? 'disabled' : null, onclick: linkCheckNow }, S.linkChecking ? 'Starting…' : 'Check now');
    if (!t.made) return [h('div', { class: 'note' }, 'The Link partners list isn’t made yet: Check now makes it and checks every website (about two minutes).'), check];
    S.linkEdit = S.linkEdit || {};
    var c = t.counts || {};
    var last = t.partners.map(function (p) { return p.last_checked; }).filter(Boolean).sort().pop();
    var els = [h('div', { class: 'link-top' }, h('p', { class: 'meta' }, t.statuses.filter(function (k) { return c[k]; }).map(function (k) { return c[k] + ' ' + k.toLowerCase(); }).join(' · ') +
      '. ' + (last ? 'Last checked ' + day(last) + '; ' : '') + 'checked each Monday morning.'), check)];
    var rows = function (p) {
      var edit = function (field, label, multi) {
        var k = p.id + field;
        if (S.linkEdit[k] === undefined) {
          return h('button', { class: 'btn link', onclick: function () { S.linkEdit[k] = p[field]; render(); } }, label);
        }
        return h('div', { class: 'link-edit' },
          h(multi ? 'textarea' : 'input', { class: 'box', rows: multi ? '2' : null, value: S.linkEdit[k], 'aria-label': label,
            oninput: function (e) { S.linkEdit[k] = e.target.value; } }, multi ? S.linkEdit[k] : null),
          h('button', { class: 'btn', onclick: function () { saveLink(p, field, S.linkEdit[k]); } }, 'Save'),
          h('button', { class: 'btn link', onclick: function () { delete S.linkEdit[k]; render(); } }, 'Cancel'));
      };
      var found = p.status === 'Linking' || p.link_found_at;
      var sep = function () { return h('span', { class: 'lr-sep', 'aria-hidden': 'true' }, ' · '); };
      var bits = [];
      var add = function (x, cls) { if (!x) return; if (bits.length) bits.push(sep()); bits.push(h('span', { class: cls || null }, x)); };
      var why = linkNeeds(p);
      add(why, 'lr-why');
      add(p.type);
      add(p.url ? p.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') : 'no website address yet');
      if (p.url) {
        add(found && p.link_found_at ? ['Link found on: ', h('a', { href: p.link_found_at, target: '_blank', rel: 'noopener' }, p.link_found_at.replace(/^https?:\/\/(www\.)?/, ''))] : (p.check || 'Not checked yet'));
        if (p.last_checked) add('checked ' + day(p.last_checked));
      }
      if (p.asked_at && !(p.request && p.request.requestSent)) add('Asked ' + day(p.asked_at));
      add(linkRequestLine(p));
      if (p.email) add('Email: ' + p.email);
      if (p.notes) add('Notes: ' + p.notes, 'lr-notes');
      return h('div', { class: 'link-card link-row' },
        h('div', { class: 'lr-main' },
          h('h3', null, p.url ? h('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.name) : p.name,
            ' ', h('span', { class: 'badge ' + (LINK_BADGE[p.status] || '') }, p.status === 'Linking' ? '✓ Linking' : p.status)),
          h('span', { class: 'meta lr-meta' }, bits)),
        h('div', { class: 'lr-act' },
          p.ask && p.ask.kind ? h('button', { class: 'btn', disabled: S.linkAsking === p.id ? 'disabled' : null, onclick: function () { linkAskDraft(p); } },
            S.linkAsking === p.id ? 'Asking Holly…' : p.ask.kind === 'chase' ? 'Draft chaser' : 'Draft request') : null,
          h('select', { 'aria-label': 'Status for ' + p.name, title: 'Status', onchange: function (e) { saveLink(p, 'status', e.target.value); } },
            t.statuses.map(function (st) { return h('option', { value: st, selected: st === p.status ? 'selected' : null }, st); })),
          S.linkEdit[p.id + 'notes'] === undefined ? edit('notes', p.notes ? 'Edit notes' : 'Add notes', true) : null,
          S.linkEdit[p.id + 'email'] === undefined ? edit('email', p.email ? 'Change email' : 'Add email') : null),
        S.linkEdit[p.id + 'notes'] !== undefined ? edit('notes', 'Notes', true) : null,
        S.linkEdit[p.id + 'email'] !== undefined ? edit('email', 'Email') : null);
    };
    LINK_GROUPS.forEach(function (g) {
      var list = t.partners.filter(function (p) { return linkGroup(p) === g.key; });
      if (!list.length) return;
      els.push(h('div', { class: 'card link-group' + (g.key === 'needs' ? ' needs' : '') },
        h('h2', null, g.title + ' (' + list.length + ')'), list.map(rows)));
    });
    return els;
  }

  /* ---------------------------------------------------------- site visitors -- */

  // Saved days and months from the Visitors tab (admin/sitestats.js) plus today so far.
  async function loadVisitors() {
    S.svLoading = true;
    var r = await api('/admin/api/site-visitors');
    S.svLoading = false;
    S.sv = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'visitors') render();
  }

  // Where visitors come from: referrers, devices and countries over 7 or 30 days, live
  // from Cloudflare (admin/sources.js).
  async function loadSources(days) {
    S.srcDays = days;
    S.src = null;
    S.srcLoading = true;
    if (S.view === 'visitors') render();
    var r = await api('/admin/api/visitor-sources?days=' + days);
    S.srcLoading = false;
    if (S.srcDays !== days) return;
    S.src = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'visitors') render();
  }

  // Cloudflare gives two-letter country codes (GB); show the name where the browser knows it.
  function countryName(x) {
    if (!/^[A-Z]{2}$/.test(x)) return x;
    try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(x) || x; } catch (e) { return x; }
  }

  function sourcesCard() {
    var days = S.srcDays || 7;
    var t = S.src;
    if (!t && !S.srcLoading) loadSources(days);
    var head = h('div', { class: 'sv-src-head' },
      h('h2', null, 'Where visitors come from'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Period' }, [7, 30].map(function (n) {
        return h('button', { 'aria-pressed': n === days ? 'true' : 'false', onclick: function () { if (n !== days || !S.src) loadSources(n); } }, 'Last ' + n + ' days');
      })));
    if (!t) return h('div', { class: 'card' }, head, h('p', { class: 'loading' }, 'Loading…'));
    if (t.error) return h('div', { class: 'card' }, head, h('div', { class: 'note bad' }, 'Could not be read: ' + t.error));
    if (t.off) return h('div', { class: 'card' }, head, h('p', { class: 'meta' }, 'Not counted for this site yet.'));
    var table = function (title, rows, what, key) {
      var total = rows.reduce(function (a, x) { return a + x[key]; }, 0) || 1;
      return h('div', { class: 'sv-src' },
        h('h3', null, title),
        rows.length ? h('table', { class: 'h' },
          h('thead', null, h('tr', null, h('th', null, ''), h('th', null, what), h('th', null, ''))),
          h('tbody', null, rows.map(function (x) {
            var pc = Math.round(100 * x[key] / total);
            var label = x.path ? h('a', { href: siteUrl() + x.name, target: '_blank', rel: 'noopener' }, x.name === '/' ? 'Home' : x.name) : countryName(x.name);
            return h('tr', null, h('td', null, label), h('td', { class: 'run-t' }, String(x[key])),
              h('td', { class: 'sv-pc' }, h('span', { class: 'sv-pcbar', style: 'width:' + Math.max(2, Math.round(pc * 0.6)) + '%' }), h('span', null, pc + '%')));
          }))) : h('p', { class: 'meta' }, 'None counted.'));
    };
    return h('div', { class: 'card' }, head,
      h('p', { class: 'meta' }, plural(t.visits, 'visit') + ', ' + plural(t.views, 'page view') + ' in the last ' + t.days + ' days.'),
      t.newsletterError ? h('div', { class: 'note warn' }, 'Newsletter clicks could not be read: ' + t.newsletterError) : null,
      h('div', { class: 'sv-srcs' },
        table('Referrers', t.referrers || [], 'Visits', 'visits'),
        table('Landing pages', (t.landing || []).map(function (x) { return { name: x.name, visits: x.visits, views: x.views, path: true }; }), 'Visits', 'visits'),
        table('Devices', t.devices || [], 'Visits', 'visits'),
        table('Browsers', t.browsers || [], 'Visits', 'visits'),
        table('Operating systems', t.systems || [], 'Visits', 'visits'),
        table('Countries', t.countries || [], 'Visits', 'visits')),
      speedBlock(t.speed));
  }

  // Page speed: seconds for a page to finish loading for real visitors (Google counts speed in rankings).
  function speedBlock(sp) {
    var head = h('h3', null, 'Page speed');
    if (!sp) return null;
    if (sp.error) return h('div', { class: 'sv-speed' }, head, h('div', { class: 'note warn' }, 'Page speed could not be read: ' + sp.error));
    if (sp.median === null || sp.median === undefined) return h('div', { class: 'sv-speed' }, head, h('p', { class: 'meta' }, 'Not enough page loads measured yet.'));
    var s = function (x) { return x === null || x === undefined ? '–' : x.toFixed(1) + 's'; };
    var rate = function (x) { return x === null || x === undefined ? '' : x <= 2.5 ? 'good' : x <= 4 ? 'fair' : 'slow'; };
    return h('div', { class: 'sv-speed' }, head,
      h('p', null, 'Typical page: ', h('strong', null, s(sp.median)), '. Three in four pages load within ', h('strong', null, s(sp.p75)),
        ' (', h('span', { class: 'sv-rate ' + rate(sp.p75) }, rate(sp.p75)), '), from ' + plural(sp.loads, 'page load') + '.'),
      sp.slowest && sp.slowest.length ? h('table', { class: 'h' },
        h('thead', null, h('tr', null, ['Slowest pages', 'Typical', '3 in 4 within', 'Loads'].map(function (x) { return h('th', null, x); }))),
        h('tbody', null, sp.slowest.map(function (p) {
          return h('tr', null, h('td', null, h('a', { href: siteUrl() + p.path, target: '_blank', rel: 'noopener' }, p.path)),
            h('td', null, s(p.median)), h('td', null, h('span', { class: 'sv-rate ' + rate(p.p75) }, s(p.p75))), h('td', null, String(p.loads)));
        }))) : null);
  }

  function monthName(k) {
    return new Date(k + '-01T12:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }

  function visitorsView() {
    var t = S.sv;
    if (!t) {
      if (!S.svLoading) loadVisitors();
      return [h('p', { class: 'loading' }, 'Loading site visitors…')];
    }
    if (t.error) return [errorNote(t, 'Site visitors')];
    if (t.off) return [h('div', { class: 'note warn' }, 'Not set up: the Worker needs CF_ANALYTICS_TOKEN and CF_ACCOUNT_ID.')];
    var els = [];
    if (t.todayError) els.push(h('div', { class: 'note bad' }, 'Today so far could not be read: ' + t.todayError));
    var days = t.days || [];
    if (!days.length) { els.push(h('p', { class: 'empty' }, 'No days saved yet. Each night just after midnight the day before is saved.')); return els; }

    // Last 30 days as bars (oldest left; hover for numbers), then the last 14 in a table, newest first.
    var last = days.slice(0, 30);
    var max = Math.max.apply(null, last.map(function (x) { return x.views; }).concat([1]));
    els.push(h('div', { class: 'card' },
      h('h2', null, 'Page views by day'),
      h('div', { class: 'sv-bars', role: 'img', 'aria-label': 'Page views per day for the last ' + last.length + ' days' },
        last.slice().reverse().map(function (x) {
          return h('div', { class: 'sv-bar' + (x.today ? ' today' : ''), title: day(x.date) + (x.today ? ' (so far)' : '') + ': ' + plural(x.views, 'page view') + ', ' + plural(x.visits, 'visit') },
            h('span', { style: 'height:' + Math.max(2, Math.round(100 * x.views / max)) + '%' }));
        })),
      h('table', { class: 'h' },
        h('thead', null, h('tr', null, ['Day', 'Page views', 'Visits'].map(function (x) { return h('th', null, x); }))),
        h('tbody', null, last.slice(0, 14).map(function (x) {
          return h('tr', null, h('td', null, day(x.date) + (x.today ? ' (so far)' : '')), h('td', null, String(x.views)), h('td', null, String(x.visits)));
        })))));

    // Months, newest first; click one for its most viewed pages.
    var months = t.months || [];
    var pick = months.filter(function (m) { return m.month === S.svMonth; })[0] || months[0];
    els.push(h('div', { class: 'card' },
      h('h2', null, 'By month'),
      h('table', { class: 'h nlstats' },
        h('thead', null, h('tr', null, ['Month', 'Page views', 'Visits', 'Days', 'Busiest day'].map(function (x) { return h('th', null, x); }))),
        h('tbody', null, months.map(function (m) {
          var choose = function () { S.svMonth = m.month; render(); };
          return h('tr', { class: m === pick ? 'sel' : null, tabindex: '0', role: 'button', title: 'Show the top pages for this month',
            onclick: choose, onkeydown: function (e) { if (e.key === 'Enter') choose(); } },
            h('td', null, monthName(m.month)), h('td', null, String(m.views)), h('td', null, String(m.visits)), h('td', null, String(m.days)),
            h('td', null, m.busiest ? day(m.busiest.date) + ' (' + m.busiest.views + ')' : '–'));
        })))));
    if (pick) {
      els.push(h('div', { class: 'card' },
        h('h2', null, 'Most viewed pages: ' + monthName(pick.month)),
        pick.pages.length ? h('table', { class: 'h' }, h('tbody', null, pick.pages.map(function (p) {
          return h('tr', null, h('td', { class: 'run-t' }, String(p.views)), h('td', null, h('a', { href: siteUrl() + p.path, target: '_blank', rel: 'noopener' }, p.path)));
        }))) : h('p', { class: 'meta' }, 'No page views counted.')));
    }
    els.push(sourcesCard());
    els.push(h('p', { class: 'meta' }, 'Days run midnight to midnight UK time. A visit is one person’s session; page views count every page they open. Counted by Cloudflare without cookies, so some visitors who block it are missed. Each day is saved to the Visitors tab of the Sheet just after midnight.'));
    return els;
  }

  /* ------------------------------------------------------- newsletter draft -- */

  // The draft's meta: the newest seen (after a Refresh), else the one /api/state brought.
  function draftMetaOf(d) {
    var a = S.draftMeta || null;
    var b = d && d.draft && !d.draft.error ? d.draft : null;
    if (a && b) return str(a.as_of) >= str(b.as_of) ? a : b;
    return a || b;
  }

  // Refresh: runs newsletter-draft.yml, then checks every 15 seconds (up to 6 minutes) for
  // a newer draft and shows it.
  async function refreshDraft() {
    if (S.draftBusy) return;
    var before = str((draftMetaOf(S.data) || {}).as_of);
    var r = await api('/admin/api/draft-refresh', {});
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); return; }
    toast(r.json.message || 'Refreshing');
    pollDraft(before, 'Refreshing…');
  }

  // Rebuild (nothing sent) or Test send (the preview, with its Send button, to Jon only),
  // through decide(), after a confirm. Rebuild then watches for the new build as Refresh does.
  function nlConfirm(action, m) {
    var rebuild = action === 'rebuild';
    var btn = h('button', { class: 'btn primary', type: 'submit' }, rebuild ? 'Rebuild' : 'Test send');
    overlay(rebuild ? 'Rebuild the newsletter' : 'Test send', h('form', { onsubmit: async function (e) {
      e.preventDefault();
      btn.disabled = true;
      var before = str((draftMetaOf(S.data) || {}).as_of);
      var r = await api('/admin/api/newsletter', { action: action, issue_date: m.issue_date });
      closeOverlay();
      if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); return; }
      toast(r.json.message || 'Started');
      // After a Test send the draft is redone too (newsletter-draft.yml), bringing Send to all.
      pollDraft(before, rebuild ? 'Rebuilding…' : 'Test sending…', 40);
    } },
    h('p', null, rebuild
      ? 'Builds the ' + day(m.issue_date) + ' issue again with everything approved, including items that came in after the Wednesday deadline. Nothing is sent. Any Send button in an earlier preview stops working; use Test send for a new one.'
      : 'Sends the preview of the ' + day(m.issue_date) + ' issue, exactly as built, to your thelenches.org.uk inbox only, with the usual Send, Rebuild, Approve and Reject buttons. No subscriber and no test copy gets anything.'),
    h('div', { class: 'actions' }, btn)));
  }

  // Send to all (4 Nov, Jon): the preview email's Send decision from the panel (POST /admin/api/newsletter action send), for a
  // built issue that has had its Test send. The confirm shows when it was last rebuilt and tested
  // and when Rimmer last checked it; send.js refuses if the build, mode or count no longer match.
  var SEND_WORDS = { live: 'subscribers', canary: 'canary addresses', shadow: 'would-be recipients (shadow run: no emails)' };
  function canSend(m) {
    return !!(m && m.mode === 'frozen' && (m.status === 'tested' || m.status === 'shadow') && m.hash && SEND_WORDS[m.send_mode] && m.send_count !== undefined);
  }
  // After Send to all (5 Nov, Jon): the bar says the send has started and the button goes, for this
  // build (issue + hash), also after a reload (sessionStorage, guarded; the panel works without it).
  // Once the send finishes the draft moves on to next week's issue and the note goes with it.
  var SENT_KEY = 'lenches-nl-sent';
  function markSent(m) {
    S.nlSent = { issue_date: m.issue_date, hash: m.hash, count: m.send_count, mode: m.send_mode, at: new Date().toISOString() };
    try { window.sessionStorage.setItem(SENT_KEY, JSON.stringify(S.nlSent)); } catch (e) { /* not kept */ }
  }
  function sentFor(m) {
    if (!S.nlSent) { try { S.nlSent = JSON.parse(window.sessionStorage.getItem(SENT_KEY) || 'null'); } catch (e) { S.nlSent = null; } }
    var x = S.nlSent;
    return x && m && x.issue_date === m.issue_date && x.hash === m.hash ? x : null;
  }
  // Progress (5 Nov, Jon): /admin/api/send-progress every 15 seconds while the note shows (up to an
  // hour), redrawing only the note so the draft frame isn't reloaded.
  function sentNote(x) {
    var who = x.count + ' ' + (SEND_WORDS[x.mode] || 'subscribers');
    if (x.mode === 'shadow') {
      return h('div', { class: 'note ok sent-note' }, h('b', null, 'Shadow run started ✓ '), 'No emails go out; started ' + when(x.at) + '. Activity shows the "Newsletter build and send" run.');
    }
    var p = S.nlProgress && S.nlProgress.issue === x.issue_date ? S.nlProgress : null;
    if (!p || !p.done) watchSend(x);
    var line;
    if (p && p.done) {
      line = [h('b', null, 'Sent ✓ '), p.sent + ' of ' + (p.total || x.count) + ' sent' + (p.failed ? ', ' + p.failed + ' failed' : '') + (p.stuck ? ', ' + p.stuck + ' not sure (see the Sends tab)' : '') + (p.queued ? ', ' + p.queued + ' still waiting' : '') + '. This screen moves on to next week\'s draft shortly.'];
    } else if (p && p.total) {
      line = [h('b', null, 'Sending… '), p.sent + ' of ' + p.total + ' sent' + (p.failed ? ', ' + p.failed + ' failed' : '') + '; started ' + when(x.at) + '. It takes about a quarter of an hour.'];
    } else {
      line = [h('b', null, 'Send started ✓ '), 'The newsletter is going to ' + who + '; started ' + when(x.at) + '. The count appears here once the send gets going (a minute or two).'];
    }
    var total = p && p.total ? p.total : 0;
    var pct = total ? Math.round(100 * (p.sent + p.failed + p.stuck) / total) : 0;
    return h('div', { class: 'note ok sent-note' }, line,
      total ? h('div', { class: 'send-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, h('span', { style: 'width:' + pct + '%' })) : null);
  }
  function watchSend(x) {
    if (S.sendTimer) return;
    var tries = 0;
    var tick = async function () {
      tries += 1;
      var r = await api('/admin/api/send-progress?i=' + encodeURIComponent(x.issue_date) + '&m=' + encodeURIComponent(x.mode || 'live'));
      if (r.ok) {
        var changed = JSON.stringify(r.json) !== JSON.stringify(S.nlProgress);
        S.nlProgress = r.json;
        if (r.json.done) toast('Newsletter sent: ' + r.json.sent + ' of ' + r.json.total + (r.json.failed ? ', ' + r.json.failed + ' failed' : ''), !!r.json.failed);
        if (changed && S.view === 'draft') {
          var old = document.querySelector('.sent-note');
          if (old) { S.sendTimer = 'redraw'; old.replaceWith(sentNote(x)); }
        }
      }
      if ((r.ok && r.json.done) || tries >= 240) { S.sendTimer = null; return; }
      S.sendTimer = setTimeout(tick, 15000);
    };
    S.sendTimer = setTimeout(tick, 1000);
  }
  function sendConfirm(m) {
    var c = rimmerData();
    var checked = c && c.last ? str(c.last.newsletter) : '';
    var open = c && Array.isArray(c.open) ? c.open.filter(function (f) { return f.scope === 'newsletter'; }).length : 0;
    var stale = !checked || (str(m.built_at) && stampMs(checked) < stampMs(m.built_at));
    var who = m.send_count + ' ' + SEND_WORDS[m.send_mode];
    var btn = h('button', { class: 'btn primary', type: 'submit' }, m.send_mode === 'live' ? 'Yes, send to ' + m.send_count : 'Yes, go ahead');
    var row = function (k, v) { return h('li', null, h('b', null, k + ': '), v); };
    overlay('Send to all', h('form', { onsubmit: async function (e) {
      e.preventDefault();
      btn.disabled = true;
      var r = await api('/admin/api/newsletter', { action: 'send', issue_date: m.issue_date, hash: m.hash, count: m.send_count, mode: m.send_mode });
      closeOverlay();
      if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); return; }
      markSent(m);
      toast(r.json.message || 'Send started');
      render();
    } },
    h('p', null, h('b', null, 'Are you sure? '), 'This sends the ' + day(m.issue_date) + ' issue, exactly as built, to ' + who + '. It can\'t be undone.'),
    h('ul', { class: 'sum-l' },
      row('Last rebuilt', str(m.built_at) ? when(m.built_at) : 'not known'),
      row('Test send', str(m.tested_at) ? when(m.tested_at) : 'not known'),
      row('Rimmer last checked', checked ? when(checked) + ' · ' + plural(open, 'open finding') : 'not yet')),
    stale ? h('p', { class: 'note warn' }, checked ? 'Rimmer checked before the last rebuild: tap Check on his card first if you want him to read this build.' : 'Rimmer hasn\'t checked this issue: tap Check on his card first if you want him to.') : null,
    open ? h('p', { class: 'note warn' }, 'Rimmer has ' + plural(open, 'open finding') + ' on this issue.') : null,
    h('div', { class: 'actions' }, btn, h('button', { class: 'btn', type: 'button', onclick: closeOverlay }, 'Cancel'))));
  }

  // Checks every 15 seconds (default up to 6 minutes) for a draft newer than before.
  function pollDraft(before, label, maxTries) {
    S.draftBusy = label;
    render();
    var tries = 0;
    var tick = async function () {
      tries += 1;
      var m = await api('/admin/api/draft');
      var meta = m.ok && m.json.meta;
      if (meta && str(meta.as_of) > before) {
        S.draftMeta = meta;
        S.draftBusy = false;
        toast('Draft updated');
        render();
        return;
      }
      if (tries >= (maxTries || 24)) { S.draftBusy = false; toast('No new draft yet: see Activity for the Newsletter draft run', true); render(); return; }
      setTimeout(tick, 15000);
    };
    setTimeout(tick, 15000);
  }

  // Signed in? An expired Cloudflare Access sign-in sends /admin requests to its login page
  // (a redirect, or a refusal), which can't be shown in the frame ("blocked").
  async function checkDraftAuth() {
    S.draftAuth = 'checking';
    var out = false;
    try {
      var r = await fetch('/admin/api/draft', { credentials: 'same-origin', redirect: 'manual', headers: { 'x-site': SITE } });
      out = r.type === 'opaqueredirect' || r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400);
    } catch (e) {
      out = true;
    }
    S.draftAuth = out ? 'out' : 'ok';
    if (S.view === 'draft') render();
  }

  function draftView(d) {
    if (!S.draftAuth) checkDraftAuth();
    if (S.draftAuth === 'out') {
      return [h('div', { class: 'note warn' }, 'You\'ve been signed out of Cloudflare: reload the page to sign in again. ',
        h('button', { class: 'btn', onclick: function () { window.location.reload(); } }, 'Reload'))];
    }
    var m = draftMetaOf(d);
    var els = [];
    if (d.draft && d.draft.error) els.push(errorNote(d.draft, 'The Newsletter draft tab'));
    var counts = m ? [plural(m.events, 'event'), plural(m.notices, 'notice'), m.roads ? plural(m.roads, 'road item') : '', m.elsewhere ? plural(m.elsewhere, 'link') : '']
      .filter(Boolean).join(', ') : '';
    els.push(h('div', { class: 'card draft-bar' },
      h('div', null,
        h('h2', null, m ? 'Draft for ' + day(m.issue_date) : 'No draft yet'),
        m ? h('div', { class: 'meta' }, 'As of ' + when(m.as_of) + ' · ' + plural(m.items, 'item') + (counts ? ' (' + counts + ')' : '') +
          (m.held ? ' · ' + m.held + ' held as late, for next week' : '')) : h('div', { class: 'meta' }, 'Tap Refresh to make the first one.'),
        m && m.subscribers !== undefined ? h('div', { class: 'meta' }, plural(m.subscribers, 'subscriber') + ' on the list') : null,
        m && m.mode === 'frozen' && !canSend(m) && m.status === 'built' ? h('div', { class: 'meta' }, 'Test send first: Send to all shows once the preview has gone to you.') : null,
        sentFor(m) ? sentNote(sentFor(m)) : null,
        m ? h('div', { class: 'badges' }, m.mode === 'frozen'
          ? h('span', { class: 'badge ok' }, 'Built: as it will go out' + (m.status ? ' (' + m.status + ')' : ''))
          : h('span', { class: 'badge info' }, 'Live draft: changes as items are approved')) : null),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', disabled: S.draftBusy ? true : null, onclick: refreshDraft }, S.draftBusy || 'Refresh'),
        m ? h('button', { class: 'btn', disabled: S.draftBusy ? true : null, title: 'Build this issue again now; sends nothing', onclick: function () { nlConfirm('rebuild', m); } }, 'Rebuild') : null,
        m && m.mode === 'frozen' ? h('button', { class: 'btn', disabled: S.draftBusy ? true : null, title: 'Email the preview, with its Send button, to you only', onclick: function () { nlConfirm('test', m); } }, 'Test send') : null,
        canSend(m) && !sentFor(m) ? h('button', { class: 'btn send-all', disabled: S.draftBusy ? true : null, title: 'Send this built issue to every subscriber (asks first)', onclick: function () { sendConfirm(m); } }, m.send_mode === 'live' ? 'Send to all' : m.send_mode === 'canary' ? 'Canary send' : 'Shadow run') : null,
        m ? h('button', { class: S.draftEdit ? 'btn primary' : 'btn', title: 'Click an entry in the draft to change its wording or links (the website changes too)', 'aria-pressed': S.draftEdit ? 'true' : 'false',
          onclick: function () { S.draftEdit = !S.draftEdit; render(); } }, S.draftEdit ? 'Stop editing' : 'Edit text') : null,
        h('a', { class: 'btn link', href: withSite(S.draftEdit ? '/admin/draft-edit' : '/admin/draft'), target: '_blank', rel: 'noopener' }, 'Open in new tab'))));
    // Edit text (4 Nov, "edit everything"): the same draft with the entry editor in it.
    if (S.draftEdit) {
      els.push(h('div', { class: 'note' }, 'Editing: click an outlined entry in the draft to change its wording or links, then Save and publish. The website changes too.'
        + (m && m.mode === 'frozen' ? ' This issue is built, so it is rebuilt with each change: Test send again before Send to all.' : '')));
    }
    els.push(rimmerCard('Rimmer', ['newsletter'], [['newsletter', 'Check']],
      'Rimmer reads the issue as a villager would and lists anything wrong. He runs on Wednesday evening after the deadline; Check runs him now.'));
    // The subject line just above the issue (16 Dec, Jon: so he sees how the email opens before it goes).
    if (m && str(m.subject)) els.push(subjectCard(m));
    // The draft at its full height (3 Nov, Jon): the page scrolls as one, Rimmer's notes above it.
    els.push(S.draftAuth === 'ok'
      ? h('iframe', { class: 'draft-frame', src: withSite((S.draftEdit ? '/admin/draft-edit?v=' : '/admin/draft?v=') + encodeURIComponent(m ? str(m.as_of) : '0')),
        title: S.draftEdit ? 'Newsletter draft (editing)' : 'Newsletter draft', scrolling: 'no', onload: fitFrame })
      : h('p', { class: 'loading' }, 'Loading the draft…'));
    return els;
  }

  // Subject line card (16 Dec, Jon): the subject, plus Edit and Other options. A choice is saved to
  // Settings newsletter_subject ("issue date|words after the date", stale-checked) and the issue is
  // rebuilt (a built one, through the same Rebuild decision) or the draft refreshed (a live one).
  function subjectOptionsOf(m) {
    try { var o = JSON.parse(str(m.subject_options) || '[]'); return Array.isArray(o) ? o.filter(function (x) { return str(x); }) : []; } catch (e) { return []; }
  }
  function subjectCard(m) {
    var own = str(m.subject_own);
    var opts = subjectOptionsOf(m);
    var canEdit = !!str(m.subject_start);
    return h('div', { class: 'card draft-subject' },
      h('div', { class: 'subject-main' },
        h('span', { class: 'label' }, 'Subject line' + (own ? ' (your own words)' : '')),
        h('div', { class: 'subject' }, str(m.subject))),
      canEdit ? h('div', { class: 'actions' },
        h('button', { class: 'btn', disabled: S.draftBusy ? true : null, title: 'Write your own words after the date', onclick: function () { subjectEditor(m, 'edit'); } }, 'Edit'),
        opts.length ? h('button', { class: 'btn', disabled: S.draftBusy ? true : null, title: 'Pick another pair of events', onclick: function () { subjectEditor(m, 'pick'); } }, 'Other options') : null) : null);
  }
  function subjectEditor(m, mode) {
    var start = str(m.subject_start);
    var auto = str(m.subject_auto);
    var own = str(m.subject_own);
    var input = h('input', { type: 'text', class: 'subject-input', maxlength: '120', value: own || auto, 'aria-label': 'Words after the date', 'data-nofocus': mode === 'pick' ? '1' : null });
    var status = h('p', { class: 'meta' });
    async function save(words) {
      var value = words ? m.issue_date + '|' + words : '';
      status.textContent = 'Saving…';
      var r = await api('/admin/api/edit', { tab: 'Settings', key: '', field: 'newsletter_subject', expected: S.data.nlSubject || '', value: value });
      if (!r.ok) { status.textContent = ''; toast((r.json && r.json.error) || ('HTTP ' + r.status), true); return; }
      S.data.nlSubject = r.json.value;
      closeOverlay();
      var before = str((draftMetaOf(S.data) || {}).as_of);
      if (m.mode === 'frozen') {
        var b = await api('/admin/api/newsletter', { action: 'rebuild', issue_date: m.issue_date });
        if (!b.ok) { toast('Saved, but the Rebuild did not start: ' + ((b.json && b.json.error) || ('HTTP ' + b.status)) + '. Tap Rebuild.', true); return; }
        toast('Subject saved: rebuilding the issue (nothing is sent)');
        pollDraft(before, 'Rebuilding…', 40);
      } else {
        var f = await api('/admin/api/draft-refresh', {});
        if (!f.ok) { toast('Saved: tap Refresh to see it in the draft', true); return; }
        toast('Subject saved: refreshing the draft');
        pollDraft(before, 'Refreshing…');
      }
    }
    var pick = function (words) { return h('button', { class: 'btn subject-pick', type: 'button', onclick: function () { save(words === auto ? '' : words); } }, start + ' ' + words + (words === auto ? ' (automatic)' : '')); };
    var opts = subjectOptionsOf(m);
    overlay('Subject line', h('div', { class: 'subject-editor' },
      h('p', null, 'Pick one, or write your own words after the date. ' + (m.mode === 'frozen' ? 'The issue is rebuilt with it (nothing is sent), so Test send again before Send to all.' : 'The draft is refreshed with it.')),
      h('h3', null, 'Pick'),
      h('div', { class: 'subject-picks' }, auto ? pick(auto) : null, opts.map(pick)),
      h('h3', null, 'Your own words'),
      h('form', { onsubmit: function (e) { e.preventDefault(); var w = str(input.value).replace(/\s+/g, ' '); if (!w) { toast('Type some words, or pick one above', true); return; } save(w === auto ? '' : w); } },
        h('div', { class: 'subject-row' }, h('span', { class: 'subject-start' }, start), input),
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save'),
          own ? h('button', { class: 'btn', type: 'button', onclick: function () { save(''); } }, 'Back to automatic') : null)),
      status));
  }

  // Sizes the draft frame to its content (the frame has no scripts; the panel reads its height,
  // allowed because /admin/draft is same-origin with allow-same-origin and no allow-scripts).
  function fitFrame(e) {
    var f = e && e.target;
    try {
      var fit = function () { var d = f.contentDocument; if (d && d.documentElement) f.style.height = (d.documentElement.scrollHeight + 4) + 'px'; };
      fit(); setTimeout(fit, 400); setTimeout(fit, 1500);
    } catch (err) { /* left at its default height */ }
  }

  /* ------------------------------------------------------------- rimmer -- */

  // Rimmer (3 Nov; admin/rimmer.js, scripts/rimmer): a second Claude's findings on the next
  // newsletter, the listings pages and the whole site. Each finding: Fix… (Holly proposes one
  // change, then Apply / Discard), Send to Kryten, Dismiss. Check runs a check now.
  var CHECK_LABELS = { newsletter: 'Newsletter', listings: 'Listings pages', site: 'Whole site' };
  var FIX_BUSY = ['asked', 'applying'];
  // A fix ready for Apply: one Jon asked for ("proposed") or one Holly drafted with Rimmer's run ("offered", 4 Nov).
  var FIX_READY = ['proposed', 'offered'];
  var FIX_WORDS = { title: 'title', body: 'text', date: 'date', endDate: 'end date', expires: 'hidden from', link: 'link', link2: 'second link', remove: 'take it off the website' };
  var DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fixDate(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(v));
    if (!m) return '';
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
    return DAY_NAMES[d.getUTCDay()] + ' ' + (+m[3]) + ' ' + MONTH_NAMES[+m[2] - 1] + ' ' + m[1];
  }
  function fixJson(v) { try { return JSON.parse(v); } catch (e) { return null; } }
  // One side (Now / After) of a fix, in words: dates as "Sun 6 Dec 2026", links as "words" → address,
  // a removal as the entry and "Taken off the website".
  function fixSide(f, side) {
    var v = side === 'old' ? f.fix_old : f.fix_new;
    var fld = f.fix_field;
    if (fld === 'remove') {
      if (side === 'new') return h('b', { class: 'bad-text' }, 'Taken off the website');
      var o = fixJson(v) || {};
      var more = str(o.body || o.about || o.what || o.note || o.where);
      return [f.fix_label, more ? h('div', { class: 'meta' }, more.length > 160 ? more.slice(0, 159) + '…' : more) : null];
    }
    if (fld === 'date' || fld === 'endDate' || fld === 'expires') {
      if (!str(v)) return fld === 'endDate' ? 'None (a one-day event)' : 'None';
      return (fld === 'expires' ? 'Hidden from ' : '') + fixDate(v);
    }
    if (fld === 'link' || fld === 'link2') {
      var l = str(v) ? fixJson(v) : null;
      if (!l) return 'No link';
      return ['"' + str(l.text) + '"', h('div', { class: 'meta' }, '→ ' + str(l.url))];
    }
    return v;
  }
  function fixConfirm(f) {
    if (f.fix_field === 'remove') return 'Take this entry off the website?\n\n' + f.fix_label + '\n\nThe site rebuilds in a few minutes. If this week\'s newsletter is already built, Rebuild it afterwards.';
    var extra = f.fix_field === 'date' && /^Event/.test(f.fix_label) ? '\n\nThe event moves to its new date (its page link changes, so the newsletter may show it again).' : '';
    return 'Apply Holly\'s fix?\n\n' + f.fix_label + extra + '\n\nThe site rebuilds in a few minutes. If this week\'s newsletter is already built, Rebuild it afterwards.';
  }
  S.fixForm = S.fixForm || {};
  S.fixNote = S.fixNote || {};
  S.reviewForm = S.reviewForm || {};
  S.reviewNote = S.reviewNote || {};
  // Apply all ticked (5 Nov, Jon): the ready fixes Jon has ticked, by finding id.
  S.fixTick = S.fixTick || {};
  // Any finding not being worked on can be ticked (Send to Kryten / Dismiss); Apply takes the ready ones.
  function tickable(f) { return FIX_BUSY.indexOf(f.fix_status) < 0; }
  function tickedIn(list) {
    return list.filter(function (f) { return S.fixTick[f.id] && tickable(f); });
  }
  function readyIn(list) { return list.filter(function (f) { return FIX_READY.indexOf(f.fix_status) >= 0; }); }
  function findingWhere(f) { return [f.scope === 'newsletter' ? 'Newsletter' : f.page, f.where].filter(Boolean).join(' · '); }
  async function applyTicked(list) {
    var picked = readyIn(tickedIn(list));
    if (!picked.length || S.batchBusy) return;
    var lines = picked.map(function (f) { return '• ' + f.fix_label + (f.fix_field === 'remove' ? ' (take it off the website)' : f.fix_field ? ' (' + (FIX_WORDS[f.fix_field] || f.fix_field) + ')' : ''); });
    if (!window.confirm('Apply ' + plural(picked.length, 'fix', 'fixes') + ' together?\n\n' + lines.join('\n') + '\n\nThe site rebuilds once, in a few minutes. If this week\'s newsletter is already built, Rebuild it afterwards.')) return;
    S.batchBusy = true; render();
    var r = await api('/admin/api/rimmer-apply-many', { items: picked.map(function (f) { return { id: f.id, expected: f.fix_status }; }) });
    S.batchBusy = false;
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); if (r.status === 409) { S.rimmer = null; } render(); return; }
    (r.json.applied || []).forEach(function (id) { replaceFinding(id, { fix_status: 'applying' }); delete S.fixTick[id]; });
    toast(r.json.message || 'Applying', !!(r.json.skipped || []).length);
    if ((r.json.skipped || []).length) S.rimmer = null;
    render();
    watchFixes();
  }
  // Send to Kryten / Dismiss for every ticked finding (5 Nov, Jon): the same one-at-a-time
  // stale-checked writes as the single buttons, in turn; any that fail are named.
  async function closeTicked(list, what) {
    var picked = tickedIn(list);
    if (!picked.length || S.batchBusy) return;
    var verb = what === 'kryten' ? 'Send ' + plural(picked.length, 'finding', 'findings') + ' to Kryten?' : 'Dismiss ' + plural(picked.length, 'finding', 'findings') + '? Rimmer won\'t raise them again.';
    if (!window.confirm(verb + '\n\n' + picked.map(function (f) { return "• " + findingWhere(f); }).join('\n'))) return;
    S.batchBusy = true; render();
    var failed = 0;
    for (var i = 0; i < picked.length; i += 1) {
      var f = picked[i];
      var note = str(S.fixNote[f.id]);
      var r = await api(what === 'kryten' ? '/admin/api/rimmer-kryten' : '/admin/api/rimmer-dismiss', what === 'kryten' ? { id: f.id, note: note } : { id: f.id });
      if (!r.ok) { failed += 1; continue; }
      S.rimmer.open = S.rimmer.open.filter(function (x) { return x.id !== f.id; });
      if (what === 'kryten') S.rimmer.kryten = [Object.assign({}, f, { fix_note: note })].concat(S.rimmer.kryten || []);
      delete S.fixTick[f.id]; delete S.fixForm[f.id]; delete S.fixNote[f.id];
    }
    S.batchBusy = false;
    var done = picked.length - failed;
    toast((what === 'kryten' ? 'Sent to Kryten: ' : 'Dismissed: ') + done + (failed ? '; ' + failed + ' changed meanwhile, so left as they were' : ''), !!failed);
    if (failed) S.rimmer = null;
    render();
  }
  // The bar above a card's findings when two or more can be ticked: Tick all, Apply ticked fixes
  // (ready fixes only), Send ticked to Kryten, Dismiss ticked.
  function batchBar(list) {
    var can = list.filter(tickable);
    if (can.length < 2) return null;
    var t = tickedIn(can);
    var nFix = readyIn(t).length;
    var all = t.length === can.length;
    var busy = S.batchBusy ? true : null;
    return h('div', { class: 'batch-bar' },
      h('span', { class: 'meta' }, t.length ? plural(t.length, 'finding', 'findings') + ' ticked' + (nFix ? ' (' + plural(nFix, 'fix', 'fixes') + ' ready)' : '') : 'Tick findings to deal with several at once.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn link', onclick: function () { can.forEach(function (f) { if (all) delete S.fixTick[f.id]; else S.fixTick[f.id] = true; }); render(); } }, all ? 'Untick all' : 'Tick all'),
        h('button', { class: 'btn primary', disabled: !nFix || busy, title: 'Makes every ticked fix Holly has ready in one go, with one site rebuild',
          onclick: function () { applyTicked(can); } }, S.batchBusy ? 'Working…' : 'Apply ticked fixes' + (nFix ? ' (' + nFix + ')' : '')),
        h('button', { class: 'btn', disabled: !t.length || busy, title: 'For anything needing judgement or code; any note you typed goes with it',
          onclick: function () { closeTicked(can, 'kryten'); } }, 'Send ticked to Kryten' + (t.length ? ' (' + t.length + ')' : '')),
        h('button', { class: 'btn', disabled: !t.length || busy, title: 'Close them; Rimmer won\'t raise them again',
          onclick: function () { closeTicked(can, 'dismiss'); } }, 'Dismiss ticked' + (t.length ? ' (' + t.length + ')' : ''))));
  }
  async function loadRimmer() {
    S.ckLoading = true;
    var r = await api('/admin/api/rimmer');
    S.ckLoading = false;
    S.rimmer = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'summary' || S.view === 'draft' || S.view === 'health') render();
    watchFixes();
  }
  function rimmerData() {
    if (!S.rimmer && !S.ckLoading) loadRimmer();
    return S.rimmer;
  }
  // While Holly is drafting or applying a fix, look again every 10 seconds (up to 6 minutes);
  // re-draw only when something changed, so a half-typed instruction isn't lost.
  function watchFixes() {
    var busy = S.rimmer && Array.isArray(S.rimmer.open) && S.rimmer.open.some(function (f) { return FIX_BUSY.indexOf(f.fix_status) >= 0; });
    if (!busy || S.fixTimer) return;
    var tries = 0;
    var tick = async function () {
      tries += 1;
      var c = await api('/admin/api/rimmer');
      if (c.ok && JSON.stringify(c.json) !== JSON.stringify(S.rimmer)) {
        var was = S.rimmer;
        S.rimmer = c.json;
        (was.open || []).forEach(function (o) {
          var now = c.json.open.filter(function (x) { return x.id === o.id; })[0];
          if (o.fix_status === 'asked' && now && now.fix_status !== 'asked') toast(now.fix_status === 'proposed' ? 'Holly has a fix ready to check' : 'Holly couldn\'t fix that one: see why', now.fix_status !== 'proposed');
          if (o.fix_status === 'applying' && !now) toast('Fix applied: the site and draft update in a few minutes');
          if (o.fix_status === 'applying' && now && now.fix_status === 'failed') toast('The fix wasn\'t applied: see why', true);
        });
        render();
      }
      var still = S.rimmer && Array.isArray(S.rimmer.open) && S.rimmer.open.some(function (f) { return FIX_BUSY.indexOf(f.fix_status) >= 0; });
      if (still && tries < 36) { S.fixTimer = setTimeout(tick, 10000); return; }
      S.fixTimer = null;
      if (still) toast('Holly is taking a while: look again later (Activity shows the Rimmer fix run).', true);
    };
    S.fixTimer = setTimeout(tick, 10000);
  }
  async function runCheck(scope) {
    if (S.ckBusy) return;
    S.ckBusy = scope; render();
    var r = await api('/admin/api/rimmer-run', { scope: scope });
    if (!r.ok) { S.ckBusy = ''; render(); toast(r.json.error || ('HTTP ' + r.status), true); return; }
    toast(r.json.message || 'Checking');
    // Watch for this scope's new run (up to 10 minutes), then show its findings.
    var before = str(((S.rimmer || {}).last || {})[scope]);
    var tries = 0;
    var poll = async function () {
      tries += 1;
      var c = await api('/admin/api/rimmer');
      if (c.ok && str((c.json.last || {})[scope]) !== before) {
        S.rimmer = c.json; S.ckBusy = '';
        var n = c.json.open.filter(function (f) { return f.scope === scope; }).length;
        toast(CHECK_LABELS[scope] + ' checked: ' + (n ? plural(n, 'finding') : 'nothing found'));
        render(); return;
      }
      if (tries >= 40) { S.ckBusy = ''; render(); toast('The check is taking a while: look again later (Activity shows the Rimmer run).', true); return; }
      setTimeout(poll, 15000);
    };
    setTimeout(poll, 20000);
  }
  function replaceFinding(id, fields) {
    S.rimmer.open = S.rimmer.open.map(function (x) { return x.id === id ? Object.assign({}, x, fields) : x; });
  }
  async function dismissFinding(f) {
    var r = await api('/admin/api/rimmer-dismiss', { id: f.id });
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); return; }
    S.rimmer.open = S.rimmer.open.filter(function (x) { return x.id !== f.id; });
    toast(r.json.message || 'Dismissed');
    render();
  }
  async function krytenFinding(f) {
    var note = str(S.fixNote[f.id]);
    var r = await api('/admin/api/rimmer-kryten', { id: f.id, note: note });
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); return; }
    S.rimmer.open = S.rimmer.open.filter(function (x) { return x.id !== f.id; });
    S.rimmer.kryten = [Object.assign({}, f, { fix_note: note })].concat(S.rimmer.kryten || []);
    delete S.fixForm[f.id]; delete S.fixNote[f.id];
    toast(r.json.message || 'Sent to Kryten');
    render();
  }
  async function fixOp(f, op) {
    if (op === 'apply' && !window.confirm(fixConfirm(f))) return;
    var note = op === 'propose' ? str(S.fixNote[f.id]) : '';
    var r = await api('/admin/api/rimmer-fix', { id: f.id, op: op, note: note, expected: f.fix_status });
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); if (r.status === 409) { S.rimmer = null; render(); } return; }
    replaceFinding(f.id, Object.assign({ fix_status: r.json.value }, op === 'propose' ? { fix_note: note } : {}));
    if (op === 'propose') delete S.fixForm[f.id];
    toast(r.json.message || 'Done');
    render();
    watchFixes();
  }
  function fixForm(f) {
    var box = h('textarea', { class: 'f', rows: 3, maxlength: 600, placeholder: 'Optional: what should it say? e.g. "Fran\'s number is 01386 …". Leave blank to use Rimmer\'s suggestion.',
      'aria-label': 'What should change', oninput: function (e) { S.fixNote[f.id] = e.target.value; } }, S.fixNote[f.id] || '');
    return h('div', { class: 'fix-form' }, box,
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: function () { fixOp(f, 'propose'); } }, 'Ask Holly for a fix'),
        h('button', { class: 'btn', title: 'For anything needing judgement or code; your words above go with it', onclick: function () { krytenFinding(f); } }, 'Send to Kryten'),
        h('button', { class: 'btn link', onclick: function () { delete S.fixForm[f.id]; render(); } }, 'Cancel')));
  }
  function fixPanel(f) {
    var st = f.fix_status;
    if (st === 'asked') return h('div', { class: 'note info' }, 'Holly is finding the entry and drafting a fix…');
    if (st === 'applying') return h('div', { class: 'note info' }, 'Applying the fix… the site rebuilds in a few minutes.');
    if (FIX_READY.indexOf(st) >= 0) {
      return h('div', { class: 'fix-proposal' },
        h('div', null, h('b', null, st === 'offered' ? 'Holly\'s fix (drafted with Rimmer\'s check): ' : 'Holly\'s fix: '),
          f.fix_label + (f.fix_field ? ' (' + (FIX_WORDS[f.fix_field] || f.fix_field) + ')' : '')),
        h('div', { class: 'fix-diff' },
          h('div', { class: 'fix-old' }, h('span', { class: 'meta' }, 'Now'), h('div', null, fixSide(f, 'old'))),
          h('div', { class: 'fix-new' + (f.fix_field === 'remove' ? ' fix-remove' : '') }, h('span', { class: 'meta' }, 'After'), h('div', null, fixSide(f, 'new')))),
        f.fix_reason ? h('div', { class: 'meta' }, f.fix_reason + (f.fix_field === 'date' && /^Event/.test(f.fix_label) ? ' (The file is renamed to match.)' : '')) : null,
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: function () { fixOp(f, 'apply'); } }, f.fix_field === 'remove' ? 'Apply (remove it)' : 'Apply'),
          h('button', { class: 'btn', title: 'Throw this fix away; the finding stays open', onclick: function () { fixOp(f, 'discard'); } }, 'Discard fix'),
          h('button', { class: 'btn link', title: 'Tell Holly what it should say and she drafts again', onclick: function () { S.fixForm[f.id] = true; render(); } }, 'Ask again…'),
          h('button', { class: 'btn link', title: 'For anything needing judgement or code', onclick: function () { krytenFinding(f); } }, 'Send to Kryten'),
          h('button', { class: 'btn link', title: 'Close this finding; Rimmer won\'t raise it again', onclick: function () { dismissFinding(f); } }, 'Dismiss')),
        S.fixForm[f.id] ? fixForm(f) : null);
    }
    var why = (st === 'cannot' || st === 'failed') && f.fix_reason
      ? h('div', { class: 'note warn' }, (st === 'failed' ? 'Not applied: ' : 'Holly couldn\'t fix it: ') + f.fix_reason) : null;
    return [why, S.fixForm[f.id] ? fixForm(f) : null];
  }
  function findingEl(f) {
    var busy = FIX_BUSY.indexOf(f.fix_status) >= 0;
    return h('div', { class: 'finding' },
      busy ? null : h('label', { class: 'fix-tick' },
        h('input', { type: 'checkbox', 'aria-label': 'Tick this finding', checked: S.fixTick[f.id] ? true : null, onchange: function (e) { if (e.target.checked) S.fixTick[f.id] = true; else delete S.fixTick[f.id]; render(); } }),
        ' Tick'),
      h('div', null, h('span', { class: 'badge ' + (f.severity === 'problem' ? 'bad' : 'warn') }, f.severity === 'problem' ? 'Problem' : 'Check'), ' ',
        h('b', null, [f.scope === 'newsletter' ? '' : f.page, f.where].filter(Boolean).join(' · '))),
      h('div', null, f.problem),
      f.quote ? h('div', { class: 'meta' }, '"' + f.quote + '"') : null,
      f.suggestion ? h('div', { class: 'meta' }, 'Suggested fix: ' + f.suggestion) : null,
      fixPanel(f),
      busy || FIX_READY.indexOf(f.fix_status) >= 0 || S.fixForm[f.id] ? null : h('div', { class: 'actions' },
        h('button', { class: 'btn', title: 'Holly finds the entry and proposes a change for you to check', onclick: function () { S.fixForm[f.id] = true; render(); } }, 'Fix…'),
        h('button', { class: 'btn link', title: 'For anything needing judgement or code', onclick: function () { krytenFinding(f); } }, 'Send to Kryten'),
        h('button', { class: 'btn link', title: 'Close this finding; Rimmer won\'t raise it again', onclick: function () { dismissFinding(f); } }, 'Dismiss')));
  }
  // Kryten's changes to check (10 Dec, Jon): findings Kryten dealt with in his evening session.
  // Looks good closes it; Not right… sends it back with Jon's note (undo, or what's wrong).
  async function reviewOp(f, op) {
    var note = op === 'redo' ? str(S.reviewNote[f.id]) : '';
    var r = await api('/admin/api/rimmer-review', { id: f.id, op: op, note: note });
    if (!r.ok) { toast(r.json.error || ('HTTP ' + r.status), true); if (r.status === 409) { S.rimmer = null; render(); } return; }
    S.rimmer.review = (S.rimmer.review || []).filter(function (x) { return x.id !== f.id; });
    if (op === 'redo') S.rimmer.kryten = [Object.assign({}, f, { fix_note: 'Jon: ' + note })].concat(S.rimmer.kryten || []);
    delete S.reviewForm[f.id]; delete S.reviewNote[f.id];
    toast(r.json.message || 'Done');
    render();
  }
  function reviewEl(f) {
    var changed = !!f.kryten_pr;
    var form = S.reviewForm[f.id] ? h('div', { class: 'fix-form' },
      h('textarea', { class: 'f', rows: 3, maxlength: 600, placeholder: 'What\'s wrong? e.g. "Undo it" or "The time is 7.30pm, not 7pm".',
        'aria-label': 'What is wrong', oninput: function (e) { S.reviewNote[f.id] = e.target.value; } }, S.reviewNote[f.id] || ''),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onclick: function () { reviewOp(f, 'redo'); } }, 'Send back to Kryten'),
        h('button', { class: 'btn link', onclick: function () { delete S.reviewForm[f.id]; render(); } }, 'Cancel'))) : null;
    return h('div', { class: 'finding review' },
      h('div', null, h('span', { class: 'badge ' + (changed ? 'ok' : 'info') }, changed ? 'Kryten changed it' : 'Kryten didn\'t change it'), ' ',
        h('b', null, [f.scope === 'newsletter' ? 'Newsletter' : f.page, f.where].filter(Boolean).join(' · '))),
      h('div', { class: 'meta' }, 'Rimmer: ' + f.problem + (f.quote ? ' ("' + f.quote + '")' : '')),
      h('div', { class: 'kryten-change' }, f.kryten_change || '(no note)'),
      h('div', { class: 'meta' }, f.kryten_at ? when(f.kryten_at) : '',
        changed ? [f.kryten_at ? ' · ' : '', h('a', { href: f.kryten_pr, target: '_blank', rel: 'noopener' }, 'See exactly what changed')] : null),
      form ? form : h('div', { class: 'actions' },
        h('button', { class: 'btn primary', title: changed ? 'The change is right: close this finding' : 'Fine as it is: close this finding; Rimmer won\'t raise it again', onclick: function () { reviewOp(f, 'ok'); } }, changed ? 'Looks good' : 'OK'),
        h('button', { class: 'btn', title: 'Tell Kryten what is wrong (or "undo it"); he deals with it this evening', onclick: function () { S.reviewForm[f.id] = true; render(); } }, changed ? 'Not right…' : 'Reply…')));
  }
  function checkButton(scope, label) {
    return h('button', { class: 'btn', disabled: S.ckBusy ? true : null, title: 'Rimmer reads it now and lists any problems here; he changes nothing',
      onclick: function () { runCheck(scope); } }, S.ckBusy === scope ? 'Checking…' : label);
  }
  // How to use the card and what its words mean (Jon, 4 Nov: every screen explains itself).
  function rimmerHelp() {
    var li = function (b, t) { return h('li', null, h('b', null, b), ' ' + t); };
    return h('details', { class: 'help' }, h('summary', null, 'How this works'),
      h('p', null, 'Rimmer reads what readers see and lists anything that looks wrong. He changes nothing himself. Where the words are in a listing Holly can change, she drafts a fix in the same run, so most findings arrive with one ready for you to check.'),
      h('ul', null,
        li('Problem', 'Rimmer is sure it is wrong.'),
        li('Check', 'it may be wrong: have a look.'),
        li('Now / After', 'the entry as it is, and as it would be with Holly\'s fix. A fix changes one thing: some wording, an event\'s date or end date, the date a notice is hidden from, a link, or takes a whole entry off the website.'),
        li('Apply', 'makes the change (after you confirm); the website rebuilds in a few minutes. If this week\'s newsletter is already built, tap Rebuild on the draft afterwards.'),
        li('Tick', 'to deal with several findings at once: tick them (or Tick all), then Apply ticked fixes (the ticked ones with a fix ready, all made in one go with one website rebuild), Send ticked to Kryten or Dismiss ticked. One that changed meanwhile is skipped and the rest still go ahead.'),
        li('Discard fix', 'throws Holly\'s fix away but keeps the finding open.'),
        li('Fix… / Ask again…', 'type what it should say (a phone number, the right date, the web address) and Holly drafts again. She never adds details nobody gave her, and official statements only get typos corrected.'),
        li('Holly couldn\'t fix it', 'says why; usually she needs a detail from you, or it is something only Kryten can change.'),
        li('Send to Kryten', 'for anything needing judgement or code; your note goes with it. A finding Holly couldn\'t fix goes to Kryten by itself.'),
        li('Kryten\'s changes to check', 'Kryten works through what was sent to him each evening at 20:47 and says here what he changed (or why he didn\'t). See exactly what changed opens the change on GitHub. Looks good (or OK) closes it; Not right… (or Reply…) sends it back with your note, and he undoes or redoes it the next evening. If he changed an emailed submission, the sender\'s note waits in Approvals for your Approve.'),
        li('Dismiss', 'closes the finding; Rimmer won\'t raise it again.')),
      h('p', { class: 'meta' }, 'Rimmer checks the newsletter on Wednesday evenings (and that it agrees with the website\'s Events, Notices, Roads and Regular activities pages), the listings pages on Sundays and the whole site on the 1st of each month; the Check buttons run him now. A newer check replaces findings you haven\'t acted on.'));
  }
  // A card of findings for the given scopes, with Check buttons (and, when asked, the list sent to Kryten).
  function rimmerCard(title, scopes, buttons, intro, showKryten) {
    var c = rimmerData();
    var lastRun = c && c.last ? scopes.map(function (sc) { return c.last[sc] ? CHECK_LABELS[sc] + ' last checked ' + when(c.last[sc]) : ''; }).filter(Boolean).join(' · ') : '';
    var list = c && Array.isArray(c.open) ? c.open.filter(function (f) { return scopes.indexOf(f.scope) >= 0; }) : [];
    var kr = showKryten && c && Array.isArray(c.kryten) ? c.kryten : [];
    var rv = c && Array.isArray(c.review) ? c.review.filter(function (f) { return scopes.indexOf(f.scope) >= 0; }) : [];
    var reviewList = rv.length ? h('div', { class: 'kryten-list' }, h('h3', null, 'Kryten\'s changes to check (' + rv.length + ')'), rv.map(reviewEl)) : null;
    // Nothing to show (4 Nov, Jon): one short row, the intro left out, How this works still there.
    if (c && !c.error && !list.length && !kr.length && !rv.length) {
      return h('div', { class: 'card rimmer compact' },
        h('div', { class: 'intro-row' },
          h('div', { class: 'intro-wrap' }, h('h2', null, title + ' (0)'),
            h('div', { class: 'meta' }, lastRun ? 'Nothing found · ' + lastRun : 'Not checked yet.')),
          h('div', { class: 'actions' }, buttons.map(function (b) { return checkButton(b[0], b[1]); }))),
        rimmerHelp());
    }
    return h('div', { class: 'card rimmer' },
      h('div', { class: 'intro-row' }, h('h2', null, title + (c && !c.error ? ' (' + list.length + ')' : '')),
        h('div', { class: 'actions' }, buttons.map(function (b) { return checkButton(b[0], b[1]); }))),
      intro ? h('p', { class: 'meta' }, intro) : null,
      rimmerHelp(),
      reviewList,
      !c ? h('p', { class: 'meta' }, 'Loading…') : c.error ? errorNote(c, 'The Rimmer tab')
        : list.length ? [batchBar(list), list.map(findingEl)] : h('p', { class: 'meta' }, lastRun ? 'Nothing found.' : 'Not checked yet.'),
      lastRun ? h('p', { class: 'meta' }, lastRun) : null,
      kr.length ? h('div', { class: 'kryten-list' }, h('h3', null, 'Sent to Kryten (' + kr.length + ')'),
        h('ul', { class: 'sum-l' }, kr.map(function (f) {
          return h('li', null, [f.scope === 'newsletter' ? 'Newsletter' : f.page, f.where].filter(Boolean).join(' · ') + ': ' + f.problem,
            f.fix_note ? h('span', { class: 'meta' }, ' · Your note: ' + f.fix_note) : null);
        }))) : null);
  }

  /* ------------------------------------------------------------- summary -- */

  // /admin/api/summary: the sections not in /api/state (admin/summary.js).
  async function loadSummary() {
    S.sLoading = true;
    var r = await api('/admin/api/summary');
    S.sLoading = false;
    S.summary = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    if (S.view === 'summary') render();
  }

  function go(view, tab) {
    return function () {
      S.view = view;
      if (tab) { S.cTab = tab; S.outreach = null; S.orgs = null; }
      closeOverlay(); render(); window.scrollTo(0, 0);
    };
  }

  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); };
  function stampMs(s) {
    var v = str(s);
    var t = Date.parse(/T/.test(v) ? v : v.replace(' ', 'T'));
    return isNaN(t) ? NaN : t;
  }
  // "5 min", "3 hours", "2 days" since a Sheet stamp ('' if unreadable).
  function age(s) {
    var t = stampMs(s);
    if (isNaN(t)) return '';
    var m = Math.max(0, (Date.now() - t) / 60000);
    if (m < 60) return plural(Math.round(m), 'min', 'min');
    if (m < 1440) return plural(Math.round(m / 60), 'hour');
    return plural(Math.floor(m / 1440), 'day');
  }
  // "1 day 4 hours", "3 hours 10 min" until an instant ('' once passed).
  function until(iso) {
    var m = Math.floor((Date.parse(iso) - Date.now()) / 60000);
    if (!(m > 0)) return '';
    if (m < 60) return plural(m, 'min', 'min');
    var hrs = Math.floor(m / 60);
    if (hrs < 24) return plural(hrs, 'hour') + (m % 60 ? ' ' + plural(m % 60, 'min', 'min') : '');
    return plural(Math.floor(hrs / 24), 'day') + (hrs % 24 ? ' ' + plural(hrs % 24, 'hour') : '');
  }
  function dayRange(a, b) { return str(b) && str(b) !== str(a) ? day(a) + ' to ' + day(b) : day(a); }

  // One section: a heading that opens its screen (go, a URL, or nothing), then lines,
  // or "Nothing waiting". max: lines shown before "and N more".
  async function reviewSignup(r, btn) {
    if (btn) btn.disabled = true;
    var res = await api('/admin/api/signup-reviewed', { id: r.id });
    if (!res.ok) {
      if (btn) btn.disabled = false;
      alert(res.json.error || 'Could not save');
      return;
    }
    S.done['signup:' + r.id] = 'Reviewed';
    render();
  }
  function sumCard(title, open, lines, opts) {
    var o = opts || {};
    var list = (lines || []).filter(Boolean);
    var shown = o.max ? list.slice(0, o.max) : list;
    var head = typeof open === 'function'
      ? h('button', { class: 'sum-h', onclick: open }, title, h('span', { 'aria-hidden': 'true' }, ' →'))
      : open ? h('a', { class: 'sum-h', href: open, target: '_blank', rel: 'noopener' }, title, h('span', { 'aria-hidden': 'true' }, ' ↗'))
        : h('span', { class: 'sum-h' }, title);
    return h('div', { class: 'card sum' }, h('h2', null, head),
      o.top || null,
      list.length ? h('ul', { class: 'sum-l' }, shown.map(function (l) { return h('li', null, l); })) : (o.top ? null : h('p', { class: 'meta' }, o.empty || 'Nothing waiting')),
      list.length > shown.length ? (o.more ? moreToggle(list.slice(shown.length)) : h('p', { class: 'meta' }, 'and ' + (list.length - shown.length) + ' more')) : null);
  }
  // A "Show N more" button that unfolds the rest of a summary list in place.
  function moreToggle(rest) {
    var extra = h('ul', { class: 'sum-l', hidden: true }, rest.map(function (l) { return h('li', null, l); }));
    var btn = h('button', { class: 'btn link', onclick: function () {
      extra.hidden = !extra.hidden;
      btn.textContent = extra.hidden ? 'Show ' + rest.length + ' more' : 'Show fewer';
    } }, 'Show ' + rest.length + ' more');
    return h('div', null, extra, btn);
  }
  function line(main, meta, badges) {
    return [h('span', null, main), meta ? h('span', { class: 'meta' }, ' · ' + meta) : null,
      (badges || []).filter(Boolean).map(function (b) { return [' ', h('span', { class: 'badge ' + (b[1] || '') }, b[0])]; })];
  }
  function loadingNote(sm, what) {
    if (!sm) return h('p', { class: 'meta' }, 'Loading…');
    if (sm.error) return errorNote(sm, what);
    return null;
  }

  var ISSUE_STATES = {
    '': ['Not built yet: it builds on Thursday morning', ''], built: ['Built: the preview is on its way', ''],
    tested: ['Preview emailed: waiting for your tap', 'warn'], shadow: ['Shadow copy only', ''],
    sending: ['Sending now', 'info'], sent: ['Sent', 'ok'], failed: ['The build failed: see Activity', 'bad']
  };

  function summaryView(d) {
    var sm = S.summary;
    if (!sm && !S.sLoading) loadSummary();
    var all = sm && !sm.error ? sm : null;
    var els = [];
    var hol = d.holiday || {};
    if (hol.on) {
      els.push(h('div', { class: 'note bad sum-hol' }, h('b', null, 'Holiday mode is ON. '),
        'The newsletter can send itself on Thursday and replies that normally wait for you can go out automatically. ',
        h('button', { class: 'btn', onclick: toggleHoliday }, 'Turn off')));
    }
    if (sm && sm.error) els.push(errorNote(sm, 'Part of the summary'));
    var issue = all && all.issue && !all.issue.error ? all.issue : null;
    var left = issue ? until(issue.deadlineAt) : '';

    // Site health (first, agreed 28 Oct).
    var health = [];
    var dog = d.watchdog || {};
    if (dog.error) health.push(line('Watchdog could not be checked', dog.error, [['Check', 'warn']]));
    else if (dog.open) health.push(line('Watchdog alert since ' + when(dog.since), (dog.problems || []).join('; '), [['Alert', 'bad']]));
    var hl = Array.isArray(d.health) ? d.health[0] : null;
    var hs = hl ? str(hl.status).toUpperCase() : '';
    if (hl && hs !== 'OK' && hs !== 'CLEARED') {
      var probs = str(hl.problems) ? str(hl.problems).split(' | ') : [str(hl.summary) || hs];
      probs.forEach(function (p) { health.push(line('Diagnostic (' + when(hl.date) + '): ' + p, '', [[hs, hs === 'FIXED' ? 'warn' : 'bad']])); });
    }
    if (all && Array.isArray(all.failing)) {
      all.failing.forEach(function (r) {
        health.push([h('a', { href: r.url, target: '_blank', rel: 'noopener' }, str(r.name)), h('span', { class: 'meta' }, ' · last run failed ' + hhmm(r.started)), ' ', h('span', { class: 'badge bad' }, 'Failed')]);
      });
    }
    var hTop = all && all.failing && all.failing.error ? errorNote(all.failing, 'GitHub runs') : (!sm ? loadingNote(sm) : null);
    els.push(sumCard('Site health', go('health'), health, { top: hTop, empty: 'All clear: watchdog, diagnostic' + (all ? ' and automatic jobs' : '') + ' are fine' }));

    // Sign-ups that didn't go through, with the address typed (27 Nov, Jon: review asap).
    var fsu = all && Array.isArray(all.failedSignups) ? all.failedSignups.filter(function (r) { return !S.done['signup:' + r.id]; }) : [];
    if (fsu.length) {
      els.push(sumCard('Sign-ups that didn\'t go through (' + fsu.length + ')', null, fsu.map(function (r) {
        return [line(str(r.email), [when(r.requested), str(r.why).replace(/^Didn't go through: /, '')].filter(Boolean).join(' · '), [['Check', 'warn']]),
          ' ', h('button', { class: 'btn', onclick: function (e) { reviewSignup(r, e.target); } }, 'Reviewed')];
      }), { max: 10, more: true }));
    }

    // Screens that need action; any with nothing waiting go in one "No action needed" box.
    var clear = [];
    var action = function (name, count, readable, card) {
      if (count === 0 && readable) clear.push(name); else els.push(card);
    };

    // 1. Submissions to approve.
    var pend = d.pending && !d.pending.error ? d.pending.rows.filter(function (r) { return !S.done['pending:' + r.id]; }) : [];
    pend = pend.slice().sort(function (a, b) { return (truthy(b.urgent) ? 1 : 0) - (truthy(a.urgent) ? 1 : 0) || str(a.received).localeCompare(str(b.received)); });
    var dl = null;
    if (issue && pend.length && ['', 'built'].indexOf(issue.status) >= 0) {
      dl = left
        ? (Date.parse(issue.deadlineAt) - Date.now() < 48 * 3600000 ? h('div', { class: 'note warn' }, 'Newsletter deadline (Wednesday 6pm) in ' + left + '.') : null)
        : h('div', { class: 'note warn' }, 'The deadline has passed: items sent in before it still go in ' + day(issue.date) + '\'s issue if you approve them before it is built.');
    }
    action('Submissions', pend.length, !(d.pending && d.pending.error), sumCard('Submissions to approve (' + pend.length + ')', go('queue'), d.pending && d.pending.error ? [] : pend.map(function (r) {
      var rec = str(r.received);
      // Once the deadline has passed: which items still make this week's issue.
      var late = issue && dl && !left && rec ? (rec.replace('T', ' ').slice(0, 16) <= issue.deadline ? ['In time for ' + day(issue.date), 'info'] : ['For next week', '']) : null;
      return line(str(r.title) || '(no title)', [str(r.source) || 'email', age(rec)].filter(Boolean).join(' · '),
        [truthy(r.urgent) ? ['Urgent', 'bad'] : null, /possible spam/i.test(str(r.notes)) ? ['Possible spam', 'warn'] : null, inWindow(r) ? ['Publishes itself ' + when(r.auto_at), 'info'] : null, late]);
    }), { max: 6, top: d.pending && d.pending.error ? errorNote(d.pending, 'Pending') : dl, empty: 'Nothing waiting' }));

    // 2. Replies needed.
    var reps = d.replies && !d.replies.error ? d.replies.rows.filter(function (r) { return !S.done['reply:' + r.reply_id]; }) : [];
    reps = reps.slice().sort(function (a, b) { return str(a.created_at).localeCompare(str(b.created_at)); });
    action('Replies', reps.length, !(d.replies && d.replies.error), sumCard('Replies needed (' + reps.length + ')', go('replies'), reps.map(function (r) {
      var t = lower(r.type);
      return line(str(r.to) + ' · ' + (str(r.subject) || '(no subject)'), age(r.created_at) ? 'waiting ' + age(r.created_at) : '',
        [str(r.hold_reason) ? ['Held: ' + str(r.hold_reason), 'warn'] : null, t === 'own' ? ['Your own thread', 'info'] : null, t === 'outreach' ? ['Outreach', 'info'] : null]);
    }), { max: 6, top: errorNote(d.replies, 'Replies') }));

    // 3. Owed.
    var owed = Array.isArray(d.owed) ? d.owed.filter(function (o) { return !S.done['reply:' + o.holding.reply_id]; }) : [];
    action('Owed', owed.length, Array.isArray(d.owed), sumCard('Owed a reply (' + owed.length + ')', go('replies'), owed.map(function (o) {
      return line(str(o.holding.to) + ' · ' + (str(o.holding.subject) || '(no subject)'), age(o.holding.sent_at) ? 'holding reply ' + age(o.holding.sent_at) + ' ago' : '',
        [o.draft && o.draft.status === 'awaiting' ? ['Draft waiting', 'warn'] : null]);
    }), { max: 6, top: Array.isArray(d.owed) ? null : errorNote(d.owed, 'Replies') }));

    // 4. Feedback.
    var fbw = fbRows(d, 'waiting');
    var fbr = fbRows(d, 'reply');
    action('Feedback', fbw.length + fbr.length, !(d.feedback && d.feedback.error), sumCard('Feedback (' + fbw.length + ')', go('feedback'), fbw.map(function (r) {
      var n = Number(r.rating) || 0;
      var msg = str(r.message);
      return line((n ? '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n) + ' ' : '') + '"' + (msg.length > 80 ? msg.slice(0, 79) + '…' : msg) + '"',
        [str(r.page_title) || str(r.page_url), age(r.received)].filter(Boolean).join(' · '), [str(r.type) ? [str(r.type), ''] : null]);
    }).concat(fbr.length ? [h('span', { class: 'meta' }, plural(fbr.length, 'reply', 'replies') + ' to send')] : []),
    { max: 5, top: d.feedback && d.feedback.error ? errorNote(d.feedback, 'Feedback') : null }));

    // Local trades / Where to eat suggestions waiting.
    var sgw = sgRows(d);
    if (d.listingSuggestions) action('Suggestions', sgw.length, !(d.listingSuggestions && d.listingSuggestions.error), sumCard('Suggestions (' + sgw.length + ')', go('suggestions'), sgw.map(function (r) {
      return line(str(r.name), [str(r._label), age(r.confirmed_at)].filter(Boolean).join(' · '), [r._never ? ['Never-list', 'warn'] : null, (r._similar || []).length ? ['Already listed?', 'warn'] : null]);
    }), { max: 5, top: d.listingSuggestions && d.listingSuggestions.error ? errorNote(d.listingSuggestions, 'Listing suggestions') : null }));

    // Items that published themselves after a veto window and wait for the audit (Autonomy screen).
    var aud = all ? Number(all.autoAudit) || 0 : 0;
    if (aud) els.push(sumCard('Published by themselves, to audit (' + aud + ')', go('autonomy'),
      [line(aud + ' item' + (aud === 1 ? '' : 's') + ' published after a veto window', 'Mark each Fine or Not right on the Autonomy screen', [])], { max: 1 }));

    // Holly lessons awaiting approval (below Feedback, agreed 28 Oct).
    var ls = all && Array.isArray(all.lessons) ? all.lessons : [];
    if (all) action('Holly lessons', ls.length, !all.lessons.error, sumCard('Holly lessons awaiting approval (' + ls.length + ')', go('lessons'), ls.map(function (l) { return line(str(l.lesson), '', []); }),
      { max: 5, top: all.lessons && all.lessons.error ? errorNote(all.lessons, 'Holly lessons') : null }));
    // Rimmer's open findings (newsletter, listings, whole site).
    var ck = rimmerData();
    var ckOpen = ck && Array.isArray(ck.open) ? ck.open : [];
    var ckReview = ck && Array.isArray(ck.review) ? ck.review : [];
    action('Rimmer', ckOpen.length + ckReview.length, !!(ck && !ck.error), rimmerCard('Rimmer', ['newsletter', 'listings', 'site'], [['listings', 'Check listings'], ['site', 'Check whole site']], null, true));
    if (clear.length) els.push(h('div', { class: 'card sum' }, h('p', { class: 'sum-clear' }, h('b', null, 'No action needed on: '), clear.join(' / '))));

    if (!all) {
      els.push(sm && sm.error ? h('button', { class: 'btn', onclick: function () { S.summary = null; render(); } }, 'Try again') : loadingNote(sm));
      return els;
    }

    // 6. Development tasks (devtasks.json, kept by Kryten).
    els.push(sumCard('Development tasks (' + (all.devTasks || []).length + ')', null, (all.devTasks || []).map(function (t) {
      return line(t.task, t.waiting ? 'waiting on ' + t.waiting : '', [t.kryten ? ['Kryten', 'info'] : null]);
    }), { empty: 'Nothing outstanding', max: 5, more: true }));

    // 7. Next newsletter.
    if (all.issue && all.issue.error) els.push(sumCard('Next newsletter', null, [], { top: errorNote(all.issue, 'Issues') }));
    else {
      var st = ISSUE_STATES[issue.status] || [issue.status, ''];
      var nl = [
        line(left ? 'Deadline in ' + left : 'Deadline passed', 'Wednesday 6pm', []),
        line(st[0], issue.sentAt ? when(issue.sentAt) : '', []),
        line(issue.events === null ? 'Events: the site\'s list could not be read' : plural(issue.events, 'event') + ' in its two weeks, ' + plural(issue.fresh, 'new item') + ' approved since the last issue', 'a guide; the build decides', []),
        issue.onThisDay ? line('On this day: ' + issue.onThisDay, '', []) : line('No On this day line for ' + day(issue.date), '', [['Missing', 'warn']])
      ];
      var card = sumCard('Next newsletter: ' + day(issue.date), go('draft'), nl);
      if (st[1]) card.querySelectorAll('li')[1].appendChild(h('span', { class: 'badge ' + st[1] }, issue.status));
      var link = sheetLink('Issues', issue.row);
      if (link) card.appendChild(h('div', { class: 'actions' }, link));
      els.push(card);
    }

    // The last newsletter sent: its counts (Newsletter stats).
    var lastNl = all.lastSent;
    if (lastNl) {
      els.push(sumCard('Last newsletter: ' + day(lastNl.date), go('stats'), [line(lastNl.sent + ' sent, ' + lastNl.bounced + ' bounced' +
        (lastNl.opens === null || lastNl.opens === undefined ? '' : ', ~' + lastNl.opens + ' opens, ' + lastNl.clicks + ' clicks'), '', [])]));
    }

    // 8. Coming up this week.
    var cw = all.coming || {};
    els.push(sumCard('Coming up this week', siteUrl() + '/events/', cw.error ? [] : (cw.events || []).map(function (e) {
      return [h('span', { class: 'meta' }, dayRange(e.date, e.end) + ' · '), e.url ? h('a', { href: e.url, target: '_blank', rel: 'noopener' }, str(e.title)) : str(e.title)];
    }), { top: cw.error ? errorNote(cw, 'The site\'s coming-up list') : null, empty: 'Nothing in the next 7 days' }));

    // 9. Outreach due.
    var ou = all.outreach || {};
    var og = all.orgs || {};
    var ol = [];
    if (!ou.error && ou.seasonal + ou.quiet + ou.lead) ol.push([h('button', { class: 'btn link', onclick: go('contacts', 'outreach') }, plural(ou.seasonal + ou.quiet + ou.lead, 'contact') + ' due a nudge'),
      h('span', { class: 'meta' }, ' · ' + [ou.seasonal ? ou.seasonal + ' seasonal' : '', ou.quiet ? ou.quiet + ' gone quiet' : '', ou.lead ? plural(ou.lead, 'lead') : ''].filter(Boolean).join(', '))]);
    if (!og.error && og.due + og.chase) ol.push([h('button', { class: 'btn link', onclick: go('contacts', 'orgs') }, plural(og.due, 'organisation') + ' due a check' + (og.chase ? ', ' + plural(og.chase, 'chaser') + ' due' : ''))]);
    els.push(sumCard('Outreach due', go('contacts', 'outreach'), ol, { top: ou.error ? errorNote(ou, 'Contacts') : og.error ? errorNote(og, 'Organisations') : null }));

    // 11. Subscribers (counts only).
    var sb = all.subscribers || {};
    els.push(sumCard('Subscribers', null, sb.error ? [] : [
      line('+' + sb.joined + ' joined, −' + sb.left + ' unsubscribed or blocked', 'since the newsletter of ' + day(sb.since), []),
      line(plural(sb.total, 'subscriber') + ' on the list', '', [])
    ], { top: sb.error ? errorNote(sb, 'Subscribers') : null }));

    // Claude API spend (the "Claude usage" tab, lib/claudeusage.js; 5 Nov). US dollars, as billed.
    var cs = all.claudeSpend || {};
    var usd = function (x) { return '$' + Number(x || 0).toFixed(2); };
    var cl = [];
    if (cs.none || cs.error) cl.push(line('No figures yet', 'each job that uses Claude adds a row to the Claude usage tab when it finishes', []));
    else {
      cl.push(line(usd(cs.total) + ' so far this month', plural(cs.calls, 'Claude call') + (cs.lastTotal ? ' · last month ' + usd(cs.lastTotal) : '') + (cs.since > cs.month + '-01' ? ' · counted from ' + day(cs.since) : ''), []));
      if ((cs.jobs || []).length) cl.push(h('span', { class: 'meta' }, 'By job: ' + cs.jobs.slice(0, 6).map(function (j) { return j.job + ' ' + usd(j.cost); }).join(' · ')));
      if (cs.calls) cl.push(h('span', { class: 'meta' }, cs.cacheShare + '% of what Claude read came from the cache (cheaper)'));
    }
    // Both websites share the Claude API key: each site's month and the total (4c-2).
    var bySite = (all.claudeSpendSites || []).filter(function (x) { return !x.none; });
    if (bySite.length > 1 || (bySite.length === 1 && bySite[0].site !== SITE)) {
      var sum = bySite.reduce(function (n, x) { return n + Number(x.total || 0); }, 0);
      cl.push(h('span', { class: 'meta' }, 'All websites this month: ' + usd(sum) + ' (' + bySite.map(function (x) { return x.name + ' ' + usd(x.total); }).join(' · ') + ')'));
    }
    els.push(sumCard('Claude spend', null, cl, {}));

    // 12. Visitors (Cloudflare Web Analytics, admin/visitors.js).
    var vs = all.visitors || {};
    var vl = [];
    if (!vs.error && !vs.off) {
      vl.push(line(plural(vs.views, 'page view') + ', ' + plural(vs.visits, 'visit'), 'last 7 days', []));
      if ((vs.days || []).length) vl.push(h('span', { class: 'meta' }, 'By day: ' + vs.days.map(function (x) { return day(x.date) + ' ' + x.views; }).join(' · ')));
      (vs.pages || []).forEach(function (p) {
        vl.push([h('a', { href: siteUrl() + str(p.path), target: '_blank', rel: 'noopener' }, str(p.path)), h('span', { class: 'meta' }, ' · ' + plural(p.views, 'view'))]);
      });
    }
    els.push(sumCard('Visitors', go('visitors'), vl, {
      top: vs.error ? errorNote(vs, 'Visitor counts') : null,
      empty: vs.notLive ? 'Counted from launch, once the website\'s pages carry the analytics code' : vs.off ? 'Not set up: the Worker needs CF_ANALYTICS_TOKEN and CF_ACCOUNT_ID' : 'No visits counted yet'
    }));
    return els;
  }

  /* --------------------------------------------------------------- health -- */

  function healthView(d) {
    var els = [];
    var dog = d.watchdog || {};
    els.push(h('div', { class: 'card' }, h('h2', null, 'Watchdog'),
      dog.error ? h('div', { class: 'note bad' }, 'Could not check: ' + dog.error)
        : dog.open ? [h('div', { class: 'note bad' }, 'Alert open since ' + when(dog.since)), h('ul', null, (dog.problems || []).map(function (p) { return h('li', null, p); }))]
          : h('p', null, 'No open alert' + (dog.cleared ? '; last one cleared ' + when(dog.cleared) : '') + '. It checks every 3 hours.')));
    els.push(h('div', { class: 'card' }, h('h2', null, 'Google account'),
      d.googleAccount ? h('p', null, 'The panel uses ', h('b', null, str(d.googleAccount)))
        : h('div', { class: 'note bad' }, 'GOOGLE_SA_KEY is missing or unreadable')));
    if (!Array.isArray(d.health)) { els.push(errorNote(d.health, 'Health')); return els; }
    var t = h('table', { class: 'h' }, h('thead', null, h('tr', null, h('th', null, 'Run'), h('th', null, 'Status'), h('th', null, 'Summary and problems'))),
      h('tbody', null, d.health.map(function (r) {
        return h('tr', null, h('td', null, when(r.date)), h('td', null, str(r.status)),
          h('td', null, str(r.summary), str(r.problems) ? h('div', { class: 'meta' }, str(r.problems).split(' | ').join('; ')) : null));
      })));
    els.push(h('div', { class: 'card' }, h('h2', null, 'Daily diagnostic (latest 7)'), t, h('div', { class: 'actions' }, sheetLink('Health', 1))));
    // Rimmer: always here with its buttons (on Summary it folds away when nothing is open).
    els.push(rimmerCard('Rimmer', ['newsletter', 'listings', 'site'], [['newsletter', 'Check newsletter'], ['listings', 'Check listings'], ['site', 'Check whole site']],
      'Rimmer reads what readers see and lists problems: the newsletter on Wednesday evenings, the listings pages on Sundays and the whole site on the 1st of each month. Fix… asks Holly to propose a change for you to check; Send to Kryten is for anything needing judgement or code.', true));
    return els;
  }

  /* ------------------------------------------------------------- activity -- */

  // GitHub Actions runs (admin/runs.js), read-only; refreshed every 15 seconds while open.
  async function loadRuns() {
    S.rLoading = true;
    var r = await api('/admin/api/runs');
    S.rLoading = false;
    S.runs = r.ok ? r.json : { error: r.json.error || ('HTTP ' + r.status) };
    S.runsAt = Date.now();
    if (S.view === 'activity') render();
    else {
      var bar = document.querySelector('.runbar');
      if (bar) bar.replaceWith(runBar());
    }
  }
  var runningNow = function () { return S.runs && !S.runs.error ? (S.runs.runs || []).filter(function (r) { return r.status !== 'completed'; }) : []; };
  // Every 15 seconds while a job runs or Activity is open, else once a minute (the Running now bar).
  setInterval(function () {
    if (document.hidden || S.rLoading || !S.data) return;
    if (S.view === 'activity' || runningNow().length || !S.runsAt || Date.now() - S.runsAt > 55000) loadRuns();
  }, 15000);

  // Running now (Jon, 17 Dec: see what is happening behind the scenes without opening GitHub):
  // a bar under the top strip on every screen, from the same runs as Activity. Shows what is
  // running or waiting, else the last job to finish, plus any job whose latest run in the past
  // 6 hours failed. Tap it to open Activity.
  var BAD = { failure: 1, timed_out: 1, startup_failure: 1 };
  function runBar() {
    var t = S.runs;
    var parts = [];
    var cls = 'runbar';
    if (!t) parts.push(h('span', { class: 'meta' }, 'Checking what is running…'));
    else if (t.error) { parts.push(h('span', { class: 'meta' }, 'Running now: could not read GitHub (' + t.error + ')')); cls += ' warn'; }
    else {
      var runs = t.runs || [];
      var on = runningNow();
      if (on.length) {
        cls += ' on';
        parts.push(h('b', null, '⟳ Running now: '), on.map(function (r) {
          return str(r.name) + (r.status === 'in_progress' ? ' (' + mins(Date.now() - Date.parse(r.started)) + ')' : ' (waiting)');
        }).join(' · '));
      } else {
        var last = runs[0];
        parts.push(h('b', null, '✓ Nothing running'), last ? ' · last: ' + str(last.name) + ' ' +
          (BAD[last.conclusion] ? 'failed' : last.conclusion === 'success' ? 'done' : str(last.conclusion).replace(/_/g, ' ')) + ' ' + hhmm(last.updated) : '');
      }
      // Failed in the past 6 hours, and that job hasn't since run cleanly.
      var seen = {};
      var failed = [];
      runs.forEach(function (r) {
        if (seen[r.name] || r.status !== 'completed') return;
        seen[r.name] = 1;
        if (BAD[r.conclusion] && Date.now() - Date.parse(r.updated) < 6 * 3600000) failed.push(r);
      });
      if (failed.length) {
        cls += ' bad';
        parts.push(h('span', { class: 'run-fail' }, ' · ✗ Failed: ' + failed.map(function (r) { return str(r.name) + ' ' + hhmm(r.updated); }).join(', ')));
      }
    }
    return h('button', { class: cls, title: 'Open Activity: every recent job, with links to GitHub', onclick: go('activity') }, parts);
  }

  function mins(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's';
  }
  function hhmm(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var today = new Date().toDateString() === d.toDateString();
    return d.toLocaleString('en-GB', today ? { hour: '2-digit', minute: '2-digit' }
      : { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function activityView() {
    var t = S.runs;
    if (!t) {
      if (!S.rLoading) loadRuns();
      return [h('p', { class: 'loading' }, 'Loading activity…')];
    }
    if (t.error) return [errorNote(t, 'Activity'), h('button', { class: 'btn', onclick: function () { S.runs = null; render(); } }, 'Try again')];
    var rows = (t.runs || []).map(function (r) {
      var running = r.status !== 'completed';
      var c = r.conclusion;
      var icon = running ? '⟳' : c === 'success' ? '✓' : (c === 'failure' || c === 'timed_out' || c === 'startup_failure') ? '✗' : '–';
      var label = running ? (r.status === 'in_progress' ? 'running' : 'waiting') : c === 'success' ? 'done' : c === 'failure' ? 'failed' : str(c).replace(/_/g, ' ');
      var took = running ? mins(Date.now() - Date.parse(r.started)) : mins(Date.parse(r.updated) - Date.parse(r.started));
      return h('tr', { class: running ? 'run-on' : (icon === '✗' ? 'run-bad' : null) },
        h('td', { class: 'run-i', 'aria-hidden': 'true' }, icon),
        h('td', null, h('a', { href: r.url, target: '_blank', rel: 'noopener' }, str(r.name)),
          h('div', { class: 'meta' }, [str(r.title), str(r.event)].filter(Boolean).join(' · '))),
        h('td', null, label),
        h('td', { class: 'run-t' }, hhmm(r.started), h('div', { class: 'meta' }, took)));
    });
    return [h('div', { class: 'card' },
      h('table', { class: 'h runs' }, h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'Job'), h('th', null, 'Status'), h('th', null, 'Started'))),
        h('tbody', null, rows.length ? rows : h('tr', null, h('td', { colspan: 4 }, 'No runs yet.')))),
      h('p', { class: 'meta' }, 'The latest ' + rows.length + ' runs · updates every 15 seconds' + (S.runsAt ? ' · checked ' + hhmm(new Date(S.runsAt).toISOString()) : '')))];
  }

  wideQ.addEventListener('change', function () { if (S.data) render(); });
  load(true);
})();
`;
