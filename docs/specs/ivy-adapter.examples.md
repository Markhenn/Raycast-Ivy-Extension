# Example Mapping: ivy-adapter

## Story

As the Ivy Raycast extension, I want every call to Ivy's command line to come back as either
typed data or one sentence a human can act on, so that no raw exit code, no spawn errno and no
JSON parse throw ever reaches a Raycast view.

Scope: `src/lib/ivy.ts` only — the single exec wrapper and its result type. The day-state gate,
the write stamp and every view live in their own maps (see New Stories).

## Rules

- R1: `run()` takes a **structured call** - subcommand words, positional values, named options - and builds the argv itself, so an option name can only ever come from our own code and no user text can be read as a flag. It spawns the absolute binary `/Applications/Ivy.app/Contents/MacOS/Ivy`, never through a shell, and never emits `--sync` or `--no-sync`.
- R2: `run()` appends `--json` itself, and a caller has no way to pass it: `options` is a keyed object whose keys are Ivy's option names, and `json` is not one of them.
- R3: A spawn `ENOENT` becomes "Ivy isn't installed" — the dotfiles wrapper's exit 127 is gone and an errno must never surface.
- R4: stdout is parsed as JSON whatever the exit code; when an envelope parses, the envelope decides the outcome, not the code. The envelope's keys are `ok`, `notes`, then `data` or `error`, plus `sync` on a write.
- R5: Empty or unparseable stdout falls back to a message keyed on the exit code.
- R6: On `ok: false` the result carries Ivy's own `error.code` and `error.message`, and `error.hint` when Ivy sent one. Callers branch on `error.code`, never on the exit number.
- R7: On `ok: true` the result carries `notes[]` alongside the data — a successful call can be incomplete and says so there.
- R8: Command-Line Access being off is its own outcome, not an error message. The gate lives inside `run()` and is lazy: `run()` makes the call it was asked for, classifies exit 3 as access-off. There is no cached boolean: a past success does not establish that the switch is still on, and an `ENOENT` establishes nothing about it either. No call is spent asking, and no command can forget the gate because `run()` is the only route to the binary.
- R9: `run()` spawns through `node:child_process` `execFile`, never a React hook, because a `no-view` command has no React. Each call class carries an explicit timeout: a write 15 s, a plain read 10 s, a day scan `30 ms x window + 2 s`. No class relies on a default supplied by something else.
- R10: The wrapper never throws. Every path returns a result object, and that covers stdout which is valid JSON of the **wrong shape**: `run()` validates the envelope, and each operation validates the fields it consumes, before any typed result is built. A type declares what we expect; only a check establishes what the binary returned.
- R11: Ivy's `message` is not always one short line, so the result splits it at the first newline: first line is the title, the rest is detail. Neither is capped. A width cap is the business of whichever surface renders it, not of the adapter.
- R12: `run()` returns a discriminated domain result. Ivy's envelope type stays inside `lib/ivy.ts` and is never exported, so no caller walks the wire shape.
- R13: A write reports where the change went in `sync`, which has four values, and the `pending` value carries a note saying the change has not left this Mac.
- R14: A **write** whose reply times out or cannot be read is `unconfirmed`, never `error`. The extension cannot know whether Ivy committed it, so it must not say anything that invites a retry. A **read** in the same state is an ordinary error, because a read commits nothing.

## Examples

### R1: a structured call, not a flat array

