# Example Mapping: ivy-adapter

## Story

As the Ivy Raycast extension, I want every call to Ivy's command line to come back as either
typed data or one sentence a human can act on, so that no raw exit code, no spawn errno and no
JSON parse throw ever reaches a Raycast view. (proposed)

Scope: `src/lib/ivy.ts` only — the single exec wrapper and its result type. The day-state gate,
the write stamp and every view live in their own maps (see New Stories). (proposed)

## Rules

- R1: Every call spawns the absolute binary `/Applications/Ivy.app/Contents/MacOS/Ivy` with an args array, never through a shell and never with `--sync`. (proposed)
- R2: Every call carries `--json` exactly once. (proposed)
- R3: A spawn `ENOENT` becomes "Ivy isn't installed" — the dotfiles wrapper's exit 127 is gone and an errno must never surface. (proposed)
- R4: stdout is parsed as JSON whatever the exit code; when an envelope parses, the envelope decides the outcome, not the code. (proposed)
- R5: Empty or unparseable stdout falls back to a message keyed on the exit code. (proposed)
- R6: On `ok: false` the result carries Ivy's own `error.code` and `error.message`, and `error.hint` when Ivy sent one. (proposed)
- R7: On `ok: true` the result carries `notes[]` alongside the data — a successful call can be incomplete and says so there. (proposed)
- R8: Command-Line Access being off is its own outcome, not an error message: the caller renders the AccessOff screen. (proposed)
- R9: Each call class gets its own timeout: a write 15 s, a day scan `30 ms x window + 2 s`, a plain read the `useExec` default. (proposed)
- R10: The wrapper never throws. Every path returns a result object. (proposed)

## Examples

### R1: absolute path, args array, no shell, no --sync

- E1.1: `run(["ideas", "add", "Buy milk"])` -> spawns `/Applications/Ivy.app/Contents/MacOS/Ivy` with argv `["ideas", "add", "Buy milk", "--json"]` and no `shell` option. (proposed)
- E1.2: `run(["ideas", "add", "Call Mom && open -a Calendar"])` -> the title arrives as one argv element; Ivy adds an idea titled `Call Mom && open -a Calendar` and nothing is executed. (proposed)
- E1.3: the binary is reached through a symlink instead -> exit 133, empty stdout, SIGTRAP; this is the case R5 has to cover because the path was wrong. (proposed)

### R2: --json exactly once

- E2.1: `run(["status"])` -> argv `["status", "--json"]`. (proposed)
- E2.2: `run(["day", "show", "--json"])` -> argv `["day", "show", "--json"]`, not two copies. (proposed)

### R3: ENOENT means "not installed"

- E3.1: `/Applications/Ivy.app` absent, `run(["status"])` -> result `{ kind: "not-installed" }` whose message names Ivy and the App Store, and contains neither `ENOENT` nor `-2`. (proposed)
- E3.2: `/Applications/Ivy.app` absent, `run(["ideas", "add", "Buy milk"])` -> the same `not-installed` result, so a write surface shows the same sentence as a read surface. (proposed)

### R4: parse the envelope on any exit code

- E4.1: exit 4, stdout `{"error":{"code":"item-not-found","hint":"ivy day show, ivy ideas list","message":"Nothing matches \"99999999\"."},"ok":false}` -> result code `item-not-found`, message `Nothing matches "99999999".`, hint `ivy day show, ivy ideas list`. (proposed)
- E4.2: exit 2 from a missing argument, stdout a full envelope -> treated as that envelope's error, never routed to R5's exit-code map. (proposed)
- E4.3: exit 0, stdout `{"data":{"sessions":[]},"notes":[],"ok":true}` -> result ok with `data.sessions` empty. (proposed)
- E4.4: exit 3 that does emit a full envelope -> the envelope wins; access-off is recognised from `error.code`, and R8's outcome is produced from it rather than from the number 3. (proposed)

### R5: exit-code fallback when stdout says nothing

- E5.1: exit 133, stdout empty -> message "Ivy could not start — the binary path looks wrong." (proposed)
- E5.2: exit 8, stdout empty -> message "Saved on this Mac; iCloud sync failed." (proposed)
- E5.3: exit 7, stdout empty -> message "Ivy's data could not be opened." (proposed)
- E5.4: exit 1, stdout `Segmentation fault: 11` -> a generic message that names the code, e.g. "Ivy failed unexpectedly (exit 1)." (proposed)
- E5.5: exit 6, stdout `{"ok":` (truncated) -> the parse fails, so the exit code decides: a generic message naming 6, not a thrown `SyntaxError`. (proposed)

