# Example Mapping: agenda

## Story

As Mark, I want one list of everything I have planned in Ivy, in date order, however far away, so
that no task gets lost and I can deal with it without scrolling Ivy to its day.

Scope: reading Ivy's planned tasks, the `agenda` command (`mode: view`), and its actions. It is build
step 4 of the design. Three pieces, built one after another, each checked by itself:

- **Piece 1, reading:** R1 to R6. No Raycast import.
- **Piece 2, the list:** R7 to R11 and R19 to R21.
- **Piece 3, the actions:** R12 to R18, and the rows for moved dates (R3, E3.10 to E3.17).

Where this map and `docs/designs/raycast-ivy-extension.md` disagree, this map wins: the design was
written against Ivy 2.1.0. Dropped from it: the 30-day scan and its setting, the Deep Sweep command,
the coverage footer, the table of when each action is enabled, and filtering out reminders
and events: Ivy 2.1.1's own help says that reminders and calendar events aren't part of its command line.

Every task, interest and date below is invented. In every example Ivy's today is Tue 29 Dec 2026
unless it says otherwise. Facts marked "measured" come from Ivy 2.1.1 (439), 2026-12-28 and 29.
What Ivy does with a change was measured by the live write test on 2026-12-29, on `[TEST]` tasks.

"After the live test" beside a decision tells it from an older one with the same number.

Three words the rules share:

- **index:** the reply to `interest list --with-tasks`, every open task and idea that has an interest.
- **stored / calculated:** Ivy keeps an id for a stored task. Other dates of a scheduled repeat it calculates when `day show` asks for a day, and from the day after tomorrow `task show` answers "not found" for those ids (measured).
- **look-only:** a row whose task cannot be changed from here. R4 decides which rows are.

## Rules

