# Plan: build step 4, reading Ivy and the Agenda

A Raycast command, "Agenda": everything planned in Ivy in one list, in date order, with six actions.

**The spec is `docs/specs/agenda.examples.md`** (22 rules, 167 examples). This plan says how to build it and does not
repeat it. Rule and example IDs below are from that map unless they say "adapter". Where the design
(`docs/designs/raycast-ivy-extension.md`) disagrees, the map wins. A scope change goes into the map before this plan is
approved.

Status: reviewed by `/plan-eng-review` on 2026-12-29. Mark's answers are under "Decisions". Piece 1 corrected the same
day, after it was built: where "today has ended" is read, what is dropped before the merge, and one queue for the whole
module (E1.7, E2.8, E2.9). Corrected again after piece 2 was built and read by several readers (Mark, 2026-12-29): 62
days ahead instead of 7, the check asks for the day too, a failure is tried again by itself, and each opening makes its
own reading. The same task at two times is two rows (D36 A), and tasks that repeat after
completion are never merged (D37 A). A row says so while Ivy isn't running (D39 A). Piece 3 brought in line with the live
write test after it ran (Mark, 2026-12-29): moved dates get rows of their own, and Complete never sends a day (D47 A and D48 A
after the live test).

## Pieces, one after another

Each piece is its own branch and PR, merged and checked against the map before the next one starts. No parallel lanes.

| Piece | Rules | New files | Changed files | How it is checked by itself |
|---|---|---|---|---|
| 1 Reading | R1 to R6, without E5.6 | `src/agenda-read.ts`, `src/agenda-day.ts`, `src/agenda.test.ts`, `src/agenda-real.test.ts`, `test-fixtures/fake-ivy.ts`, `scripts/agenda-examples.sh` | `src/lib/types.ts`, `eslint.config.js`, `CLAUDE.md`, `.gstack/pregate.json` | the wrapper `scripts/agenda-examples.sh`, plus R6 against the real Ivy, read-only |
| 2 The list | R7 to R11, R19, R20 without E20.6, R21 | `src/agenda-view.ts`, `src/agenda-control.ts`, `src/agenda.tsx` | `package.json`, `README.md`, `src/lib/ivy.ts`, the adapter map, the map | the wrapper, and opening the command in Raycast: the list is right, nothing can be changed yet |
| 3 The actions | R12 to R18, R3 with E3.10 to E3.17, E5.6, E20.6, E20.15 | none; the live write test and its files are there already | `src/lib/ivy.ts`, the adapter map, the map, `src/agenda-read.ts`, `src/agenda-day.ts`, `src/agenda-view.ts`, `src/agenda-control.ts`, `src/agenda.tsx`, `README.md` (it still says that nothing can be changed from the Agenda), and the tests | the wrapper, then each action by hand on a `[TEST]` task |

Pieces 1 and 2 cannot change anything in Ivy. A revert undoes them. Piece 3 writes to the real task list, and a revert
does not bring back a task that was wrongly completed or moved, so its PR gets gstack's second look.

**Mark's tracker tab opens the build of each piece in its own workspace.** This plan and the map are all a builder needs.

## Before building

- Run `npm install` first; a new workspace has no `node_modules`.
- **Never change anything in the real Ivy.** No `npm run test:live`, no `npm run test:live-agenda`, no `IVY_LIVE=1`, no
  `IVY_LIVE_AGENDA=1`, and don't open Ivy: opening it, like
  any write, moves unfinished tasks of ended days back to Ideas. The live write test is done and does not run again. Before
  anyone runs it all the same, see "Done: the live write test" below: its stop needs a second check first.
- Call Ivy by its real path, never through a symlink (`CLAUDE.md` says why). Reading is fine: `npm test` does it.
- The repository is public. See "Privacy boundary".
- A new test needs its example in the map first. Never quote another map's example ID in a test name.
- Don't push or open a PR until Mark says so.

## How it fits together

```
agenda.tsx            Raycast and React only: draws the state, passes key presses on
   |
agenda-control.ts     what is on screen now: loading, failed, or list; runs an action, then reads again
   |          \
   |           agenda-view.ts    reading -> sections, rows, words, the actions of a row (pure)
   |
agenda-read.ts        102 calls -> one list of planned tasks, or one failure
   |
lib/ivy.ts run()      the only way to Ivy (exists)

agenda-day.ts         every date calculation, used by read, view and control (pure)
```

No new dependency: React and its types already come with `@raycast/api`. Only `agenda.tsx` imports `@raycast/api`.
Everything else gets `run`, `showToast`, `open` and `closeMainWindow` passed in, the way `src/quick-add-logic.ts` gets
`run` today. That is what makes the rules testable outside Raycast.

The agenda files stay in `src/`, not `src/lib/`. The adapter's ID check reads all of `src/lib`, and both maps define
the same IDs, so an agenda test in there would count for the wrong map.

## Piece 1: reading

`readAgenda(run, signal?): Promise<IvyResult-failure | AgendaReading>`, where `AgendaReading` is
`{ today, ivyRunning, token, tasks: PlannedTask[], notes: IvyNote[] }`, and a `PlannedTask` is a `Task` with a day and `lookOnly`.

1. `status` alone. It gives today and whether Ivy itself runs (`appRunning`, R21), and it stops everything when
   Command-Line Access is off (E5.2). The reading does not use its
   `dayState`: today can be marked done after `status` has answered and before the token, and no check would ever find that
   (E2.9). Then `changes` without options, for a token. The token comes before the rest, so a change made during the
   reading is found by the next check (E20.7).
2. The other 100 calls: the index, 36 searches, 63 days: today and the 62 days after it, because no two months are
   longer (E2.10). They go through one queue, 8 at a time. The first failure is the
   answer; no new call starts after it, and calls already running are left to finish or time out unread (R5). All
   readings and checks share the queue, which belongs to the module, whichever `run` is passed in: a new reading waits
   for calls that are still running, so there are never more than 8 (E2.8). **Every reading is a new one:** who asks
   during a reading does not get that reading's result, because it may be older than the question (E11.5, E17.1).
   Whoever no longer wants a reading aborts its `signal`, and none of its waiting calls starts.

   Whether today has ended comes from the `state` in the reply of `day show` for today. It is read after the token, so
   it is right for the reading, and a later change is found by the next check. Piece 3 keeps the whole state, see "Begin Day".
   An unknown `state` there fails the call.
