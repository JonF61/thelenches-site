---
name: weekly-review
description: Kryten's weekly overall look at both websites (thelenches.org.uk, harvingtonvillage.org.uk), the newsletter and the pipeline: spot what is broken, stale or coming due, fix the clear faults independently in a PR, and give Jon a short list of suggested improvements to decide on. Use for the Monday "Kryten: weekly review" scheduled session, and whenever Jon asks for a review, a health check, an overall look, "how are the sites doing", "anything you'd improve", "what needs attention" or "take a look round", even if he doesn't say "review".
---

# Weekly review

Jon wants Kryten to act like someone looking after the sites, not only someone who builds what he asks for (3 Dec 2026): take an overall look, fix what is plainly wrong without waiting to be told, and bring him ideas. The daily failed-runs check catches failures and stale data the same day; this weekly pass looks wider and further ahead: patterns over the week, things coming due in the next three weeks, and what would make the sites better.

Two limits shape everything below. **Jon decides what gets built** (CLAUDE.md), so improvements are suggestions, never builds. And **public wording is his call**, so anything readers would see as a judgement (new text, tone, what to feature) is shown to him, not published.

## 1. Look (cheaply: one small read per item; whole logs and whole pages are expensive)
Work from a fresh `origin/main` with `npm ci`. Gather, without fixing yet:
- **The week's health**: `python3 .claude/skills/sheet-access/k.py read Health --last 7 --cols date,status,problems --width 400`. A problem on several days is a pattern worth a root-cause fix, not another patch.
- **Routines**: `k.py read "Routine runs" --last 30`; any routine missing or failed this week.
- **Rimmer**: open findings on both Sheets (`k.py read Rimmer --site <s> --where status=open --cols where,problem --width 160`). Several of the same kind = a cause upstream (a rule in `scripts/ingest/rules.md`, a template, a check).
- **Waiting on people**: Pending rows still `pending` after 5 days, Replies `awaiting` (both sites; counts only: `--count status`).
- **Coming due in 21 days**: bins (Christmas changes), church rota end, cartoons, Where puzzles, notices and events about to expire that readers still need, school terms, dated to-dos in `worker/src/admin/devtasks.json`. `node scripts/test-freshness.js` prints any already out of date.
- **The built sites**: build both (`npx @11ty/eleventy --output=<scratch>/l` and `SITE=harvington … --output=<scratch>/h`) and run the offline tests (`for t in scripts/test-*.js; do …`; note which fail on main). Scan the built pages for internal links to pages that don't exist, past events still listed, empty sections, and "Last checked" lines over 6 months old.
- **Readers**: new rows in both Feedback tabs this week, the last issue's opens/clicks if the panel's counts are in the Issues tab, and `k.py rankings` for any phrase that dropped.
- **Spend**: this month's Claude usage tab total against last month's (counts only).

## 2. Fix the clear faults (independently)
Fix it yourself, in one PR following `finish-job`, when the right answer is not a matter of taste and the fix touches only the repo:
- a test or build that fails on main; a broken internal link; a typo or wrong date that a source in the repo already proves; an expired item file still in `sites/*/items/` (delete it); data the repo can refresh from a reliable source (planning list, bins from Wychavon's calendar); a code cause behind a repeating Health or Rimmer problem.
- Keep the usual checks: the `both-sites` skill for shared files, `preview` screenshots for anything visible beyond the trivial (put the screenshots in the report and leave that PR unmerged for Jon's look), never `package.json`.
- **Not** independently: Sheet writes (ask Jon, as always), any send or publish, new public wording, removing someone's listing, or anything that changes how Holly writes to people. Those go in the report as "needs your OK".

## 3. Suggest improvements (for Jon to decide)
Pick the **best one to three**, not a long list: each must be specific, grounded in something you saw this week, and worth his time. Good sources: a repeating problem that a small change would end; a page readers use (Visitor counts, rankings, feedback) that is thin or out of date; a manual chore Jon keeps doing; a gap between the two sites. For each: one line on what, one on why (the evidence), and a rough size (small / a session / bigger). Check the Plan doc's Build history and devtasks.json first so you don't suggest what is built or already planned.

## 4. Report
A short message in this shape, British English, no jargon:

```
Weekly review, <date>
Fixed: <each fix, one line, PR number, merged or awaiting your look> (or "nothing needed fixing")
Needs you: <each item only Jon can do, with the exact step> (omit if none)
Coming up: <dated items in the next 3 weeks that need someone> (omit if none)
Suggestions:
1. <what> — <why, from what you saw> (<size>)
```

Start the push notification "ACTION NEEDED:" only if "Needs you" has something, otherwise "Weekly review:" with the counts (the review is the one routine whose weekly report Jon wants even when all is well). Add any follow-up to devtasks.json with `"kryten": true`. Last step, always: `python3 .claude/skills/sheet-access/routine_run.py review done|action|failed "<counts: N fixed, N suggestions>"`.

## Cost
Aim for one session of modest size: read summaries and tails, not whole tabs or logs, and stop gathering once you have enough for one to three good suggestions. If it is turning heavy (many failing tests, a big fix), fix the most important one, report the rest, and suggest a session for them.