- R1 [test]: A task is **planned** when it is open and on a day that has not ended. A day has ended when it is before Ivy's today, or is today and today is marked done. Only planned tasks are in the Agenda (D51 A). Every other rule uses this definition.
- R2 [test]: Reading asks `status` first, then `changes` for a token (R20), then the index, then `task search` once for each letter a to z and digit 0 to 9, then `day show` for today and the 62 days after it: 102 calls. No two months are longer than 62 days, so everything up to two months away is read. The results are merged into one list with each task once (D39 A, D43 B). Which day is today is asked again by every check (R20).
- R3 [test]: A task that repeats on a schedule is one row, at its earliest planned date (D40 A), and a date that can be recognised as moved has a row of its own (D47 A after the live test). It can be recognised in two ways: its day does not fit the repeat rule, or the same task is there more than once on that day; then every entry of that day has a row. A task that repeats after completion always has a row of its own (D37 A). Two tasks are the same scheduled task when title, interest, repeat rule and time are all equal, because Ivy gives a series no id of its own (measured); two without a time count as equal (D36 A). Whether a day fits can be judged for rules that name weekdays (`Every Friday`), days of the month (`Monthly on the 1st`) or a weekday's place in the month (`Monthly on the last Saturday`), but not which weeks or months "every 2" or "every 3" means. For the other rules R9 has words for, only "more than once" counts. A rule R9 does not know stays one row.
- R4 [test]: A row is look-only when it repeats on a schedule, is on the day after tomorrow or later, and its id is in neither the index nor a search result (D43 B).
- R5 [test]: Reading is all or nothing: one failed call and there is no list, only the failure (D50 A).
- R6 [live]: The real Ivy's replies carry the fields these rules read. A read-only test in the everyday suite holds this; it asserts field names and types and never prints a title.
- R7 [test]: The list has one section per day that has rows, in date order. Its heading names the day (D44 A).
- R8 [test]: A row shows title, supertask star, repeat mark with its rule, time, an icon when there are notes, and interest (D44 A).
- R9 [test]: The repeat rule is shown in words (D40 A).
- R10 [test]: Typing filters by title and interest (D44 A).
- R11 [test]: After opening there is a loading bar and no rows until the reading is done; while an open list is read again, the old rows stay, with the loading bar. A failure shows Ivy's own message and "Try Again" (D50 A), and goes away by itself once Ivy answers (R20). An opening shows only what was read after it began, and nothing is kept on disk between openings.
- R12 [test]: The actions, in this order, with these keys: Open in Ivy (Return), Complete (Command+Return), Complete on… (Command+Shift+Return), Move to a Day (Command+S), Move to Tomorrow (Command+T), Move to Ideas (Command+I). The first two keys come from the order, not from a setting (D38 A, D42, D45 A, D48 A, D52 A). Once today has begun, its rows have no Complete on…, because Ivy refuses it for them (R15). While today is planning they have it, and rows of later days always do (D49 A after the live test).
- R13 [test]: Open in Ivy opens the exact task through `deeplink://action/<id>`, handed to Ivy by name (D41). The link is unpublished; if an Ivy update breaks it, Return only opens Ivy.
- R14 [test]: Complete marks the task as completed, without asking, with the plain `task complete` on every row (D46 B, D48 A after the live test). The task stays on its planned day, also when that day is still to come. Ivy's journal has it on today, at the time it was done (measured).
- R15 [live]: Complete on… asks for the day the task was done, today at the latest, and completes it with `--on` that day (D48 A). The task stays on its planned day. Ivy's journal has it on the day picked, at 12:00 (measured). Once today has begun, Ivy refuses this for a task on today (measured for today and for yesterday as the day picked), so the rows of today do not offer it then (R12).
- R16 [test]: Move to a Day opens Raycast's date picker, date only, today at the earliest. Move to Tomorrow and Move to Ideas ask nothing (D45 A). A date moved to another day keeps its id, repeat rule and time. Sent to Ideas it loses its time, and planning it again does not bring the time back (measured).
- R17 [test]: After an action a one-line message says what happened, the list stays open and is read again, by a reading that starts after the action (D49 A).
- R18 [live]: An action on one date of a repeating task leaves its other dates unchanged. The live write test showed that for every kind of change: today's date completed, a later one completed, one moved to another day, one moved to Ideas. So all actions stay on the rows of repeating tasks that are not look-only (D47 A, D57 A).
- R19 [test]: The README and the command's description in `package.json` say which kinds of task the Agenda can miss; the list itself does not (D53 A). It says one thing only: that Ivy isn't running (R21).
- R20 [test]: While the list is open, it asks Ivy every 3 seconds which day it is and whether that day is planning, going or done (`status`), and whether anything changed (`changes --since`), and reads everything again when any of it did. The day has to be asked for: the token can stay the same when only the day turns. The same goes for Begin Day, because whether the token changes with it is not measured. So the list is never more than a few seconds behind Ivy (D58 A). After a failure it goes on by itself, waiting longer from try to try: 3, 6, 12, 24 and 48 seconds, then a minute each time.
- R21 [test]: While Ivy isn't running, a row at the top of the list says so, and that changes from other devices may be missing (D39 A): a new task, but also that one was completed or moved there. Reads never reach iCloud (`ivy help sync`), so only a running Ivy brings in what was changed elsewhere. Return on the row opens Ivy; the Agenda never syncs by itself. `status` says whether Ivy runs (`appRunning`), in every reading and every check, and a change of it counts like a change of the day (R20). The row shows without planned tasks too, but not while loading or on a failure. Typing filters it like any other row; when nothing matches, the empty screen says the same and Return opens Ivy there too.
- R22 [test]: The live write test changes only tasks whose title starts with `[TEST]`, one at a time and by their complete id, and deletes only what it made itself. When anything is not as expected, nothing is changed any more, except to clean up; the exceptions are that Ivy says no and nothing has changed, and a step that has nothing to work with.

## Examples

### R1: planned means open, on a day that has not ended

- E1.1: `Renew the passport`, open, on 2027-05-14 -> in the Agenda.
- E1.2: `Learn to juggle`, open, no day -> not in the Agenda; it is an idea.
- E1.3: `Water the plants`, incomplete, still listed by `day show 2026-12-28` -> not in the Agenda; that day has ended and Ivy sends the task back to Ideas.
- E1.4: today is marked done and `day show today` still lists `Call the plumber` as incomplete -> not in the Agenda, and there is no Today section.
- E1.5: `Call the plumber`, on today, completed or canceled -> not in the Agenda.
- E1.6: today is planning, or going -> `Call the plumber`, open and on today, is in the Agenda in both cases.
- E1.7: today is marked done and still lists `Call the plumber`, which is planned for 2026-12-30 by now -> in the Agenda, on 2026-12-30.

### R2: where the tasks come from