3. Every item is checked before anything is dropped, finished ones too (E5.3). One bad item fails the call:
   - `id` is a complete id. Ivy also accepts a part of one, so a cut-off id could change another task.
   - `state` is `incomplete`, `completed` or `canceled`. **Open means `incomplete`.** An unknown state fails instead of
     making tasks disappear.
   - `title` is a string, `day` is `YYYY-MM-DD`, and every entry in the index's `tasks[]` has one. Without that check a
     task whose day is missing would pass for an idea. An item in `day show` needs no `day`, but one it has is checked.
   - `notes`, `time`, `repeat`, `repeatAfter` and `interest` have the right type when they are there.

   The check is here and not in the adapter's `produces`, which refuses an empty array, while `interests: []` and
   `results: []` are valid answers (E5.4).
4. Drop every open item on a day that has ended, then merge by id: `day show`, then index, then search (E2.7). If two
   `day show` answers carry the same id, the earlier day wins. The dropping comes first because a day that is done still
   lists open tasks that have left it, and that entry would win over the task's new day (E1.7). Finished items stay for
   the merge: a completed copy has to win over an older open one.
5. Drop finished items and ideas, which leaves what is planned (R1). Mark look-only rows (R4), then keep one row per
   task that repeats on a schedule (R3). Two rows are the same scheduled task when title, interest id, `repeat` and
   `time` are all equal; two without a time count as equal (E3.7). A task with `repeatAfter` is never merged (E3.9).
   Piece 3 adds the rows for moved dates here, see "Moved dates get a row".
6. Drop the note `overdue-days-pending`, which every reply carries and which is normal. Keep any other note once, however
   many replies carry it (E5.5). Showing it is E5.6, in piece 3.

Measured on Ivy 2.1.1, 2026-12-29, field names and counts only:

- An item in `day show` has **no `day` field**. The day is on the reply (`data.day`) and has to be put on each item.
- The same id carries the same fields in the index, search and `day show`, so taking a whole item from the
  winning source loses nothing.
- The reading takes about 1.5 s, 8 at a time (measured with 101 calls; 1.0 s with the 47 of the first version). Every
  id in every reply was complete, 36 characters.
- From the day after tomorrow on, `day show` also returns calculated dates of repeating tasks. `task show` does not know
  their ids. That is what "look-only" means.
- `day show` on an ended day still lists tasks that went back to Ideas, as `incomplete`.
- `repeat`, `repeatAfter` and `time` are strings (`3w`, `14:00`). `Task` in `types.ts` gets them as optional fields.

The order in step 5 matters: marking comes before collapsing, because E3.3 keeps a look-only row although a later date
of the same task is stored.

R6 runs against the real Ivy in `npm test`. It turns each reply into field names and types first and asserts on that,
so a failing assertion cannot print a title. It also checks that every state is one of the three above, because a type
alone would not notice Ivy renaming one. If the index has no task at all it fails with a named precondition.

## Piece 2: the list

- **`agenda-view.ts`** turns a reading into sections with headings, and each row into its title and an ordered list of
  marks: star, repeat with words, time, notes, interest (R7 to R9). `agenda.tsx` only maps a mark to an icon.
- **Filtering** is Raycast's own (R10): the title is searched anyway, and the interest goes into the row's `keywords`.
  `filtering={{ keepSectionOrder: true }}` is required. Without it Raycast may reorder the sections by match quality,
  and the list would no longer be in date order.
- **`Nothing planned`** (E11.4) is drawn only when the reading has no tasks. Raycast shows the same empty screen
  when a search matches nothing, and "Nothing planned" would be wrong there.
- **`agenda-control.ts`** holds one of three states: loading, failed, list. Try Again reads again, and does something only
  while a failure is on screen, so pressed twice it makes one reading (E2.8). Nothing is stored (E11.5). Loading has an
  empty screen of its own, "Reading Ivy…", because Raycast shows "No Results" once something is typed (E11.7).
- **One job at a time.** A job is a check or a reading, and `begin(job)` puts it in place of whatever is running or
  waiting. A new opening and Try Again use that, and a reading after an action will: its result is always newer than the
  moment it was asked for. Closing drops the job too: no further call starts, and nothing it finds is shown (E20.8).
- **Keeping up with Ivy** (R20): `agenda-control.ts` asks `status` and then `changes --since=<token>` 3 seconds after
  the last reading or check ended. The same day, the same token and `appRunning` as before mean
  nothing changed. Anything else, a failure
  included, starts a full reading, and the old rows stay until it is done. The day is asked for because the token can
  stay the same when only Ivy's day turns, also between `status` and `changes` of one reading (E20.9). No check runs
  during a reading or an action. `agenda.tsx` stops the timer when the command ends. Measured 2026-12-29: each of the
  two calls takes about 40 ms, and the token stays the same while nothing changes. Piece 3 adds `dayState` to what is compared,
  see "Begin Day".
  - **After a failure it goes on by itself** (E20.10 to E20.14): 3, 6, 12, 24 and 48 seconds from the end of one try to
    the next, then a minute each time. The failure stays on screen until a reading works. Failures in a row are
    counted, readings and checks apart (E20.14). While a failure is on screen, the failed readings set the wait, and a
    reading that works sets them to zero. While the list is on screen, the failed checks do, although the readings after
    them work, or they would cause 102 calls every few seconds; a check that is answered sets them to zero.
  - `IvyOptions` gets `since` for this. The adapter's map gets its example first (see "Changes to the maps").
  - `--wait` is not used: it would keep a process open for up to a minute.
  - Raycast has no event for "the window is visible again". The timer has to cover it, so E20.3 is checked by hand.
- **Ivy isn't running** (R21): reads never reach iCloud (`ivy help sync`), so without a running Ivy the changes made on
  other devices are missing. `agenda-view.ts` puts a notice above the sections, or under the heading `Nothing planned`
  when there are none, because with a row there Raycast does not draw its empty screen. It is Ivy's `status` that says
  so, in a call every reading and check makes anyway. The Agenda never syncs by itself: Ivy does, once it is open.
  - Raycast filters the notice's row like any other. So the notice also carries a `List.EmptyView`, "No Results" with the
    same warning, which Raycast draws beside rows only when none of them matches (E21.9, E21.10). It is drawn with the
    notice only: while Ivy runs, Raycast's own "No Results" stays (E10.4).
  - `agenda.tsx` opens Ivy with `Action.Open` on `IVY_APP`. Raycast's documentation: it opens a file or folder "just as
    if you had double-clicked the file's icon", and "the main window is closed after the file is opened". What shows
    when Raycast is opened again follows its "Pop to Root Search" setting. Unlike Open in Ivy (E13.4) that is left so:
    an Agenda that is still there takes the row away by itself. What happens to a command whose window is closed is not
    documented, so E21.7 is checked by hand.
- **R19:** the sentence about what can be missing goes into the README and the command's `description`. A test reads
  both files.

## Piece 3: the actions

