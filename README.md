# Raycast Ivy Extension

A native [Raycast](https://raycast.com) extension for [Ivy](https://apps.apple.com/app/ivy), the
one-day-at-a-time to-do app for macOS. It talks to Ivy through Ivy's own command line, so nothing
is scraped, synced twice or kept in a second copy.

macOS only, and it needs Ivy 2.1.0 or later installed. The Agenda needs Ivy 2.1.1 or later.

## What ships today (0.1.1.0)

**Quick Add.** Press a hotkey, type a title, press return. The thought lands in Ivy as an idea,
filed under the interest you choose once in settings, with no day attached and no form to fill in.
An optional second field takes notes.

**Agenda.** Everything you have planned in Ivy in one list, in date order, however far away: one
section per day, with the repeat rule in words, the time, the interest and a mark for notes. Type to
filter by title or interest. While it is open it follows changes in Ivy by itself. You cannot change
anything from it yet.

Ivy has no command that lists everything, so the Agenda puts its list together from many small
questions, and two kinds of task can be missing or out of place. In both cases Ivy itself has them
right:

- **Repeating tasks more than two months away can be missing or show a later date than their next
  one.** They are right at the latest when their next date is two months away.
- **A task with no interest, more than two months away, can be missing when no word in its title
  starts with a Latin letter or a digit**, for example a title that is only an emoji.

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

Next are the Agenda's actions: opening a task in Ivy, completing it and moving it. The design also
covers search, today's plan, interests, start and end of day, and a Raycast AI tools layer. None of
that exists yet.

## Licence

MIT. See [LICENSE](LICENSE).

Ivy is made by someone else and no part of it is included here. This extension only calls the
command line Ivy already provides.