- E2.1: `Renew the passport`, no interest, on 2044-05-14 -> found, through a search for `r`. The index does not carry it and no day scan would reach it.
- E2.2: `Review the budget`, interest Money, in the index, in the search for `b` and in `day show 2027-01-01` -> one row.
- E2.3: Ivy's today is 2026-12-29 -> `day show` runs for 2026-12-29 up to and including 2027-03-01. A weekly task just completed on its day therefore still shows its next date, and so does a monthly one.
- E2.4: it is 01:00 on 30 Dec on the Mac, but Ivy's days start at 04:00 -> today is what `status` says, 2026-12-29, for every rule here.
- E2.5: `Ölwechsel buchen`, no interest, on 2027-06-10 -> found; Ivy answers a search for `o` with `Ö` titles too (measured).
- E2.6: a search returns finished tasks beside open ones -> the finished ones are dropped by R1.
- E2.7: the same id comes back with two different days, because it was moved while reading -> the `day show` answer wins, then the index, then search.
- E2.8: at most 8 calls run at a time, whoever makes them: calls of a failed reading or of a closed Agenda that are still running count too. Try Again pressed twice makes one reading.
- E2.9: today is marked done in Ivy right after `status` has answered -> `Call the plumber`, on today, is not in the list.
- E2.10: Ivy's today is 2026-12-01 -> `day show` runs up to and including 2027-02-01, exactly two months and 62 days away; `Change the filter`, every 2 months, calculated for that day, is in the list.

### R3: one row per scheduled task

- E3.1: `Water the plants`, `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`, on five of the next days -> one row, on 2026-12-29.
- E3.2: `Stretch` every Friday in Health and `Stretch` every Friday in Garden -> two rows; the interest differs.
- E3.3: `Pay the rent`, calculated for 2027-01-01 and stored for 2027-02-01 -> one row, on 2027-01-01, the earlier date, even though it is look-only.
- E3.4: `Call the plumber` twice on 2026-12-30, neither repeating -> two rows; only tasks that repeat on a schedule become one row.
- E3.5: `Descale the kettle`, `repeatAfter` 3w, on 2027-01-08 -> one row on that day.
- E3.6: `Stretch` every Friday in two interests that are both called Health -> two rows; they are two interests.
- E3.7: `Take the pills`, every day, interest Health, once at 08:00 and once at 20:00 -> two rows on 2026-12-29, one for each time.
- E3.8: `Take the pills`, every day at 08:00, only its date 2026-12-31 set to 09:00 -> two rows: 08:00 on 2026-12-29 and 09:00 on 2026-12-31. Known and accepted: a date with a time of its own has a row of its own (D36 A).
- E3.9: `Replace the filter`, interest Home, 3 months after completion, stored for 2027-01-08 and for 2027-01-20 -> two rows; they are two tasks (D37 A).
- E3.10: `Water the plants`, every weekday, its date on Wed 2026-12-30 moved to Sat 2027-01-02 -> two rows: 2026-12-29 and 2027-01-02. A Saturday does not fit the rule.
- E3.11: `Take the pills`, every day at 08:00, its date on 2026-12-30 moved to 2027-01-07, which has one already -> three rows: one on 2026-12-29 and two on 2027-01-07. Which of the two was moved is not told and does not matter.
- E3.12: two separate tasks `Stretch`, both every Friday, interest Health, no time -> two rows on Fri 2027-01-01.
- E3.13: (proposed) the same two tasks, which share every Friday after that too -> still two rows, not two on every Friday: as many rows as the task has entries on most of its days, and all entries of a day that has more.
- E3.14: `Pay the rent`, monthly on the 1st, its date on 2027-01-01 moved to 2027-01-04 -> two rows: 2027-01-04 and 2027-02-01.
- E3.15: `Clean the windows`, every 2 weeks on Monday, on 2027-01-04, its date on 2027-01-18 moved to Mon 2027-01-25 -> one row, on 2027-01-04; the moved date stays hidden. It is a Monday, nothing else of the task is there, and the rule does not say which weeks. Known and accepted (D47 A after the live test).
- E3.16: `Read the paper`, `FREQ=WEEKLY`, which names no day, its date on Thu 2027-01-07 moved to Sat 2027-01-09 -> one row, at its earliest date. The same for any date of a rule this extension does not know (E9.5), also when two are on one day.
- E3.17: (proposed) `Read the meters`, monthly on the 31st, on 2027-01-31 and 2027-02-28 -> one row, on 2027-01-31. The last day of a shorter month counts as fitting for the 29th to 31st, because what Ivy does there is not measured.

### R4: which rows are look-only

- E4.1: `Stretch`, every Friday, calculated for 2027-01-01 -> look-only.
- E4.2: `Water the plants`, calculated for 2026-12-29 or 2026-12-30 -> not look-only; Ivy knows the ids of today and tomorrow (measured on two days).
- E4.3: `Review the budget`, monthly, stored for 2027-01-01 in the index -> not look-only.
- E4.4: `✈️`, not repeating, no interest, on 2027-01-02, found only by `day show` -> not look-only; a task that does not repeat is always stored.

### R5: all or nothing