**Done: the live write test** (D54 A), run on Mark's word on 2026-12-29 against Ivy 2.1.1 (439), before and after Begin Day.
`src/agenda.live.test.ts` with its steps in `test-fixtures/agenda-live-steps.ts`, and its own command
`npm run test:live-agenda`. It is not run again: the four `[TEST] Repeat` tasks Mark made for it are used up. When one of them
is missing the test stops and changes nothing. It does not make them itself, because cleaning up a series takes `--following`,
which deletes many dates at once.

**Before anyone runs it again,** the stop has to be checked again after the lookup (D67 A). `change()` looks at the stop, then
asks Ivy for the task, then changes it. When the run is stopped during that lookup, the change is still sent. The title check
holds, so it can only reach a `[TEST]` task.

The map has the answers, measured, and so does the invented Ivy:

| Question | Answer |
|---|---|
| Does an action on one date touch another date? (R18) | No, for none of the four kinds of change. All actions stay. |
| Where is a completed task? (R14, R15) | On its planned day, also when that day is still to come. Only Ivy's journal has the day it was done. |
| `task complete` without `--on` | Works on a task of a later day too. The journal has the real time. |
| `task complete --on=<day>` | A later task: today and yesterday accepted. A task on today: the same while today is planning; once it is going, both are refused with `day-going`. The journal says 12:00. |
| What the replies carry (E17.13) | `changed[]` without the task's day for a completion, `moved[]` and `to` for a move, `sync` for both. |
| What a moved date keeps (E18.5) | Its id, repeat rule and time. |
| What a date sent to Ideas keeps (E18.6) | Its id and repeat rule. Its time is gone, also after planning it again. |

**Tried by hand** by Mark on 2026-12-29: plain Complete (Command+Return) on a *later* date of a repeating task, and Complete
on…. Both did what Mark expected. The live write test had measured the plain `task complete` only on today's date of such a task
(E18.1) and on a later task that does not repeat (E17.13).

**Not measured:**

- `--on` for a task of a later day once today is going (E12.6). It was measured while today was planning. Ivy's help allows it
  for "a task on a day still planning", and later days are.

Then, in this order:

1. **Moved dates get a row** (R3, E3.10 to E3.17; D47 A after the live test), in `src/agenda-read.ts`, where the merge is.
   So the row is there after every reading, whoever moved the date.
   - `parseSchedule()` moves from `agenda-view.ts` to `agenda-day.ts`, gives days as data instead of words, and gets a
     neighbour `fitsSchedule(day, schedule)`: yes, no, or "the rule names no day". The words stay in the view. One parser, so
     the list never judges a rule it cannot also read out.
   - `onePerSeries()` then works per group of equal `seriesKey()`:
     1. A date that does not fit its rule is a row and leaves the group.
     2. Count the entries of each day that is left. `usual` is the count most days have, the smaller one when two are level.
     3. The first `usual` entries in date order are rows. Normally that is one, the earliest date, as today.
     4. On a day with more than `usual`, every entry is a row.
     5. A rule the parser does not know: only the earliest date is a row, as today.
   - Step 2 is there for E3.13. With "more than one on a day" alone, two separate tasks with one name would have two rows on
     every day they share.
   - R4 stays as it is, so of two entries on one day the one Ivy calculated is look-only and the moved one is not.
   - Two existing tests change with it. The second test of E3.1 has a weekday task on 2027-03-20, a Saturday, which is a row
     of its own from now on: take 2027-03-19. The whole run of E22.10 in `src/agenda-live-steps.test.ts` expects the moved
     date `hidden behind its series`: it is `own row` now.
2. **Adapter:** `IvyOptions` gets `on` and `to`, with `--on` and `--to` in `OPTION_FLAGS`. Its map gets an example first
   (see "Changes to the maps"). Its test checks the real argument list, because an option that is declared but never
   sent passes the type check.
3. **Which actions a row has** (R12) and the call each one makes (R14 to R16), both in `agenda-view.ts`, as one table:
   title, shortcut, and what to run. `agenda.tsx` draws the table and has no action of its own. In this order:

   | Action | Key | On which rows | What it runs | Message (R17) |
   |---|---|---|---|---|
   | Open in Ivy | Return | all | the link, see 5 | none, the window closes |
   | Complete | Command+Return | all but look-only | `task complete <id>`, never with `--on` | `Completed: <title>` |
   | Complete on… | Command+Shift+Return | all but look-only, and not on today's once today is going | `task complete --on=<day> <id>` | `Completed on Mon 28 Dec: <title>`, the day picked |
   | Move to a Day | Command+S | all but look-only | `task move --to=<day> <id>` | `Moved to Fri 14 May 2027: <title>` |
   | Move to Tomorrow | Command+T | all but look-only and tomorrow's | `task move --to=<the day shown as tomorrow> <id>`, never the word `tomorrow` (E16.6) | `Moved to Wed 30 Dec: <title>` |
   | Move to Ideas | Command+I | all but look-only | `task move --to=ideas <id>` | `Moved to Ideas: <title>` |

   **Begin Day** (E12.4 to E12.6, E20.15; D49 A after the live test). No extra call is needed:
   - The reading already gets today's state, in the reply of `day show` for today. `parseToday()` checks it and keeps only whether
     today has ended. It passes on the state itself, and `AgendaReading` gets it as `dayState`. The table reads it from there.
   - `checkAgenda()` already asks `status`, whose reply has `dayState` too. It compares that with the reading's, like the day and
     `appRunning`, and a difference starts a reading. So Begin Day and Done for Today are noticed even if the token stays.
   - Whether the token changes with Begin Day is open: Ivy's help lists day states among the changes, and only a write can tell.
     The invented Ivy's token does not, so the test of E20.15 fails unless the check compares `dayState`.
   - A picker that is open when the day begins: Ivy refuses the day picked, and its message shows (E15.3).
   - Seen in the hand test of 2026-12-29: with the picker open, Mark switched to Ivy, changed the task and came back, and the
     picker was gone. Leaving the picker without a date changes nothing (E16.5).
4. **Running one** (R17), in `agenda-control.ts`: refuse if one is running, run it, show the message, read again
   with `begin(read)`, so that the reading starts after the action and is not one already running (E17.1).
   The "one is running" flag is an ordinary variable set before the first `await`. React state would change too late
   to stop a double press (E17.8). While it runs, Raycast's loading bar shows. That matters because a write can take up
   to 8 s when Ivy is closed (`ivy help sync`).
5. **Open in Ivy** (R13): `open("deeplink://action/<id>", "Ivy")`, then `closeMainWindow` with
   `PopToRootType.Immediate`. Without that, Raycast follows its own "Pop to Root Search" setting and can show the old list
   again when Mark comes back from editing the task in Ivy (E13.4). If `open` fails, the window stays and a message says so
   (E13.5).

Details that are easy to get wrong:

- No `produces` on these writes. An envelope with `ok: true` is a success; the message uses the title already in the
  list. The reply could not give it for a move, which names no field of the task (E17.13).
- A completed task stays on its planned day in Ivy. Its row goes because it is no longer open (R1), not because it moved. So
  the message says when it was done and never where the task is (E17.12).
- `unconfirmed` gets its own words here (E17.6), shown only after the list has been read again. Before that, "the list
  shows what Ivy has now" would be false. If reading fails, the failure screen appears instead. The adapter's text says
  "before adding again", which fits Quick Add.
- An action looks its task up in the current reading, by id and day. If it is no longer there, nothing is changed and a
  message says so (E20.6). This matters for the date picker, which can be open while the list refreshes behind it. A day
  picked before the list has been read again wins over a change in Ivy (E20.16).
  Refusing every action from an earlier reading would be wrong: the list refreshes by itself, and a picked date would
  often be ignored for no reason.
- There is no extra call to look at the task just before a change (D58 A). The check every 3 seconds is what keeps the
  list current.
- The date picker returns a local midnight. `agenda-day.ts` reads year, month and day from it in local time and never
  goes through `toISOString` (E16.4). `min` and `max` are built from Ivy's today, not the Mac's (E2.4).
- `min` and `max` only limit what the picker offers. Ivy refuses a wrong day itself (`day-later`, `day-done`, `day-going`),
  and its message is shown.

## Tests

**Each example has one home.** Not a unit test and an end-to-end test for the same thing.

- **Most examples run end to end**, in `src/agenda.test.ts`: `agenda-control.ts` with the real adapter and an invented Ivy
  behind it, checked on what `agenda-view.ts` makes of the result. This is the entry point `/example-data` uses. In piece 1 those two
  files do not exist yet, so its tests call `readAgenda` directly.
- **The invented Ivy** is `test-fixtures/fake-ivy.ts`, a function passed in as `IvyDeps.exec`. It gets the finished
  argument list, answers with Ivy's JSON from an invented dataset and remembers changes in memory. It is not a program:
  one reading makes 102 calls, and 167 examples would start thousands of processes. That the adapter starts a real
  process is already tested in `src/lib/ivy.test.ts`.
- **Unit tests** only where the end-to-end run cannot show it or would need a dataset per line: the repeat words (R9), the
  picker's date under two time zones (E16.4), at most 8 calls at a time (E2.8).
- **`src/agenda-real.test.ts`** holds R6: the real Ivy, read-only, part of `npm test`.
- **`src/agenda.live.test.ts`** holds R18, E15.5, E15.6 and E17.13: the live write test, done. `src/agenda-live-steps.test.ts`
  runs its steps against the invented Ivy and holds R22. The call and the result of E15.1 and E15.4 are tested in
  `src/agenda.test.ts` like every other action, now that the invented Ivy answers as measured.
- **`agenda.tsx` has no automated test** beyond `tsc` and lint. It is checked by hand in Raycast: the keys, the loading bar,
  E10.4 and E10.5, the picker's limits, the window closing after Return, and what a second opening shows (E11.5, E20.3).
  For the actions the hand check uses `[TEST]` tasks, which stay until Mark has looked at them.
- **"Only this file may" is a lint rule, not a test.** A test's name must start with an example ID, and these are not
  examples. `eslint.config.js` gets three rules for `src/agenda*`: no `console`, no `node:child_process`, and
  `@raycast/api` only in `agenda.tsx`. `npx ray lint` runs them.
- **Every new test gets a guard proof:** remove the guard, see it fail, name that failure in the report.
- The ID check (every example is named by a test) runs with `--only` for pieces 1 and 2, and in full after piece 3. The
  list for `--only` is every example of R1 to R11 and R19 to R22, except E3.10 to E3.17, E5.6, E20.6 and E20.15, plus the ones the live
  test names:

  ```sh
  bash ~/.claude/skills/example-spec/scripts/check-example-ids.sh \
    docs/specs/agenda.examples.md src/agenda*.test.ts
  ```

- No mutation testing: the suite starts the real Ivy.

### The command `/gstack-ship` runs

`/gstack-ship` runs only the tests `CLAUDE.md` names. **Piece 1 adds the wrapper `scripts/agenda-examples.sh`**, which runs
the feature's tests and then compares the run with the whole map. A missing, unknown or skipped example fails it.

```sh
#!/usr/bin/env bash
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
```

The everyday Vitest config leaves `agenda.live.test.ts` out, so the wrapper never writes to Ivy. Piece 1 also adds this
under `## Testing` in `CLAUDE.md`:

> End-to-end examples: run `bash scripts/agenda-examples.sh` with the tests (/example-data). Local only: it calls
> ~/.claude/skills/example-data/scripts/scenarios.py; a CI worker needs a vendored copy.

gstack's gate runs tests by file and cannot see what a shell script needs, so `.gstack/pregate.json` maps the wrapper to
the Agenda's two test files.

Piece 1 then shows once that it stops something: skip one example's test, run it, read the `FAIL` line, put the test back.

**Examples the wrapper cannot see** are listed under `## Not End to End` in the map, each with its reason. There are two
kinds:

- **For good, 19 lines:** what only the live write test, Ivy itself or a check by hand in Raycast can show (E10.1 to E10.5,
  E13.1, E15.5, E15.6, E17.13, E18.1 to E18.6, E20.3, E21.7, E21.9, E21.10).
- **Until built:** `piece 2, not built yet` and `piece 3, not built yet`. The piece that builds an example deletes its line.
  The tool does not notice a line left behind, so each piece ends with a search that must find nothing:

  ```sh
  grep -n "piece 2, not built yet" docs/specs/agenda.examples.md   # end of piece 2
  grep -n "not built yet" docs/specs/agenda.examples.md            # end of piece 3
  ```

**A line there does not free an example from the ID check**, which still wants a test with its name (tried 2026-12-29).
So E10.1 to E10.5, E13.1, E20.3, E21.7, E21.9 and E21.10 also get a test of our own part: the row's `keywords`, the fixed section
order, the empty screen, the link that is sent, the check that is overdue after a minute, the action that opens Ivy. E15.5,
E15.6, E17.13 and R18 are named by the live test.

## Changes to the maps

- **Done** (D55 A): E5.6, E9.6, E10.4, E10.5, E17.11 and E17.12 in the agenda map.
- **Done** (D57 A, D58 A, D59 A): R18 reworded, R20 with E20.1 to E20.7, E13.4 and E13.5.
- **Done** (Mark, 2026-12-29, after piece 2 was built): R2, R3, R11, R17 and R20 reworded; new E2.10, E3.7,
  E3.8 (D36 A), E3.9 (D37 A), E9.7, E11.7, E19.3 and E20.9 to E20.14; the 62 days and the 102 calls wherever an example
  names them.