- E1.1: `run({ sub: ["ideas", "add"], positional: ["Buy milk"], options: {} })` -> spawns `/Applications/Ivy.app/Contents/MacOS/Ivy` with argv `["ideas", "add", "--json", "--", "Buy milk"]` and no `shell` option. Positional values sit after an end-of-options `--`, and `--json` before it, because everything after `--` is positional (**D30 A**, measured 2026-11-30).
- E1.2: `positional: ["Call Mom && open -a Calendar"]` -> the title arrives as one argv element; Ivy adds an idea titled `Call Mom && open -a Calendar` and nothing is executed.
- E1.4: `options: { notes: "--no-sync" }` -> argv `["ideas", "add", "--notes=--no-sync", "--json", "--", "Buy milk"]`, and the note is stored verbatim. An option value travels in the `--opt=value` form, because Ivy's parser takes the *next* token as a value and so swallows any value beginning with a dash (**D30 A**, measured: `--notes "- ask about the crown"` exits 2 `Missing value for '--notes <notes>'`, while `--notes="- ask about the crown"` parses). Nothing scans user values for flags; the shape of the argv is what makes a dash-leading value safe.
- E1.5: a caller tries to put `--sync` in `options` -> there is no such key, so it fails to compile. "Never `--sync`" is a property of the type, not a runtime strip.
- E1.3: the binary is reached through a symlink instead -> the child dies on SIGTRAP with empty stdout; `execFile` surfaces that as `signal: "SIGTRAP"` with a null code, which is the case R5 has to cover because the path was wrong.
- E1.6: `run({ sub: ["changes"], options: { since: "<token>" } })` -> argv `["changes", "--since=<token>", "--json"]`. The Agenda asks this way whether anything changed since it last read.
- E1.7: `run({ sub: ["task", "complete"], positional: ["<id>"], options: { on: "2026-12-28" } })` -> argv `["task", "complete", "--on=2026-12-28", "--json", "--", "<id>"]`; `run({ sub: ["task", "move"], positional: ["<id>"], options: { to: "2027-05-14" } })` -> argv `["task", "move", "--to=2027-05-14", "--json", "--", "<id>"]`. The Agenda names the day of a change this way.

### R2: --json exactly once

- E2.1: `run({ sub: ["status"] })` -> argv `["status", "--json"]`.
- E2.2: there is no call that produces `--json` twice, because no caller can supply it. A type-level example: `options: { json: true }` does not compile.

### R3: ENOENT means "not installed"

- E3.1: `/Applications/Ivy.app` absent, `run({ sub: ["status"] })` -> result `{ kind: "not-installed" }` whose message names Ivy and the App Store, and contains neither `ENOENT` nor `-2`.
- E3.2: `/Applications/Ivy.app` absent, a capture call -> the same `not-installed` result, so a write surface shows the same sentence as a read surface.

### R4: parse the envelope on any exit code

- E4.1: exit 4, stdout `{"error":{"code":"item-not-found","hint":"ivy day show, ivy ideas list","message":"Nothing matches \"99999999\"."},"ok":false}` -> result code `item-not-found`, message `Nothing matches "99999999".`, hint `ivy day show, ivy ideas list`.
- E4.2: exit 2 from a missing argument, stdout a full envelope -> treated as that envelope's error, never routed to R5's exit-code map.
- E4.3: exit 0, stdout `{"data":{"sessions":[]},"notes":[],"ok":true}` -> result ok with `data.sessions` empty.
- E4.4: exit 3 that does emit a full envelope -> the envelope wins; access-off is recognised from `error.code`, and R8's outcome is produced from it rather than from the number 3.
- E4.5: `task show 01a1db87` -> exit 5, `{"error":{"code":"ambiguous-item","message":"\"01a1db87\" matches ... 01a1db87-9b58-713f-..., 01a1db87-97ad-733a-..., ..."},"notes":[],"ok":false}` - no `hint`, and 23 full ids inline, 727 characters of message. Measured.
- E4.6: exit 2 carries four distinct codes, measured in one sitting - `usage` (`task show` with no id), `invalid-day` (`day show 2026-11-99`), `invalid-id` (`task show PER`), `unknown-command` (`nosuchcommand`) -> the result exposes `error.code`, and nothing in the extension branches on the number 2.
- E4.7: `ideas add "x" --interest Inbox` exit 0 -> `{"data":{"added":[{...}]},"notes":[],"ok":true,"sync":"app"}` - the envelope carries a fourth top-level key, `sync`, on a write, as a sibling of `ok` and `notes` rather than inside `data`. The result type exposes it. Measured.
- E4.8: `task delete <id>` exit 0 -> `{"data":{"canceled":[],"deleted":["01a208ec-..."],},"notes":[],"ok":true,"sync":"app"}` - the same `sync` key, and both `canceled` and `deleted` are always present with one of them empty, so a caller reads which array is non-empty rather than which key exists. Measured.

### R5: exit-code fallback when stdout says nothing