- E5.1: 101 calls succeed and the search for `q` times out -> the result is that failure, with no tasks in it.
- E5.2: Command-Line Access is off -> `status` says so and no other call is made.
- E5.3: an item in a reply has no `id`, `title` or `state` -> the call counts as failed; the item is not skipped without a word.
- E5.4: no interests at all, `interests: []` -> not a failure; an empty index is a valid answer.
- E5.5: every reply carries the note `overdue-days-pending` -> not a failure and not shown (D51 A). Any other note is shown once, in Ivy's words, with the list.
- E5.6: a note `calendar-not-authorized` comes with the list -> one message with Ivy's words when the list first appears; completing a task afterwards reads again and does not show it a second time (D55 A).
- E5.7: only one of the 102 replies carries the note `calendar-not-authorized`, whichever it is -> the note comes with the list all the same.
- E5.8: `day show 2026-12-29` is answered with another day -> the call counts as failed; its tasks are not taken for today's.

### R6: the real replies

- E6.1: `interest list --with-tasks` on the real Ivy -> `interests[]`, each with `tasks[]` and `ideas[]`; every task has `id`, `title`, `state`, `supertask`, `day`.
- E6.2: `day show today` -> `day`, `state`, `items[]`; `status` -> `today`, `dayState` as planning, going or done, and `appRunning` as true or false; `task search e` -> `results[]`.
- E6.3: `changes --since=<token>` on the real Ivy with the token it has just given -> `token`, and the same one while nothing changes. A token Ivy never gave out is refused with `invalid-token`.

### R7: sections

- E7.1: tasks on 2026-12-29, 2026-12-30 and 2027-05-14 only -> three sections in that order, and none for the days between.
- E7.2: headings -> `Today · Tue 29 Dec`, `Tomorrow · Wed 30 Dec`, `Thu 31 Dec`, `Fri 14 May 2027`. The year shows when it is not the current one.
- E7.3: rows on a day `day show` was asked for -> Ivy's own order. Rows on a later day -> by title.

### R8: a row

- E8.1: `Review the budget`, monthly on the 1st, has notes, interest Money, no time -> title, repeat mark with `Monthly on the 1st`, notes icon, `Money`.
- E8.2: `Call the plumber`, time 14:00, interest Home, nothing else -> title, `14:00`, `Home`; no star, no repeat mark, no notes icon.
- E8.3: `Renew the passport`, supertask, no interest -> star and title; nothing stands in for the missing interest.
- E8.4: a look-only row -> looks like any other row; only its actions differ (E12.3).

### R9: the repeat rule in words

- E9.1: `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR` -> `Every weekday`; `FREQ=WEEKLY;BYDAY=FR` -> `Every Friday`; `FREQ=WEEKLY;BYDAY=MO,WE` -> `Every Monday, Wednesday`; `FREQ=DAILY` -> `Every day`.
- E9.2: `FREQ=MONTHLY;BYMONTHDAY=1` -> `Monthly on the 1st`; `FREQ=MONTHLY;BYDAY=-1SA` -> `Monthly on the last Saturday`; `FREQ=MONTHLY;BYDAY=1SU` -> `Monthly on the first Sunday`.
- E9.3: `FREQ=WEEKLY;INTERVAL=2;BYDAY=MO` -> `Every 2 weeks on Monday`; `FREQ=MONTHLY;INTERVAL=3;BYDAY=1SU` -> `Every 3 months on the first Sunday`.
- E9.4: `repeatAfter` 3w -> `3 weeks after completion`.
- E9.5: a rule this extension does not know -> `Repeats`, never the raw rule and never a failure.
- E9.6: `FREQ=WEEKLY;BYDAY=FR;UNTIL=20270226` -> `Every Friday`; the end date is not shown (D55 A).
- E9.7: the other rules Ivy's help allows: `FREQ=DAILY;INTERVAL=2` -> `Every 2 days`; `FREQ=WEEKLY` -> `Every week`; `FREQ=WEEKLY;INTERVAL=2` -> `Every 2 weeks`; `FREQ=MONTHLY` -> `Every month`; `FREQ=MONTHLY;INTERVAL=3` -> `Every 3 months`; `FREQ=MONTHLY;BYMONTHDAY=2,11,23` -> `Monthly on the 2nd, 11th, 23rd`; `repeatAfter` 1m -> `1 month after completion`.

### R10: filtering

- E10.1: typing `budget` -> `Review the budget`.
- E10.2: typing `money` -> every row whose interest is Money.
- E10.3: a word that is only in a task's notes -> no match; searching notes belongs to the Search command.
- E10.4: a word nothing matches -> Raycast's own "No Results", not `Nothing planned` (D55 A). While Ivy isn't running, E21.9 holds instead.
- E10.5: typing `a` with matches on 2026-12-29 and 2027-05-14 -> both sections, still in date order (D55 A).

### R11: loading, empty and failed

