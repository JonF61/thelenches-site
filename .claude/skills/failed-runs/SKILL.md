---
name: failed-runs
description: Find, diagnose and fix failed GitHub Actions runs on JonF61/thelenches-site (and the Harvington build repo), plus the Daily diagnostic's "Out of date" and "Routine late/failed" lines (stale planning list, missing cartoon, church rota, bin dates, a scheduled session that didn't run or didn't finish its job), then report to Jon. Use for the daily 05:53 failed-runs routine, at session start when failures show up, whenever a run fails after a merge, when GitHub's failure emails or the panel's Activity, Diagnostic or Watchdog show red, or when Jon says something "didn't run", "failed" or "is stuck", even if he doesn't name the workflow.
---

# Failed runs

Jon asked (10 Nov) for failures to be fixed proactively and reported, not left for him to notice. The pipeline runs dozens of workflows a day (ingest, publish, both site builds, newsletter, Rimmer, approvals), and a silent failure can mean an unsent reply, a stale site or a missed newsletter. The goal is to fix the cause and say plainly what happened.

## 1. List the failures
- GitHub MCP actions tools: `actions_list`, method `list_workflow_runs`, owner JonF61, repo thelenches-site, `perPage` 100. The result is too big to read inline: it is saved to a file, so filter it with python (keep `conclusion` in failure, timed_out or startup_failure, created in the last ~26 hours; print id, name, event, head_branch, created_at). Use page 2 if 100 runs don't reach back far enough. Where the `gh` CLI works (some routine sessions), `gh run list --limit 100 --json databaseId,workflowName,event,headBranch,conclusion,createdAt` does the same.
- Leave out runs on closed PR branches, and failures already followed by a later successful run of the same workflow when the cause was clearly transient (a Google 429, a network blip, a GitHub outage). Name these in the report as transient.
- The **Daily diagnostic** (05:17 UK, fired by the Worker), one run for both sites (Harvington's problems start "Harvington:"), often fails only because it reports another failure or a check such as "Sites not in step" (lib/parity.js). Fix the thing it reports.
- Harvington's site is deployed to `JonF61/harvington-site` by build-harvington.yml in this repo, so its failures show here too.

## 2. Find the cause
- Read only the failed job's log tail (`get_job_logs` with the run id, failed jobs only, last ~60 lines; or `gh run view <id> --log-failed | tail -60`). Whole logs are expensive.
- Common causes here: a test or build broken by a recent merge (check `git log` around the run's head SHA); a Sheet header or column missing; a Google API 429 or 5xx; a secret or setting missing; the Claude API refusing or overloaded; concurrency cancelling (a "cancelled" run is not a failure unless a needed run was dropped); a schedule that GitHub started very late.
- Logs are public and may contain masked values. Never print or repeat secrets, subscriber addresses or the jon@ address in a PR, comment or report.

## 3. Fix it
- **Code or workflow cause**: fix it on a branch from a fresh `origin/main`, run `npm ci`, the build and the relevant offline tests (mock Claude and Google), then PR and merge (`finish-job` skill). Workflow changes follow the `new-workflow-or-column` skill.
- **Re-run** only a read-only workflow, one that sends no email, publishes nothing and writes nothing to a Sheet (e.g. Read Sheet tab, a build that only checks). Otherwise leave it to the next scheduled run, or ask Jon's go-ahead to run it now. Re-running an ingest, approval, newsletter or publish can send or publish twice.
- **Needs Jon** (a secret, a Cloudflare or Google setting, a decision on content): don't guess. Give him exact click-by-click steps with direct links, one step at a time.
- **Transient**: no change; mention it. If the same transient failure recurs over several days, treat it as a real problem (retry/backoff, a later schedule).

## 3b. Out-of-date data and quiet routines (3 Dec, Jon)
A failed run is only one way for the sites to go wrong. On 2 Dec the planning routine "succeeded" but never pushed, and nothing noticed for a day. So the Daily diagnostic now also checks results, not runs (`lib/freshness.js`), and these lines are yours to clear too, the same day:
- Read the newest Health row's problems: `python3 .claude/skills/sheet-access/k.py read Health --last 1 --cols date,problems --width 2000`.
- **`Out of date (<site>): planning list …`**: from this cloud session, run `NODE_USE_ENV_PROXY=1 NODE_EXTRA_CA_CERTS=/root/.ccr/ca-bundle.crt node scripts/planning/index.js` (BACKFILL=true if a week is missing), `node scripts/test-planning.js`, commit only `sites/*/_data/planning.json`, PR and merge. GitHub's runners are blocked by Wychavon, so this is the only way.
- **`Out of date (<site>): no cartoon for the <date> issue`**: Jon draws it, so message him "ACTION NEEDED" with 2–3 gag ideas (`newsletter-cartoon` skill, step 2).
- **`Out of date (lenches): church rota …`**: ask Jon for the latest ARCH Messenger (`arch-rota` skill); don't invent services.
- **`Out of date (<site>): bin dates end …`**: look up the next year's dates on Wychavon's calendar if this session can reach it, and add them to both sites' bins.json; otherwise "ACTION NEEDED" with the link.
- **`Routine late: …` / `Routine failed: …`**: read that routine's newest Routine runs row (`k.py read "Routine runs" --last 10`) and the scheduled task's last run (`list_triggers` / `get_trigger`, then `list_events` with kinds ["result"] on its session). Redo the routine's job yourself where you can (as above for planning), and fix the cause if it's in the repo or its prompt; if only Jon can fix it (the task's repository, connectors or notifications in claude.ai settings), give him exact steps.
- Fix what you can; ask Jon only for what only he can do. A line you can't clear today goes in the report and, if it needs later follow-up, in devtasks.json with `"kryten": true`.

## 4. Report
Short, at most 4 sentences where possible: each failure, its cause, what you did (PR number, merged or not, re-run or not) and anything Jon must do. If nothing failed: "No failed runs in the last day." Then stop without changing anything.
When running as the routine, send it as the session's result, plus a push notification only if Jon must act (starting "ACTION NEEDED:"); otherwise start the report "No action needed:". Record anything to check later in devtasks.json with `"kryten": true`. Last step, always, even after a failure: `python3 .claude/skills/sheet-access/routine_run.py failed-runs done|action|failed "<one-line note>"` (failed = something you couldn't fix or check), so the diagnostic knows this check itself ran.