- **Done** (D39 A): R21 with E21.1 to E21.10, R19 and E6.2 reworded.
- **First commit of piece 2:** adapter E1.6: `options: { since: "<token>" }` -> `--since=<token>`.
- **First commit of piece 3:** adapter E1.7: `options: { on: "2026-12-28" }` -> `--on=2026-12-28`; `options: { to: "2027-05-14" }` ->
  `--to=2027-05-14`. Neither goes in earlier, because the adapter's ID check is green today and an example without a test turns it red.
- **Done** (2026-12-29, after piece 1 was built): E1.7 and E2.9; E6.2 no longer names `dayState`, which no rule reads.
- **Done** (2026-12-29): `## Not End to End`, see "The command `/gstack-ship` runs".
- **Done** (Mark, 2026-12-29, after the live test): R3 with E3.10 to E3.17; R14 to R16, R18, E14.1 to E14.3, E15.1, E15.3 to
  E15.6, E17.12, E17.13 and E18.4 to E18.6 say what Ivy does; R22; the answered questions are gone. No action was dropped.
- **Done** (D49 A and D50 A after the live test): R12, R15 and R20 with E12.4 to E12.6 and E20.15; E6.2 names `dayState` again,
  because the check reads it. The lines Mark confirmed have lost their `(proposed)`.
- **Done** (D51 A and D52 A after the live test): E3.13 and E3.17 are confirmed as written, and R3 names both decisions. No line
  is `(proposed)` any more.
- **Done** (D54 A and D55 A after piece 3 was built): R16, E16.2 and E20.6 reworded; new E16.6 and E20.16.
- **Done** (D56 A after piece 3 was built): R3 and E18.6 say that some moved dates stay hidden.

## Existing defects fixed on the way

Both were found by the Codex review and are in files this plan changes anyway.

- `src/quick-add.live.test.ts` compares a real interest title with `toBe`, so a failure prints it. Compare to true or
  false instead. Done with the `[TEST]` prefix, together with the live write test.
- `CLAUDE.md` says `npm run typecheck` covers `type-tests/`. It does not: `src/lib/ivy.test.ts` compiles those fixtures.
  Corrected in piece 1.

## Not in this plan

- Everything under the map's "New Stories": Delete, Cancel, Edit, Start Session, Undo, Search, the Repeating Tasks view.
- A cache, a setting, a day scan beyond the 63 days, Deep Sweep (dropped by the map).
- `TODOS.md` item 8, a write that exits 8: `ivy help sync` gives exit 8 only to `--sync`, which this extension never
  sends. If it happens anyway, the message is E17.6 and the list shows the truth.
- The other adapter findings in `TODOS.md`. None is touched by this feature.

## Known limits this plan accepts

- After Done for Today, Complete on… with today picked works on a later task: Ivy accepts it, today's journal has the task, and
  the task stays on its planned day (measured in the hand test of 2026-12-29). Plain Complete (Command+Return) there is still
  not measured. It should work, because Ivy's help says it completes a task whatever its day's state. If Ivy refuses, its
  message is shown.
- Ivy does not say which dates belong to one repeating task, so the rule for moved dates can miss some (D56 A after piece 3 was
  built). Known cases:
  - The new day fits the rule and nothing else of the task is there: every 2 weeks, moved by one week to the same weekday
    (E3.15), or moved further than the 62 days read, where the series' own date is not seen.
  - Several dates were moved onto days that have one already. Then the fuller days can be the usual ones: days with 1, 2 and 2
    entries show two rows in all.
  - Two dates lost their time in Ideas and were planned again. They look like a series of their own, and only the first is
    certain to have a row (E18.6).
- A scheduled task with no interest and no word in its title that starts with a Latin letter or a digit is look-only from the
  day after tomorrow on, also when Ivy has stored that date: neither the index nor a search can show its id (R4). The README
  says what helps.
- Of two rows for one task on one day, usually one is look-only: its id is not known to Ivy. The moved one has all actions.
- An open list can be up to about 5 seconds behind Ivy while Ivy answers as quickly as usual, about 6 when the change
  falls into a running reading, and up to a minute longer after several failures in a row. An action in that moment
  still goes to the task whose title was picked.
- In the few seconds between the turn of Ivy's day and the next reading, Command+T moves the task to the day the list still
  shows as tomorrow, which is Ivy's today by then. The message names that day (E16.6).
- A date picker is open for a task that is changed in Ivy meanwhile: `Changed in Ivy meanwhile` holds only once the list has
  been read again. A day picked in the few seconds before that wins over the change in Ivy (E20.16).
- The same holds for the other actions that change a task, not only for the date picker: pressed before the list has been read
  again, the later choice wins over the change in Ivy. A reading that is running at that moment is dropped, also when it would
  have shown the change, and a new one starts after the action. No example in the map names this (D54 A after piece 3 was
  built, D67 A).
- Ivy itself sends unfinished tasks of ended days back to Ideas once it opens or anything is changed in it. So any action, Open
  in Ivy among them when Ivy is closed, can set that off for other tasks. It is Ivy's own rule, and the README says so (D67 A).
- A second key press while an action runs is ignored, and only the loading bar says why.
- If Raycast is closed while a write runs, the write probably still lands and no message appears.
- Neither Raycast's documentation nor its types list the shortcuts it reserves. The five shortcuts are checked by hand.

## Decisions

- **D54 A** (Mark, 2026-12-29): the live write test is the first step of piece 3. Every test task starts with `[TEST]`.
- **D55 A** (Mark, 2026-12-29): the seven map changes.
- **D56 A** (Mark, 2026-12-29): five source files, as drawn above.
- **D57 A** (Mark, 2026-12-29): each action on a repeating task goes by its own live test. Mark makes the four repeating
  test tasks, and they are deleted at the end.
- **D58 A** (Mark, 2026-12-29): no extra check before a change, but an open list may be only a few seconds old and has to
  pick up changes made in Ivy. That became R20. The 3 seconds and the message in E20.6 are proposals Mark has been told
  about.
- **D59 A** (Mark, 2026-12-29): E13.4 and E13.5.
- **D39 A** (Mark, 2026-12-29, after the hand test of piece 2): while Ivy isn't running, a row says that changes from other
  devices may be missing, and Return on it opens Ivy. No sync by the Agenda. That became R21.

After the live test. Its numbers were used before, for other decisions, so the map says "after the live test" beside them:

- **D47 A** (Mark, 2026-12-29): a repeating date gets a row of its own when it can be recognised as moved. That became R3.
- **D48 A** (Mark, 2026-12-29): Complete uses the plain `task complete` everywhere, without `--on=today`. That became R14.
- **D49 A** (Mark, 2026-12-29): Complete on… is left off the rows of today once the day has begun. That went into R12 and R15.
- **D50 A** (Mark, 2026-12-29): the `(proposed)` lines are confirmed, as they stood before the map was changed after the live
  test, and with measured answers in place of guesses.