- E11.1: opening the command -> loading bar and no rows until all of it has arrived, about 1.5 seconds (measured: 1.5 s).
- E11.2: Command-Line Access off -> a screen with `Turn on Command-Line Access in Ivy › Settings › General` and Try Again.
- E11.3: the search for `q` times out -> a screen with `Ivy did not answer in time.` and Try Again; no rows.
- E11.4: nothing planned -> `Nothing planned`, not an error.
- E11.5: opening the command a second time -> Ivy is asked again; no list is kept from the first time. Also when the first one was closed before its reading ended and `Call the plumber` was moved to Ideas in between: the second opening makes its own reading and never shows the task.
- E11.6: Ivy refuses a call in its own words, with a hint -> a screen with that message, the hint below it, and Try Again.
- E11.7: something is typed while the first reading runs -> `Reading Ivy…`, not Raycast's "No Results".

### R12: the actions and their keys

- E12.1: a row on 2027-05-14 -> Open in Ivy, Complete, Complete on…, Move to a Day, Move to Tomorrow, Move to Ideas, in that order.
- E12.2: a row on tomorrow -> the same without Move to Tomorrow.
- E12.3: a look-only row -> Open in Ivy only.
- E12.4: `Call the plumber`, on today, and today is planning -> the same six actions as E12.1, Complete on… among them.
- E12.5: `Call the plumber`, on today, and today is going -> Open in Ivy, Complete, Move to a Day, Move to Tomorrow, Move to Ideas, in that order; no Complete on….
- E12.6: today is going, a row on 2027-05-14 -> the same six actions as E12.1, Complete on… among them.

### R13: Open in Ivy

- E13.1: Return on a task with id `01a2b3c4-…` -> Ivy opens with that task, ready to edit. Mark ran this by hand on 2026-12-29.
- E13.2: Return -> Raycast closes, because Ivy is now in front.
- E13.3: Return on a look-only row -> the same link is sent; Ivy may open without showing the task.
- E13.4: Return, the task is edited in Ivy, then Raycast is opened again -> Raycast's main screen; opening the Agenda reads everything again (D59 A).
- E13.5: Ivy cannot be opened -> `Ivy could not be opened.`; Raycast and the list stay (D59 A).

### R14: Complete

- E14.1: `Call the plumber`, on today -> `task complete` without `--on`; it is completed, on 2026-12-29.
- E14.2: `Renew the passport`, on 2027-05-14 -> `task complete` without `--on`; it is completed and still on 2027-05-14. Ivy's journal has it on 2026-12-29, at the time it was done.
- E14.3: today is still planning, Begin Day never pressed -> E14.1 is the same (measured); Ivy completes a task whatever its day's state (its help says so).

### R15: Complete on…

- E15.1: `Renew the passport`, on 2027-05-14, pick today -> `task complete` with `--on=2026-12-29`; it is completed and still on 2027-05-14. Ivy's journal has it on 2026-12-29 at 12:00.
- E15.2: the picker offers no day after today.
- E15.3: Ivy refuses the day picked, for example with `day-going`, because the day was begun while the picker was open -> Ivy's own message, and the task is unchanged.
- E15.4: `Renew the passport`, on 2027-05-14, pick 28 Dec -> `task complete` with `--on=2026-12-28`; Ivy accepts a day that is over. The task is completed and still on 2027-05-14, and Ivy's journal has it on 2026-12-28 at 12:00.
- E15.5: `Call the plumber`, on today, pick today -> while today is planning, it is completed and still on 2026-12-29, and Ivy's journal has it on 2026-12-29 at 12:00. Once today is going, Ivy refuses with `day-going` and the task is unchanged.
- E15.6: `Call the plumber`, on today, pick 28 Dec -> while today is planning, it is completed and still on 2026-12-29, and Ivy's journal has it on 2026-12-28 at 12:00. Once today is going, Ivy refuses with `day-going` and the task is unchanged.

### R16: moving

- E16.1: Command+S, pick 14 May 2027 -> `task move` with `--to=2027-05-14`.
- E16.2: Command+T -> `task move` with `--to=tomorrow`.
- E16.3: Command+I -> `task move` with `--to=ideas`.
- E16.4: the Mac is in Berlin and the picker returns midnight on 14 May -> `2027-05-14`, not the day before, which is what the same moment is called in UTC.
- E16.5: the picker is left without a date -> no call is made.

### R17: after an action