- E5.1: the child is killed by SIGTRAP, so `execFile` reports `signal: "SIGTRAP"` and `code: null`, not 133 -> message "Ivy could not start, the binary path looks wrong." 133 is the shell's 128+5 convention and never reaches a directly spawned child, so the rule branches on the signal first and on the code second.
- E5.2: exit 8, stdout empty -> message "Saved on this Mac; iCloud sync failed."
- E5.3: exit 7, stdout empty -> message "Ivy's data could not be opened."
- E5.4: exit 1, stdout `Segmentation fault: 11` -> a generic message that names the code, e.g. "Ivy failed unexpectedly (exit 1)."
- E5.5: exit 6, stdout `{"ok":` (truncated) -> the parse fails, so the exit code decides: a generic message naming 6, not a thrown `SyntaxError`.

### R6: Ivy's words, and its hint

- E6.1: exit 4, `{"error":{"code":"item-not-found","hint":"ivy day show, ivy ideas list","message":"Nothing matches \"99999999\"."},"notes":[],"ok":false}` -> title is Ivy's message, and the hint `ivy day show, ivy ideas list` is shown with it. Measured.
- E6.2: exit 2, `{"error":{"code":"invalid-day","message":"\"2026-11-99\" isn't a day. Use today, tomorrow, yesterday or YYYY-MM-DD."},"notes":[],"ok":false}` -> the message alone; no empty hint line is rendered. Measured: this envelope has no `hint` key at all.
- E6.3: `ideas add ""` -> exit 2, `{"error":{"code":"usage","message":"A task needs a title."},"notes":[],"ok":false}` -> one short sentence, shown as-is. Measured, and it is the empty-title path Quick Add will hit.

### R7: notes[] on a successful call

- E7.1: `run(["day", "show"])` exit 0, `ok: true`, `notes: [{"code":"calendar-not-authorized","message":"Calendar events are left out: they're on in Ivy, but this process may not read them (see: ivy help status)."}]` -> the day's items are returned **and** that note is on the result, so Today and Agenda can show the footer.
- E7.2: the same call with `notes: []` -> result ok, no note, no footer.
- E7.3: an `ok: false` envelope -> it carries `notes: []` as well, measured on every error probed, so the failure path reads `notes` as well as the error, not the error alone.
- E7.4: `ok: true` whose `notes` array holds entries that are not notes - a number, `null`, one missing `message`, one missing `code` -> every malformed entry is dropped and only the well-formed note reaches the result, so no surface reads `.message` off something that has none (R10). Added at ship time: the filter was written during review but nothing held it in place.

### R8: access off is an outcome, not a message

- E8.1: Command-Line Access off, `run({ sub: ["status"] })` -> exit 0, `{"data":{"access":"off",...},"ok":true}` -> result `{ kind: "access-off" }`. `status` is the one command documented to work while access is off, so this path fires only when a caller actually asks for `status`, not as a pre-flight.
- E8.2: Command-Line Access off, `run({ sub: ["interest", "list"], options: { withTasks: true } })` -> exit 3, empty stdout -> the `access-off` result. Under the lazy gate this is the **primary** access-off path, because nothing asks `status` first.
- E8.4: two `run()` calls in one process with access on -> two spawns in total, one per requested subcommand, and no `ivy status` on either. Each call classifies access from its own reply, so a switch flipped between the two is caught on the second. A capture costs one spawn and about 82 ms, not two and about 200 ms.
- E8.5: a command that never calls `run()` cannot skip the gate, because there is no other route to the binary. The gate is unforgettable by construction, not by convention.
- E8.6: exit 3 whose stdout is valid JSON but not an envelope, such as `null` -> the `access-off` result, **not** `unconfirmed`. Exit 3 means Ivy refused the whole command, so the outcome is known whether or not the reply parsed, and losing the message costs the user the one instruction they need on first run. The unparseable path already reads this way (E8.2); this pins the parseable one, which took the write branch first and dropped it. Added at ship time, found by the outside reviewer.
- E8.3: Command-Line Access on, `run({ sub: ["status"] })` -> `{"data":{"access":"on","appRunning":true,"dayStart":"00:00","dayState":"going","integrations":{"calendar":"not-authorized","reminders":"off"},"schema":1,"today":"2026-11-21","version":"Ivy 2.1.0 (429)"},"notes":[],"ok":true}` -> result ok, `data.dayState` is `going`, and the caller proceeds.

### R9: one timeout per call class