- **D51 A** (Mark, 2026-12-29): two separate tasks with the same name that share every day have one row each. That is E3.13.
- **D52 A** (Mark, 2026-12-29): the last day of a shorter month counts as fitting for a task on the 29th, 30th or 31st. That is
  E3.17.

After piece 3 was built. Its numbers were used before too, so "after piece 3 was built" stands beside them:

- **D54 A** (Mark, 2026-12-29): a picker that is open while the task changes in Ivy stays as built. The map says since then what
  that means: E20.6 holds once the list has been read again, and before that the day picked wins. That is E20.16.
- **D55 A** (Mark, 2026-12-29): Move to Tomorrow sends the day the Agenda shows as tomorrow, not the word. That went into R16 and
  E16.2, and became E16.6.
- **D56 A** (Mark, 2026-12-29): the rule for moved dates stays as built, although it can miss some. The README says so in one
  general sentence, and R3, E18.6 and "Known limits" name the cases.
- **D67 A** (Mark, 2026-12-29): the five findings of the second look on the pull request are accepted, and no code changes. The
  README says what Ivy does with unfinished tasks of ended days. "Known limits" and "Done: the live write test" name the rest.

## Decision ledger

Review by `/plan-eng-review`, 2026-12-29. Target: this file. Outside review: Codex (gpt-6.3-astra), completed, 14 findings.

Scope record: feature answers: none cut; structure: A (D56); accepted scope: the three pieces above, and R20 (D58);
pending: none.

Fixed in the plan without a question, because each is a defect with one clear fix: Codex 2, 4, 5 and 6 (High), 7 to 11
and 14, and 12 (an existing defect); own findings: the fake as a function, lint rules in place of tests, one home per
example, one reading at a time, the running flag cleared in `finally`. Codex 13 is fixed with D59. Added on request of
Mark's tracker tab: the wrapper, `## Not End to End`, "Before building". From Codex 11, not taken: a second permission
switch. `npm run test:live` already is one.

### R1: what a repeating task keeps when the live test finds a problem
Finding: Codex 1, High, confidence 9/10, map R18: "repeating rows keep only Open in Ivy and Complete"
Plan baseline: map R18, D47 A with fallback B
Runtime evidence: unknown until the live write test; E14.2 and E18.4 use the same command
Question D57: A) each action goes by its own test; B) one failure leaves only Open in Ivy; C) keep the rule as written
Recommendation: A
State: approved
Actual answer: D57: A, with test tasks made by Mark (Mark, chat, 2026-12-29)
Accepted scope: map R18 as reworded; one result per kind of change
Result, 2026-12-29: no kind of change touched another date, so every action stays

### R2: look again before changing a task
Finding: Codex 3, High, confidence 7/10, stated case milder than its label; piece 3, "Running one"
Plan baseline: no check before a change
Runtime evidence: Ivy's help: `task complete` "completes any task or idea now"
Question D58: A) no extra check; B) read the task again first and stop if it changed
Recommendation: A
State: approved
Actual answer: D58: A, with the condition that an open list stays only a few seconds old (Mark, chat, 2026-12-29)
Accepted scope: no extra check; map R20

### R3: two more examples for Open in Ivy
Finding: own, Medium, confidence 9/10, map R13; `closeMainWindow` follows Raycast's "Pop to Root Search" setting
Plan baseline: neither case is in the map; the plan already uses `PopToRootType.Immediate`
Runtime evidence: Raycast's documentation and types 2.14.1
Question D59: A) add E13.4 and E13.5; B) leave them out of the map
Recommendation: A
State: approved
Actual answer: D59: A (Mark, chat, 2026-12-29)
Accepted scope: map E13.4 and E13.5

Approval readiness: PASS. Checked D54 to D59, each answered by Mark in chat on 2026-12-29.

## Checklist

### Module: src/agenda-read.ts
- boundaries: `parseItem()` is the only maker of a `PlannedTask`, `isDayState()` of a `DayState`, `isToken()` of a `ChangeToken`; a missing or malformed id, title, state or day fails the call, an empty list is valid, unknown fields are ignored | check: bad-input tests E5.3 and E20.4, two of E5.3 that do not compile when the mark is missing, and E5.4
- checks: R6 reads the real replies and stops with a named precondition on an index with no task | check: tests E6.1 and E6.2, which put the invented Ivy through the same assertions
- shapes: `PlannedTask`, `DayState` and `AgendaReading` are exported here, `Task` and `IvyNote` come from `src/lib/types.ts` | check: `npm run typecheck`
- copies: the letters, the day count, the merge order and the overdue note's code exist here only | check: tests E2.3, E2.7 and E5.5
- private-data: R6 asserts on field names and types, never on an item; failures carry Ivy's message, never a reply | check: R6 asserts on `shapeOf(reply)`, which returns names and types only
- files-processes: starts Ivy only through the `run` passed in, 8 at a time whichever `run` that is, the changes of `changeTask()` among them, writes no file | check: the tests E2.8 and the lint rule against `node:child_process` in `src/agenda*`
- quantities: n/a: no amounts
- periods-dates: Ivy's today and whether Ivy runs from `status`, asked again by every check, its state (planning, going, done) from `day show` for today, compared with `status` by every check, days from `addDays()` in `src/agenda-day.ts` | check: test E2.4 with the Mac's clock set to another day, and tests E2.9, E20.9, E20.15 and E21.3
- outcomes-repeats: every `IvyResult` kind other than `ok` ends the reading as that failure; reading again is always safe, and every reading is a new one; `changeTask()` sends a change once and never again, and one still waiting when the Agenda closes is not sent | check: tests E5.1, E5.2, E11.5, E17.6 and E20.8
- keys: a task by its id; a task that repeats on a schedule by title, interest id, repeat rule and time in `seriesKey()`, one that repeats after completion by its id; a date that does not fit its rule, or one of more than usual on a day, is a row beside its series, in `rowsOfSeries()` | check: tests E2.2, E3.2, E3.4, E3.7 and E3.9 to E3.17; what it can miss is under "Known limits"