- E17.1: Command+Return on `Call the plumber` -> `Completed: Call the plumber`; the list is read again, by a reading that starts after the action and not by one already running, and the row is gone.
- E17.2: Command+S to 14 May 2027 -> `Moved to Fri 14 May 2027: Call the plumber`; the row is now in that section.
- E17.3: Command+I -> `Moved to Ideas: Call the plumber`; the row is gone.
- E17.4: completing today's `Water the plants`, every weekday -> after reading again its row is on tomorrow.
- E17.5: Ivy says no, for example the task was deleted in Ivy meanwhile -> Ivy's own message, and the list is read again.
- E17.6: Ivy never answers a change -> `Not confirmed. The list shows what Ivy has now.`, and the list is read again.
- E17.7: the change is saved but `sync` is `pending` -> `Completed (this Mac only): Call the plumber`.
- E17.8: a second action pressed before the list has been read again -> ignored, so a double press never completes the task that moved into the row's place.
- E17.9: while the list is read again -> the old rows stay visible until the new ones arrive.
- E17.10: the action worked but reading again fails -> the failure screen of R11 replaces the old rows.
- E17.11: Command+T on `Call the plumber`, today 2026-12-29 -> `Moved to Wed 30 Dec: Call the plumber` (D55 A).
- E17.12: Complete on…, 28 Dec picked, on `Renew the passport` -> `Completed on Mon 28 Dec: Renew the passport` (D55 A). The message names the day it was done, not the day the task is on.
- E17.13: `task move` and `task complete` on the real Ivy, for a made-up task -> the task is on its new day, then completed, still on that day. Measured: the reply to a move has `moved[]` and `to`; the reply to a completion has `changed[]` with `id`, `state`, `supertask` and `title`, and `interest` and `repeat` when the task has them, but not its day; both have `sync`. Only the names are written down, never a value.

### R18: one date of a repeating task

- E18.1: a made-up task repeating every day, today's date completed -> tomorrow's date is still open and still repeats.
- E18.2: a second such task, one date moved to another day -> the dates after it are unchanged.
- E18.3: a third such task, one date moved to Ideas -> the dates after it are unchanged.
- E18.4: a fourth such task, a later date completed with `--on=today` -> only that date is completed, and it stays on its day; Ivy's journal has it on today. The dates before and after it are still open.
- E18.5: the date moved in E18.2, looked at again -> the same id, repeat rule and time as before; `day show`, the index and `task search` all have it on its new day. That day has a date of the series too, so both have a row (E3.11).
- E18.6: the date sent to Ideas in E18.3, looked at there, then planned on another day and looked at again -> the same id and repeat rule both times, and no time any more. In Ideas it is not in the Agenda; planned again it has a row of its own, because its time differs from the series (R3). The other dates are unchanged.

### R19: saying what can be missing

- E19.1: `Pay the rent`, repeating, more than 62 days away, its date not stored -> not in the list; the README and the command's description both say that repeating tasks more than two months away can be missing.
- E19.2: `✈️`, no interest, on 2031-03-01, no word in its title starting with a Latin letter or digit -> not in the list; the README and the command's description both say so.
- E19.3: `Change the filter`, every 3 months, calculated for 2027-03-05 and stored for 2027-06-05 -> one row, on 2027-06-05, later than its next date; the README and the command's description both say that this can happen more than two months away.

### R20: an open list keeps up with Ivy

- E20.1: the list is open and `Call the plumber` is moved to Ideas in Ivy -> its row is gone at most 5 seconds later, without a key press. The 5 seconds hold while Ivy answers as quickly as usual. A change that falls into a running reading takes about 6.
- E20.2: nothing changed in Ivy and its day is the same -> every 3 seconds two small calls, `status` and `changes --since`, no new reading, and the list does not move.
- E20.3: the list was left open, Raycast is closed and opened again a minute later and still shows the Agenda -> it is up to date at most 5 seconds later.
- E20.4: the check itself fails, for example because Command-Line Access was turned off -> everything is read again, and that failure shows as in R11.
- E20.5: a reading or an action is running -> no check until it is done.
- E20.6: the date picker is open for `Call the plumber`, which is moved in Ivy meanwhile; then a day is picked -> nothing is changed, and the message is `Changed in Ivy meanwhile: Call the plumber`.
- E20.7: Ivy changes while the list is still being read -> the next check finds it, because the token is from before the reading.
- E20.8: the Agenda is closed, also in the middle of a check or a reading -> nothing happens any more: no new check, no new reading and no further call of a running one, Try Again starts nothing, and a reading that ends after closing changes nothing.
- E20.9: the list is open and Ivy's day turns from 29 to 30 Dec; no task changes and the token stays the same -> at most 5 seconds later the list starts with `Today · Wed 30 Dec`. When the day turns between `status` and `changes` of one reading, the first check after that reading finds it.
- E20.10: one call of an automatic reading fails -> the failure instead of the rows, and 3 seconds later everything is read again; Ivy answers, and the list is back without a key press. The same after a first reading that failed.
- E20.11: Ivy keeps failing -> the tries start 3, 6, 12, 24 and 48 seconds after the one before has ended, then every 60 seconds. The failure stays on screen all the time, without the loading screen in between. A try that works brings the 3 seconds back.
- E20.12: Try Again while the next try is a minute away, or while a try by itself is running -> a new reading at once.
- E20.13: only the check keeps failing, while the readings after it work -> the list stays, and the waits grow as in E20.11. A check that is answered brings the 3 seconds back.
- E20.14: the check has kept failing for two minutes while the readings after it worked (E20.13); then one automatic reading fails -> the next try comes 3 seconds later, as in E20.10, because failed checks and failed readings are counted apart.
- E20.15: the list is open, today is planning, and Begin Day is pressed in Ivy; no task changes and the token stays the same -> at most 5 seconds later `Call the plumber`, on today, has no Complete on… any more (E12.5).

