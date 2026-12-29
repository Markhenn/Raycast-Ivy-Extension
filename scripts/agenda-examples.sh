#!/usr/bin/env bash
# Runs the Agenda's tests, then compares the run with the whole example map: a missing, unknown or skipped example
# fails. It never writes to Ivy, because the everyday Vitest config leaves the live suite out.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
report=$(mktemp -t agenda-junit) || exit 2
trap 'rm -f "$report"' EXIT
npx vitest run src/agenda --reporter=default --reporter=junit --outputFile.junit="$report"
tests=$?
python3 ~/.claude/skills/example-data/scripts/scenarios.py convert \
  docs/specs/agenda.examples.md "$report" --tests 'src/agenda*.test.ts'
map=$?
[ "$tests" -eq 0 ] || exit "$tests"
exit "$map"