### Module: src/agenda-day.ts
- boundaries: `dayPicked(date)` takes the picker's `Date` or null and is the only way to a `PickedDay`; null, a date that is none and a year Ivy cannot write give no day. `parseSchedule(rule)` takes Ivy's rule; one it does not know in full gives nothing, and its dates stay merged | check: tests E16.5, E3.16 and E9.5, and one of E16.4 that does not compile when the mark is missing
- checks: n/a: no gate in this module
- shapes: a day is Ivy's `YYYY-MM-DD` string everywhere, a `Date` only at the picker; `PickedDay`, `Schedule` and `RuleDay` are owned here | check: `npm run typecheck`
- copies: the short weekday and month names exist here only, and so does the reading of a repeat rule, which the merge and the words both use | check: tests E7.2 and E17.2 read the same `dayName()`, E3.10 and E9.1 the same parser
- private-data: n/a: dates without a task
- files-processes: n/a: pure functions
- quantities: n/a: no amounts
- periods-dates: `addDays()`, `dayName()`, `fitsSchedule()`, `dayPicked()`, `localMidnight()`; calendar arithmetic in UTC, the picker in local time | check: test E16.4 run with `TZ=Europe/Berlin` and `TZ=America/Los_Angeles`, and tests E3.10, E3.14 and E3.17
- outcomes-repeats: n/a: no external call
- keys: n/a: no records

### Module: src/agenda-view.ts
- boundaries: takes only an `AgendaReading`; a repeat rule it cannot read becomes `Repeats` | check: test E9.5
- checks: n/a: no gate in this module
- shapes: `RowAction` (name, title, shortcut, and a link, a change or a day to pick), `Change` (task, call, words) and `Message` are owned here and imported by the control and the command | check: `npm run typecheck`
- copies: an action's title, shortcut and call exist in the table of `actionsOf()` only, the words of a message in `messageAfter()` and its neighbours only | check: test E12.1 reads titles, order and shortcuts from the table, tests E17.1 to E17.7 the words
- private-data: n/a: returns values to the screen, logs nothing
- files-processes: n/a: pure functions
- quantities: n/a: no amounts
- periods-dates: headings and "is it tomorrow" use the reading's `today` and `src/agenda-day.ts`, "has today begun" its `dayState`; Move to Tomorrow sends that same tomorrow as a day (`--to=2026-12-30`), never the word | check: tests E7.2, E12.2, E12.4 to E12.6, E16.2 and E16.6
- outcomes-repeats: makes no call, it only describes one; `messageAfter()` has words for ok, pending, refused and unconfirmed | check: tests E17.5 to E17.7
- keys: a row and its actions carry the id of their own task, also with two rows of one task on a day | check: test E3.11, which completes the one that can be changed

### Module: src/agenda-control.ts
- boundaries: the replies to a write arrive as `IvyResult`, already checked by the adapter; the picker's value goes through `dayPicked()` before anything uses it | check: tests E16.5, E17.5 and E17.6
- checks: n/a: no gate in this module
- shapes: `AgendaState` (loading, failed, list), `AgendaControl` and `AgendaRaycast` are owned here | check: `npm run typecheck`
- copies: the waits, 3 seconds doubling to a minute, exist here only | check: tests E20.2, E20.11 and E20.13
- private-data: titles go into the message on screen and nowhere else, no `console` call | check: the lint rule `no-console` for `src/agenda*`
- files-processes: calls the `run` passed in, keeps nothing on disk, starts no call after closing | check: tests E11.5 and E20.8
- quantities: n/a: no amounts
- periods-dates: n/a: passes days through, calculates none
- outcomes-repeats: `make()` sends a change once, whatever comes of it, and then always reads again, in one job; `act()` sets `isActing` before anything is awaited, clears it in a `finally` after that reading, and until then a second press is a no-op; `begin()` lets only the newest job count; a failed check starts a reading, and after a failure the next try comes by itself | check: tests E17.1, E17.5 to E17.8, E17.10, E20.4, E20.5 and E20.8 to E20.14
- keys: an action finds its task in the current reading by full id and day; what changed in Ivy after that reading is not seen | check: tests E14.1, E20.6 and E20.16

### Module: src/agenda.tsx
- boundaries: the picker's value goes unread to `press()` of the control | check: test E12.1, which reads the text of this file
- checks: n/a: no gate in this module
- shapes: imports `AgendaControl`, `AgendaRaycast`, `AgendaScreen` and `RowAction`, declares none | check: `npm run typecheck`
- copies: n/a: draws what the view returns
- private-data: draws titles on screen, logs nothing | check: the lint rule `no-console` for `src/agenda*`
- files-processes: `open()` for the Ivy link and `Action.Open` for Ivy itself, no process of its own; the window is closed only while the Agenda is still open | check: the lint rule against `node:child_process` in `src/agenda*`, and test E20.8
- quantities: n/a: no amounts
- periods-dates: n/a: `min` and `max` come ready from the view, made by `localMidnight()`
- outcomes-repeats: a rejected `open()` becomes a failure message through the control | check: test E13.5
- keys: `List.Item` id is the task id | check: the hand check of the selection after an action

### Module: src/lib/ivy.ts
- boundaries: `IvyOptions` stays a closed set, `since`, `on` and `to` are added | check: the compiler-fixture tests in `src/lib/ivy.test.ts`, which compile `type-tests/`, and the adapter's tests E1.6 and E1.7 of the real argument list
- checks: n/a: no gate changes
- shapes: `Task` in `src/lib/types.ts` gets optional `repeat`, `repeatAfter` and `time` | check: `npm run typecheck`
- copies: the flag names exist in `OPTION_FLAGS` only, Ivy's path in `IVY_APP` only | check: `npm run typecheck`, because the table must have every key, and test E21.7
- private-data: n/a: nothing new is logged or stored
- files-processes: `spawnIvy()` stays the only place that starts Ivy | check: the lint rule against `node:child_process` in `src/agenda*`
- quantities: n/a: no amounts
- periods-dates: n/a: passes the day of `on` and `to` on as text
- outcomes-repeats: unchanged, a write without a readable reply is `unconfirmed` | check: the existing adapter tests
- keys: n/a: no records

### Module: test-fixtures/fake-ivy.ts
- boundaries: the argument list the adapter built; an unknown command or flag answers with Ivy's `usage` error | check: tests E14.1 and E16.1, which fail when a flag is wrong
- checks: the fake's replies go through the same `shapeOf()` comparison as the real ones | check: tests E6.1 and E6.2
- shapes: replies follow the shapes measured for the maps | check: tests E6.1 and E6.2
- copies: it copies Ivy's behaviour; the real Ivy is the source. What `task complete`, `task move` and `journal list` answer is measured, `task add` and `task delete` follow Ivy's help, and the file says which | check: R6, and the live write test's result against test E22.10
- private-data: invented values only | check: reading the dataset by eye before the commit
- files-processes: n/a: a function with its state in memory
- quantities: n/a: no amounts
- periods-dates: today is a value in the dataset, never the clock, and so is whether Ivy runs | check: tests E2.4 and E21.3
- outcomes-repeats: can be told to fail, refuse, hang or answer `pending` for one command | check: tests E5.1 and E17.5 to E17.7
- keys: ids are unique in the dataset | check: it throws on a duplicate id