### R21: Ivy isn't running

- E21.1: Ivy isn't running, `Call the plumber` on today -> the first row, above `Today · Tue 29 Dec`, is `Ivy isn't running` with `Changes from other devices may be missing` beside it.
- E21.2: Ivy is running -> no such row.
- E21.3: Ivy is quit while the list is open -> the row appears at most 5 seconds later, without a key press; about 6 when Ivy is quit during a running reading (E20.1).
- E21.4: Ivy is started while the list is open -> the row is gone at most 5 seconds later; about 6 when Ivy is started during a running reading (E20.1). The changes iCloud brings come a little after that, and the usual checks find them (E20.1).
- E21.5: Ivy isn't running and nothing is planned -> the heading `Nothing planned` with the row below it.
- E21.6: Ivy isn't running, and the first reading still runs or has failed -> the loading or the failure screen as ever, without the row.
- E21.7: Return on the row -> Ivy opens and Raycast's window closes. Opened again soon, Raycast may still show the Agenda, without the row; that depends on its own "Pop to Root Search" setting.
- E21.8: whether Ivy runs or not -> the same 102 calls and the same checks; none of them syncs.
- E21.9: Ivy isn't running, `Call the plumber` is planned, and `dentist` is typed, which was added on the phone -> `No Results`, below it `Ivy isn't running` and `Changes from other devices may be missing`; Return opens Ivy. A search that matches rows shows them without the warning.
- E21.10: Ivy isn't running, nothing is planned, and something is typed -> the same screen as in E21.9.

### R22: the live write test keeps to its own tasks

Checked against the invented Ivy, in the everyday suite.

- E22.1: asked to change `Call the plumber` -> refused; Ivy gets no change.
- E22.2: asked to change `Ask about [TEST]` -> refused; the title has to start with `[TEST]`.
- E22.3: `[TEST] Repeat 2` is read and then renamed, or its chosen date is moved, completed or given another rule or time -> refused; the task is read again right before every change.
- E22.4: two series are called `[TEST] Repeat 2`, or none is, or a completed or canceled date of it is on today or later, or two days show the same id -> the test stops before any change and says why. An old date that went back to Ideas is not a series and stays as it is.
- E22.5: asked to change a task by a part of its id -> refused, although Ivy would accept it.
- E22.6: asked to delete `[TEST] Repeat 1`, which Mark made -> refused; after a whole run the clean-up has deleted the test's own tasks and none of Mark's four.
- E22.7: anything is not as expected: the test refuses a change, Ivy never answers one, a reading fails, another date has changed -> no later step changes anything; the clean-up still runs.
- E22.8: Ivy refuses to delete one of the test's own tasks, or never confirmed adding it -> the clean-up fails and names what is left, or possibly left, by title and id as far as known; the others are deleted all the same. Two tasks in the reply to one add -> none is taken.
- E22.9: a whole run -> the only changes Ivy gets are `task add`, `task complete`, `task move` and `task delete`, each for one task; never `day begin`, `day done`, `day skip`, `sync` or an interest.
- E22.10: an invented Ivy that changes only the date it was asked to -> every result says so, also when the date has another id afterwards; one that changes another date too -> the result names that day. It also says which days were compared.
- E22.11: a whole run beside `Call the plumber` -> no printed line and no message contains that title, also when a step fails. Words somebody added to a title of the test's own are not printed either.
- E22.12: today is marked done, or Ivy's day has turned since the series was read -> the step stops before its change.
- E22.13: `npm run test:live` and `npm test` -> neither runs the live write test; only `npm run test:live-agenda` does, and that runs nothing else.
- E22.14: Ivy accepts a change, but the task is not on the day and in the state it should be -> it is not touched again. When it only has another id, that is said, E18.6 leaves it in Ideas, and the other steps go on.
- E22.15: Ivy says no and everything is as before, apart from ids at most -> "refused", and the other steps go on. A step that needed the refused change says that it is not tried and why. Ivy says no and something has changed -> not "refused", and nothing is changed any more.
- E22.16: Ivy accepts a change and the reading after it fails -> the answer and the names of its fields are written down already.
- E22.17: `task complete`, with or without `--on`, for the test's own task or a date of `[TEST] Repeat` -> completed on its planned day, on the day asked for or on today is accepted, and which one it is is written down; any other day or state stops the run.
- E22.18: a task was completed -> written down: the day and moment the journal has it on, or that it has no such entry, and every other field of `task show` with a date in it. Nothing of any other entry is printed.

