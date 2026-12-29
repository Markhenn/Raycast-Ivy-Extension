# Raycast Ivy Extension

A native [Raycast](https://raycast.com) extension for [Ivy](https://apps.apple.com/app/ivy), the
one-day-at-a-time to-do app for macOS. It talks to Ivy through Ivy's own command line, so nothing
is scraped, synced twice or kept in a second copy.

macOS only, and it needs Ivy 2.1.0 or later installed. The Agenda needs Ivy 2.1.1 or later.

## What ships today (0.1.2.0)

**Quick Add.** Press a hotkey, type a title, press return. The thought lands in Ivy as an idea,
filed under the interest you choose once in settings, with no day attached and no form to fill in.
An optional second field takes notes.

**Agenda.** The tasks you have planned in Ivy in one list, in date order, however far away: one
section per day, with the repeat rule in words, the time, the interest and a mark for notes. Type to
filter by title or interest. While it is open it follows changes in Ivy by itself.

Six actions work on the selected task:

| Action | Key | What it does |
|---|---|---|
| Open in Ivy | Return | Opens the task in Ivy, ready to edit, and closes Raycast |
| Complete | Command+Return | Completes it now, without asking |
| Complete on… | Command+Shift+Return | Asks for the day you did it, today at the latest, and completes it for that day |
| Move to a Day | Command+S | Asks for a day, today at the earliest, and plans the task for it |
| Move to Tomorrow | Command+T | Plans it for tomorrow |
| Move to Ideas | Command+I | Takes its day away. It loses its time too |

After a change a one-line message says what happened, or that Ivy did not confirm it, and the list is read
again. If Ivy cannot be read then, you see the reason instead of the list. There is no undo. On a repeating
task an action changes the one date you picked and no other.

Ivy has a rule of its own: unfinished tasks of days that have ended go back to Ideas as soon as Ivy opens or anything is
changed in it. So an action in the Agenda, or an idea added with Quick Add, can set that off for other tasks too.

Some rows have fewer actions. From the day after tomorrow on, a date of a repeating task that Ivy has only
calculated has just Open in Ivy, and Ivy may then open without showing it. Tomorrow's tasks have no Move to
Tomorrow. Once you have begun your day in Ivy, today's tasks have no Complete on…, because Ivy refuses it
for them.

Ivy has no command that lists everything, so the Agenda puts its list together from many small
questions, and some tasks can be missing or out of place. Ivy itself always has them right:

- **Repeating tasks more than two months away can be missing or show a later date than their next
  one.** They are right at the latest when their next date is two months away.
- **A task with no interest, more than two months away, can be missing when no word in its title
  starts with a Latin letter or a digit**, for example a title that is only an emoji. When a
  task with such a title and no interest repeats on a schedule, it may also have just Open in Ivy, from the
  day after tomorrow on, because the Agenda cannot find Ivy's id for it. Give it an interest, or a word in
  the title that starts with a Latin letter or a digit, and it is treated like any other task.
- **A date of a repeating task that you moved to another day can be hidden.** A repeating task normally has
  one row, at its next date, and a moved date gets a row of its own when the Agenda can recognise it. Ivy
  does not say which dates belong to one repeating task, so the Agenda has to work that out from the dates
  themselves, and some moved dates stay hidden behind the next one.

While Ivy isn't running, a row at the top says so, because changes from your other devices can be
missing until you open Ivy.

What Quick Add already gets right, because each one cost a bug to learn:

- A note that starts with a dash, or carries its own indentation, arrives intact.
- Every failure says what to do instead of printing an exit code. Ivy's Command-Line Access
  switched off names the switch and where to find it. Ivy missing says so.
- A default interest that no longer exists does not lose the capture. The idea is saved to Ideas
  and the message says that is what happened.
- A capture that has not reached iCloud yet says "(this Mac only)" rather than claiming it synced.
- A save that cannot be confirmed says so, and never invites a retry that would duplicate it.

## Setup

Raycast asks for your default interest the first time you run Quick Add, and shows
[`help.md`](help.md) beside the form. Two things are worth knowing before you start:

1. **Ivy's Command-Line Access must be on**, in Ivy's settings under General. Until it is, every
   command exits 3 and the extension will tell you so. No script can switch it on; only you can.
2. **Nothing is hardcoded.** The interest is yours to set, and `(none)` is a valid answer if you
   want ideas unfiled at the top of Ideas.

## Developing

```sh
npm install
npm run dev        # Raycast picks the extension up in development mode
npm test           # the everyday suite
npm run typecheck
npx ray lint
```

`npm run test:live` exercises the write paths against the real Ivy on this Mac, creating and
deleting its own items. It refuses to run outside that script, deliberately.

[`CLAUDE.md`](CLAUDE.md) is the guide for anyone, human or agent, working in this repository: the
two Ivy gotchas that will otherwise cost you an afternoon, how the suites are split, and why a new
test starts with a change to a spec. The behaviour specs themselves are in
[`docs/specs/`](docs/specs/), the design in
[`docs/designs/raycast-ivy-extension.md`](docs/designs/raycast-ivy-extension.md), and what is
deliberately not built yet in [`TODOS.md`](TODOS.md).

## Planned, not built

The design also covers search, today's plan, interests, start and end of day, and a Raycast AI tools
layer. None of that exists yet.

## Licence

MIT. See [LICENSE](LICENSE).

Ivy is made by someone else and no part of it is included here. This extension only calls the
command line Ivy already provides.
