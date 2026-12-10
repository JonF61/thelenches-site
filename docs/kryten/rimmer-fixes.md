# Kryten: Rimmer fixes (nightly)

Jon, 10 Dec 2026: he always sent Rimmer's findings that Holly couldn't fix to Kryten, so Rimmer's run now sends them itself (status `kryten`) and this nightly session (scheduled task "Kryten: Rimmer fixes", 20:47 UK: after Wednesday's newsletter check and before Thursday's 06:30 build) deals with them. Jon checks the result afterwards in the panel ("Kryten's changes to check": Looks good / Not right…). Because he reviews after the change rather than before, be conservative.

## 1. Anything to do? (cheap)
```
K=.claude/skills/sheet-access/k.py
for s in lenches harvington; do python3 $K read Rimmer --site $s --where status=kryten --cols id,scope,page,where,problem,quote,suggestion,fix_note,kryten_change,kryten_pr --width 400; done
```
None on either site: log `rimmer-fixes done "nothing waiting"` (step 5) and stop. Don't read anything else. `fix_note` is either "Sent automatically: …" (Holly's reason) or Jon's own note; a note starting "Jon:" means he sent back an earlier change: `kryten_change` / `kryten_pr` say what you did then (to undo, revert that change).

## 2. Each finding
Twins: the same finding often appears on both Sheets (shared items, `sites/lenches/items/` serve both sites); fix it once and close both.
- **Check it is real** against the repo (and the live Pending row via k.py for a submission). Rimmer can be wrong: if so, change nothing and say why.
- **Make the change** where the words live: a hand-written item, regulars.json, eat/trades, siteupdates, a page or template (`grep -rn` for the quote), or a submission's Pending cells (`k.py set … --expect`, then dispatch publish.yml). Follow CLAUDE.md as ever (`both-sites` for shared files, `add-items` rules for items, `features.md` before changing a feature).
- **Never on your own**: send any email; change an official statement's words beyond obvious typos; add a fact (phone, price, date, time, address, link) not written in the entry, its source email or poster, or Jon's note; remove an entry unless it is plainly over; a visible layout or style change (open its PR with preview screenshots and leave it unmerged); anything Jon would call a judgement call about wording. In those cases change nothing and write the question for Jon in `kryten_change`, starting "Not changed: …".
- Batch all of the night's repo changes into one PR (commit subject in plain words: it feeds Holly's recent_site_changes), run the usual checks, merge once GitHub's checks are green, then check both site builds succeeded.

## 3. Write back each finding (one stale-checked write at a time; each prints an undo id)
```
python3 $K set Rimmer <row> kryten_change "<plain words: what changed, \"old\" → \"new\", which file or row>" --blank   # or --expect the old value
python3 $K set Rimmer <row> kryten_pr "<PR url>" --blank        # leave blank when nothing changed
python3 $K set Rimmer <row> kryten_at "<YYYY-MM-DD HH:MM UK>" --blank
python3 $K set Rimmer <row> status kryten_done --expect kryten   # last, so the panel shows it complete
```
A finding sent back ("Jon: …") already has kryten_* values: pass `--expect` with them. If the Rimmer tab has no kryten_* columns yet (they are added by Rimmer's next run), leave the rows as they are and say so in the report.

## 4. The sender
A change to an emailed submission reaches its sender by itself: the next publish run queues a "changed" note for Jon's Approve (scripts/publish/changenotice.js). Say "The sender's note is waiting in Approvals" in `kryten_change` when that applies. Hand-written items don't record a sender: if the finding's entry came from a known email, say so in the report so Jon can tell them.

## 5. Finish
Report in 2–4 sentences, starting "No action needed:" (changes made, for Jon to check in the panel) or "ACTION NEEDED:" (a PR left for his OK, a failure). Push notification only for ACTION NEEDED. Last step, always: `python3 .claude/skills/sheet-access/routine_run.py rimmer-fixes done|action|failed "<counts>"`.