### R6: Ivy's words, and its hint

- E6.1: exit 6, stdout `{"error":{"code":"day-done","hint":"ivy day keep-going","message":"Today is done, so it accepts no tasks."},"ok":false}` -> the toast title is Ivy's message and the hint `ivy day keep-going` is shown with it. (proposed)
- E6.2: the same envelope with no `hint` key -> the message alone; no empty hint line is rendered. (proposed)

### R7: notes[] on a successful call

- E7.1: `run(["day", "show"])` exit 0, `ok: true`, `notes: [{"code":"calendar-not-authorized","message":"Calendar events are left out: they're on in Ivy, but this process may not read them (see: ivy help status)."}]` -> the day's items are returned **and** that note is on the result, so Today and Agenda can show the footer. (proposed)
- E7.2: the same call with `notes: []` -> result ok, no note, no footer. (proposed)

### R8: access off is an outcome, not a message

- E8.1: Command-Line Access off, `run(["status"])` -> exit 0, `{"data":{"access":"off",...},"ok":true}` -> result `{ kind: "access-off" }`, and the command spawns nothing further. (proposed)
- E8.2: Command-Line Access off, `run(["interest", "list", "--with-tasks"])` -> exit 3, empty stdout -> the same `access-off` result, so both routes reach one screen. (proposed)
- E8.3: Command-Line Access on, `run(["status"])` -> `{"data":{"access":"on","appRunning":true,"dayStart":"00:00","dayState":"going","integrations":{"calendar":"not-authorized","reminders":"off"},"schema":1,"today":"2026-11-21","version":"Ivy 2.1.0 (429)"},"notes":[],"ok":true}` -> result ok, `data.dayState` is `going`, and the caller proceeds. (proposed)

### R9: one timeout per call class

- E9.1: `run(["ideas", "add", "Buy milk"], { class: "write" })` -> spawn option `timeout: 15000`. (proposed)
- E9.2: a 30-day scan -> `timeout: 2900` ms, from `30 x 30 + 2000`; the measured cost of that scan is ~890 ms. (proposed)
- E9.3: a 120-day scan, the preference cap -> `timeout: 5600` ms, from `120 x 30 + 2000`; the measured cost is ~3.5 s. (proposed)
- E9.4: `run(["interest", "list", "--with-tasks"], { class: "read" })` -> no explicit timeout, so `useExec`'s 10 s default stands; the measured cost is ~120 ms for 77 items. (proposed)

### R10: the wrapper returns, it does not throw

- E10.1: stdout `not json at all`, exit 0 -> a result, not an exception; R5 supplies the message. (proposed)
- E10.2: the spawn itself rejects with `EACCES` rather than `ENOENT` -> a result whose message names the code, not a rejected promise reaching the view. (proposed)

## Questions

- R1: should the wrapper drop a `--sync` or `--no-sync` the caller passed, or treat it as a programming error? [drop both from args before spawning, so "never --sync" cannot be broken by a caller] (proposed)
- R5: exit 0 with empty or unparseable stdout — which message? [the generic one naming exit 0, since no envelope means nothing is known] (proposed)
- R7: a call that returns two or more notes — all of them or the first? [all, each rendered as its own line] (proposed)
- R9: a write that hits the 15 s timeout — can the extension know whether the write landed? [no; the message says the result is unknown and the view refetches] (proposed)
- E5.4: the generic message's exact wording, since it is the one string Ivy did not write [name the code and point at Ivy, e.g. "Ivy failed unexpectedly (exit 1). Try the same thing in Ivy."] (proposed)

## New Stories

- `lib/stamp.ts` — the cross-command write stamp, and the two untested Raycast assumptions behind it (a `Cache` write visible in another command's process; a re-activated view re-running its mount effect). Its own map, because its rules are about Raycast, not about Ivy. (proposed)
- The day-state gate — deriving a row's own state from today's `dayState` plus the row's `day`, and which action each state enables. Belongs with the item actions, not the wrapper. (proposed)
- Quick Add, Add Task form, read model + coverage contract, Agenda, Deep Sweep, Search, Today, Interests, Start/End Day, AI tools — one map each, in the design's build order. (proposed)
