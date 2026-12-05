#!/bin/bash
# Runs every check set and keeps the names of any failing checks (not only the totals).
cd "$(dirname "$0")/.." || exit 1
for t in company tenancy discovery kpi-review today today-actions fast dashboard org demo-board speaker voice agents budget projects tasks keys roles departments; do
  out=$(node "test/$t-test.js" 2>&1)
  echo "$t: $(echo "$out" | tail -1)"
  echo "$out" | grep "^FAIL" | sed 's/^/   /'
done
