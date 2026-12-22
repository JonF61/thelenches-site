#!/usr/bin/env bash
# Every offline test of the scripts and the Worker, each in its own process; prints only the
# failures and a count. Run by tests.yml on every pull request, and by hand before pushing.
# The browser checks (worker/test/ui-*.check.mjs) need Playwright and aren't included.
cd "$(dirname "$0")/.." || exit 1
# On GitHub every process that loads lib/claudeusage.js would start counting Claude calls.
export CLAUDE_USAGE_OFF=1
out=$(mktemp)
passed=0
failed=()
for t in scripts/test-*.js scripts/*/*.test.js worker/test/*.test.mjs; do
  if timeout 120 node "$t" >"$out" 2>&1; then
    passed=$((passed + 1))
  else
    failed+=("$t")
    echo "=== FAILED: $t"
    tail -n 30 "$out"
  fi
done
rm -f "$out"
echo "$passed passed, ${#failed[@]} failed"
[ ${#failed[@]} -eq 0 ]