## Not End to End

- E3.10: piece 3, not built yet
- E3.11: piece 3, not built yet
- E3.12: piece 3, not built yet
- E3.13: piece 3, not built yet
- E3.14: piece 3, not built yet
- E3.15: piece 3, not built yet
- E3.16: piece 3, not built yet
- E3.17: piece 3, not built yet
- E5.6: piece 3, not built yet
- E10.1: Raycast does the filtering; checked by hand in Raycast
- E10.2: Raycast does the filtering; checked by hand in Raycast
- E10.3: Raycast does the filtering; checked by hand in Raycast
- E10.4: Raycast does the filtering; checked by hand in Raycast
- E10.5: Raycast does the filtering; checked by hand in Raycast
- E12.1: piece 3, not built yet
- E12.2: piece 3, not built yet
- E12.3: piece 3, not built yet
- E12.4: piece 3, not built yet
- E12.5: piece 3, not built yet
- E12.6: piece 3, not built yet
- E13.1: only Ivy can show that it opened the task; checked by hand
- E13.2: piece 3, not built yet
- E13.3: piece 3, not built yet
- E13.4: piece 3, not built yet
- E13.5: piece 3, not built yet
- E14.1: piece 3, not built yet
- E14.2: piece 3, not built yet
- E14.3: piece 3, not built yet
- E15.1: piece 3, not built yet
- E15.2: piece 3, not built yet
- E15.3: piece 3, not built yet
- E15.4: piece 3, not built yet
- E15.5: only the live write test can show what Ivy answers
- E15.6: only the live write test can show what Ivy answers
- E16.1: piece 3, not built yet
- E16.2: piece 3, not built yet
- E16.3: piece 3, not built yet
- E16.4: piece 3, not built yet
- E16.5: piece 3, not built yet
- E17.1: piece 3, not built yet
- E17.2: piece 3, not built yet
- E17.3: piece 3, not built yet
- E17.4: piece 3, not built yet
- E17.5: piece 3, not built yet
- E17.6: piece 3, not built yet
- E17.7: piece 3, not built yet
- E17.8: piece 3, not built yet
- E17.9: piece 3, not built yet
- E17.10: piece 3, not built yet
- E17.11: piece 3, not built yet
- E17.12: piece 3, not built yet
- E17.13: only the live write test can show what the replies carry
- E18.1: only the live write test can show what Ivy does to the other dates
- E18.2: only the live write test can show what Ivy does to the other dates
- E18.3: only the live write test can show what Ivy does to the other dates
- E18.4: only the live write test can show what Ivy does to the other dates
- E18.5: only the live write test can show what Ivy keeps
- E18.6: only the live write test can show what Ivy keeps
- E20.3: only Raycast can show what happens to a closed window; checked by hand
- E20.6: piece 3, not built yet
- E20.15: piece 3, not built yet
- E21.7: only Raycast can show that Ivy opens and the window closes; checked by hand
- E21.9: Raycast does the filtering; checked by hand in Raycast
- E21.10: Raycast does the filtering; checked by hand in Raycast

## Questions

- R20: does the token of `changes` change when Begin Day is pressed? Ivy's help lists day states among the changes; only a write can tell. [not relied on: every check asks `status` anyway, and compares its `dayState`, E20.15]
- E3.13: (for Mark) do two separate tasks with one name that share every day have one row each, or two rows on each of those days? [one row each]
- E3.17: (for Mark) does the last day of a shorter month count as fitting for a task on the 29th, 30th or 31st? [yes]

## New Stories

- Repeating Tasks: a view that lists every repeating task, where picking one shows its coming dates.
- Open in Ivy with the title or the notes field already being edited.
- An Undo in the message after an action.
- Search over notes and finished tasks (the design's Search command).
- Cancel, Delete, Start Session, Edit, Set Time, Change Interest, Stop Repeating and Begin Day as further actions.
