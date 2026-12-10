#!/usr/bin/env python3
"""Record one scheduled-routine run in the Lenches Sheet's Routine runs tab (3 Dec 2026, Jon).

Every scheduled Claude session (failed-runs, clear-down, planning, cartoon, review, rimmer-fixes) calls this as
its LAST step, so the Daily diagnostic can tell a routine that never ran, or ran but failed, from
one that worked (lib/freshness.js routineProblems). The scheduler's own "succeeded" only means the
session ended, not that the job got done: on 2 Dec the planning routine "succeeded" without pushing.

  python3 .claude/skills/sheet-access/routine_run.py ROUTINE OUTCOME "short note"

ROUTINE: failed-runs | clear-down | planning | cartoon | review | rimmer-fixes
OUTCOME: done (the job got done, nothing for Jon) | action (done, but Jon must do something) |
         failed (the job did not get done: a push refused, a page unreadable, a crash)
The note is public-safe text only (no addresses, no personal details): it is what the panel and the
diagnostic show. Needs KRYTEN_TOKEN; if /k is unreachable it says so and exits 1, and the routine
should mention that in its report (the diagnostic will then call the routine late).
"""
import datetime
import os
import subprocess
import sys

ROUTINES = {'failed-runs', 'clear-down', 'planning', 'cartoon', 'review', 'rimmer-fixes'}
OUTCOMES = {'done', 'action', 'failed'}


def main():
    if len(sys.argv) < 3 or sys.argv[1] not in ROUTINES or sys.argv[2] not in OUTCOMES:
        sys.exit(__doc__)
    note = ' '.join(sys.argv[3:]).strip()[:300]
    at = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    import json
    row = json.dumps({'routine': sys.argv[1], 'at': at, 'outcome': sys.argv[2], 'note': note})
    k = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'k.py')
    r = subprocess.run([sys.executable, k, 'append', 'Routine runs', row], capture_output=True, text=True)
    out = (r.stdout + r.stderr).strip()
    if r.returncode != 0 or 'Wrote' not in out:
        print(f'Routine runs row not written: {out[:300]}')
        sys.exit(1)
    print(f'Routine runs: {sys.argv[1]} {sys.argv[2]} at {at}')


if __name__ == '__main__':
    main()