- E9.1: a capture call with `class: "write"` -> spawn option `timeout: 15000`. The 15 s is `[estimated]`: a margin over the 8 s `[measured: documented]` ceiling that `ivy help sync` states for a self-pushed change ("otherwise the command sends it, waiting up to 8 seconds"). Not derived, chosen.
- E9.2: a 30-day scan -> `timeout: 2900` ms, from `30 x 30 + 2000`; the measured cost of that scan is ~890 ms.
- E9.3: a 120-day scan, the preference cap -> `timeout: 5600` ms, from `120 x 30 + 2000`; the measured cost is ~3.5 s.
- E9.4: an index call with `class: "read"` -> spawn option `timeout: 10000`, stated rather than inherited. `[measured: this review, 3 runs]` 119 / 122 / 123 ms for 77 items, and `ideas list` 111 ms, so the two index calls cost 230 ms together. `useExec`'s default is irrelevant here: it is a `@raycast/utils` hook and this slice's only command is `no-view`.

- E9.5: a `write` whose child never answers -> `run()` still returns within its own stated bound, as `unconfirmed`. Node's `timeout` is not a bound on its own: `execFile` sends one `killSignal` and then waits for the child's `close`, so a child that ignores `SIGTERM`, or a grandchild holding the pipe, keeps the promise pending. `[measured: this ship]` a SIGTERM-ignoring child settled after 20292 ms against a 2000 ms timeout. The adapter therefore races its own deadline and reports the timeout itself. A `read` on the same path says Ivy did not answer in time (E14.1 and E14.3 own those two wordings). Added at ship time, found independently by three reviewers.
- E9.6: any call -> the child's stdin is closed as soon as it is spawned, so nothing Ivy does can leave it waiting on input that will never come. A title or note of exactly `-` is the live case: Ivy reads stdin for a bare dash, and an open pipe turned that into a full timeout reported as `unconfirmed` for a capture that never happened. `[measured: this ship]` a stdin-reading child resolves in 4 ms with stdin closed and is killed by the timeout without it. Same rule as the timeout above, for the same reason: nothing is left to a default (R9). Added at ship time, found by the red team.

### R10: the wrapper returns, it does not throw

- E10.1: stdout `not json at all`, exit 0 -> a result, not an exception; R5 supplies the message.
- E10.2: the spawn itself rejects with `EACCES` rather than `ENOENT` -> a result whose message names the code, not a rejected promise reaching the view.
- E10.3: stdout `null`, exit 0 -> valid JSON, wrong shape. The envelope check rejects it and the result says Ivy's reply could not be read; nothing reads `.ok` off `null`.
- E10.4: stdout `{"ok":false}` with no `error` key -> the envelope check rejects it, so R6 never reads `error.message` off a missing object.
- E10.5: a capture whose stdout is `{"ok":true,"data":{"added":[]}}` -> the operation's own validator sees an empty `added`, so no typed ok result is built. Being a write, it becomes `unconfirmed` (R14) rather than an error, because an empty `added` does not establish that nothing was stored. Without this check E5.1 would read `added[0].interest.title` off `undefined` and throw, which is the one path that defeats R10 while stdout parses cleanly.

### R12: a domain result, not Ivy's envelope

- E12.1: a capture call, ok -> result `{ kind: "ok", data: { added: [Idea] }, notes: [], sync: "app" }`; no caller reads `ok` or the envelope. The operation's payload is nested under `data` rather than spread onto the result (**D31 A**): `task show` returns an item flat in `data` carrying its own `notes` **string**, which a spread would silently overwrite with the envelope's `notes[]`, losing the item's note text. Measured 2026-11-30.
- E12.2: exit 4 -> result `{ kind: "error", code: "interest-not-found", title: "No interest matches \"Inbux\".", detail: "", hint: "ivy interest list", notes: [] }`; no caller reads `error`.
- E12.3: `lib/types.ts` exports `Task`, `Idea`, `Interest`, `IvyNote` and the result union, and does **not** export the envelope type; an import of it from outside `lib/ivy.ts` fails the build.

### R13: where a write went

- E13.1: Ivy open, any capture -> `sync: "app"`, so Ivy itself sends the change. Measured.
- E13.2: Ivy closed and the push finishes inside its window -> `sync: "pushed"`. Receipt: `ivy help sync`, "otherwise the command sends it, waiting up to 8 seconds (\"pushed\")". Not reproduced here, so its test is a fixture.
- E13.3: Ivy closed and the push does not finish -> `sync: "pending"` **and** a note. Receipt: the same help line, "or leaves it for the next sync (\"pending\", with a note)". Fixture, and the one case R7 exists to surface.
- E13.4: `--no-sync` -> `sync: "off"`. Recorded for completeness; R1 forbids this extension from passing either sync flag, so it is unreachable here.