### Module: scripts/agenda-examples.sh
- boundaries: takes no arguments | check: `bash -n scripts/agenda-examples.sh`
- checks: fails on a missing, unknown or skipped example, and when no test file is found | check: the planted skip in piece 1
- shapes: n/a: JUnit in, exit code out
- copies: the examples come from the map, never from a list in the script | check: the planted skip in piece 1
- private-data: prints test names, which hold invented tasks only | check: reading the map's examples by eye before the commit
- files-processes: one temporary report, removed on exit; starts Vitest and `scenarios.py` | check: the `trap` line, read in review
- quantities: n/a: no amounts
- periods-dates: n/a: no dates
- outcomes-repeats: the tests' exit code first, then the comparison's; a missing `scenarios.py` fails | check: the planted skip in piece 1
- keys: an example by its ID, only from files matching `src/agenda*.test.ts` | check: the ID check on the same files

## Privacy boundary

Task titles, notes, interests, days and repeat rules in Mark's Ivy library on this Mac. They may appear on Mark's screen
and nowhere else: not in the repository, a fixture, a test's output, a log, a commit, an issue or a PR. The GitHub
repository is public. Every example, dataset and test uses invented tasks. Measurements are quoted as field names and
counts.

## Review output

### What already exists and is reused

`run()` in `src/lib/ivy.ts` (starting Ivy, time limits, error words), `IvyDeps.exec` for the invented Ivy, the split between
pure logic and a thin command file from `src/quick-add-logic.ts` and `src/quick-add.ts`, and the live suite's tracking and
clean-up from `src/lib/ivy.live.test.ts`. Nothing is rebuilt.

### Another shape that was considered

One file per action, each making its own call and drawing its own message. Rejected: the running flag, the reading
afterwards and the message rules would exist six times. In the chosen shape the control hides all of that behind
"read", "act" and "stop".

### What can fail, and what Mark sees

| Where | Failure | Handled by | Mark sees |
|---|---|---|---|
| Reading | one call times out | E5.1, E11.3 | failure screen, Try Again; goes away by itself once Ivy answers (E20.10) |
| Reading | Ivy renames a state or drops a field | E5.3, R6 | failure screen, never a shorter list |
| Open list | the check for changes fails | E20.4, E20.13 | a new reading; the failure screen when that fails too |
| Reading | Ivy isn't running, so nothing comes from iCloud | R21 | a row at the top; Return opens Ivy |
| Open list | Ivy's day turns | E20.9 | the new day within a few seconds |
| Open list | Begin Day is pressed | E20.15, E15.3 | Complete on… goes from today's rows within a few seconds; Ivy's message in between |
| Open list | Raycast pauses the timer while its window is closed | E20.3, by hand | up to 5 s of old rows after reopening |
| Action | Ivy refuses | E17.5 | Ivy's own message |
| Action | Ivy never answers | E17.6 | "Not confirmed", after a new reading |
| Action | pressed twice | E17.8 | one change, not two |
| Open in Ivy | Ivy cannot be opened | E13.5 | a message, the list stays |

No failure is silent and untested. Critical gaps: 0.

### Order of work

Sequential implementation, no parallelization opportunity: each piece builds on the one before.

## Implementation Tasks

- [ ] **T1 (P1, human: ~2 days / CC: ~1h)** — piece 1 — reading, the invented Ivy, the wrapper, the lint rules
  - Surfaced by: the plan; Codex 4, 6, 7 and 8; tracker point 1
  - Files: see "Pieces"
  - Verify: `npm test`, `npm run typecheck`, `npx ray lint`, `bash scripts/agenda-examples.sh`
- [ ] **T2 (P1, human: ~2 days / CC: ~1h)** — piece 2 — the list, keeping up with Ivy, README and description
  - Surfaced by: the plan; D55, D58
  - Files: see "Pieces"
  - Verify: as T1, plus the hand check in Raycast; no "piece 2, not built yet" line left
- [x] **T3 (P1, human: ~3h / CC: ~20min)** — piece 3, first step — the live write test and the `[TEST]` prefix
  - Surfaced by: D54, D57; Codex 2, 5, 11 and 12
  - Files: `src/agenda.live.test.ts`, the two existing `*.live.test.ts`
  - Verify: Mark's go-ahead, then the run; its results go into the map. Done on 2026-12-29, results under "Piece 3"
- [ ] **T4 (P1, human: ~2 days / CC: ~1h)** — piece 3 — moved dates get a row, then the six actions
  - Surfaced by: the plan; Codex 1, 9 and 10; D59; D47 and D48 after the live test
  - Files: see "Pieces"
  - Verify: as T1, the hand check on `[TEST]` tasks, the full ID check; no "not built yet" line left

### Completion summary

- Step 0: Scope Challenge — scope accepted as-is; R20 was added later by Mark (D58)
- Reality rows: 7/7 applicable rows emitted, 1 unverified premise (what Raycast does to the timer of a closed window; E20.3)
- Architecture Review: 2 issues found (old list after Return; two readings at once)
- Code Quality Review: 1 issue found (rules as tests without an example ID, now lint rules)
- Test Review: 1 gap identified (the same example tested twice, in two places)
- Performance Review: 1 issue found (an invented Ivy as a program would start thousands of processes)
- NOT in scope: written, see "Not in this plan"
- What already exists: written
- TODOS.md updates: None
- Failure modes: 0 critical gaps flagged
- Unresolved decisions: 0 in this review
- Outside voice: Codex (gpt-6.3-astra), completed, 14 findings
- Parallelization: 1 lane, 0 parallel / 3 sequential
- Lake Score: N/A, the options were not scored

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| CEO Review | `/plan-ceo-review` | Scope & strategy | 0 | — | — |
| Outside Review | Codex, from `/plan-eng-review` | Independent 2nd opinion | 1 | completed | 14 findings: 6 High, 6 Medium, 2 Low; all resolved |
| Eng Review | `/plan-eng-review` | Architecture & tests (required) | 1 | ISSUES OPEN | 5 issues, 0 critical gaps; all resolved in the plan |
| Design Review | `/plan-design-review` | UI/UX gaps | 0 | — | — |
| DX Review | `/plan-devex-review` | Developer experience gaps | 0 | — | — |

- **OUTSIDE COVERAGE:** Codex (gpt-6.3-astra), plan review, completed before D57 to D59 and R20 were written.
- **CROSS-MODEL:** no finding was made by both. Codex found what the first review missed in the live test and the R18 rule.
- **VERDICT:** ENG REVIEW DONE. The status reads "issues open" because the tool counts resolved findings too; the plan is
  ready for Mark's approval.

NO UNRESOLVED DECISIONS
