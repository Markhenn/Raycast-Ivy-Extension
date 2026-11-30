#!/bin/sh
# E9.6's fixture. Reads stdin to EOF, then prints a valid ok envelope.
#
# With the child's stdin left as an inherited open pipe, `cat` never sees EOF, the child never
# prints, and the call runs to its deadline. With stdin closed at spawn, `cat` returns at once and
# the envelope arrives. The difference is the whole example: `kind` is "ok" only with the fix.
#
# Ivy itself does this for a bare `-` option value (recorded learning: ivy-cli-dash-values). This
# fixture stands in for it so no test has to write to real data, and so the case is reachable
# without Ivy installed at all.
cat >/dev/null
printf '{"data":{"items":[]},"notes":[],"ok":true}\n'