### R14: a write with no readable reply is unconfirmed, not failed

- E14.1: a capture call reaches its 15 s timeout -> result `{ kind: "unconfirmed" }`. Whether the idea exists is unknown, so no message may suggest trying again.
- E14.2: a capture call exits 0 with unparseable stdout -> `{ kind: "unconfirmed" }` as well, rather than R5's generic exit-code message. For a write the state is what matters, not the code.
- E14.3: an index call exits 0 with unparseable stdout -> R5's generic message, not `unconfirmed`, because nothing was written and retrying is free.
- E14.4: a capture call returns an **explicit** error envelope, for example `interest-not-found` at exit 4 -> `{ kind: "error" }`, and nothing was created. Measured. Only an explicit rejection establishes that, which is why E14.1 and E14.2 cannot share it.

### R11: a message is not always one short line

- E11.1: `task show` with no id -> exit 2, `error.message` is four lines - `Error: Missing expected argument '<id>'`, then `Help:  <id>  The item: a task's id or part of it...`, then `Usage: ivy task show <id> [--json]...`, then `  See 'ivy task show --help' for more information.` -> title is the first line, the remaining three are detail; the help dump never becomes a toast title. Measured.
- E11.2: the `ambiguous-item` message from E4.5, one line of 727 characters -> title is that whole line and detail is empty, because the adapter caps nothing; the surface rendering it truncates to its own width and keeps the full text for a copy action. Measured.
- E11.3: `{"error":{"code":"usage","message":"A task needs a title."},...}` -> one line, under the cap, shown whole with no detail section. Measured.

## Questions

- R1: does Ivy accept a positional value that begins with `--`, and does it honour a `--` end-of-options separator? **Answered 2026-11-30, measured read-only.** Ivy swallows any dash-leading positional or option value, and honours `--`, after which `ivy task show --json -- --version` reports `"--version" isn't an id` rather than reading a flag; `--json` must come before the `--`. The `--opt=value` form carries a dash-leading option value. [pass positionals after `--` and option values as `--opt=value`, which is what **D30 A** adopted]
- R5: exit 0 with empty or unparseable stdout — which message? [the generic one naming exit 0, since no envelope means nothing is known]
- R7: a call that returns two or more notes — all of them or the first? [all, each rendered as its own line]
- R9: a write that hits the 15 s timeout — can the extension know whether the write landed? [no; the message says the result is unknown and the view refetches]
- R5: the generic message's exact wording in E5.4, since it is the one string Ivy did not write [name the code and point at Ivy, e.g. "Ivy failed unexpectedly (exit 1). Try the same thing in Ivy."]
- R11: each surface's own width cap [120 characters for a HUD and a toast, which is roughly their width; a Detail view caps nothing and shows the message whole]
- R9: `ivy changes --wait` needs a fourth call class, since its own `--timeout` defaults to 60 s and the spawn timeout has to sit above it; and R6's code list gains `invalid-token` (exit 2), on which a caller drops its token and refetches whole. Out of this slice because nothing here calls `changes`; recorded so step 4 does not read R9 and R6 as closed. [add the `watch` class and the `invalid-token` branch in the Agenda's map, not here]
- R6: `invalid-id` and `ambiguous-item` both arise only when a partial id is sent, and the extension always holds a full id from the index - so are they reachable at all outside the AI tools layer? [not reachable from a view; the AI tools map carries them]

## New Stories

- `lib/stamp.ts` — the cross-command write stamp, and the two untested Raycast assumptions behind it (a `Cache` write visible in another command's process; a re-activated view re-running its mount effect). Its own map, because its rules are about Raycast, not about Ivy.
- The day-state gate — deriving a row's own state from today's `dayState` plus the row's `day`, and which action each state enables. Belongs with the item actions, not the wrapper.
- Quick Add, Add Task form, read model + coverage contract, Agenda, Deep Sweep, Search, Today, Interests, Start/End Day, AI tools — one map each, in the design's build order.
