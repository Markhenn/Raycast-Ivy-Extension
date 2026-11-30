# Raycast Ivy Extension

A native [Raycast](https://raycast.com) extension for [Ivy](https://apps.apple.com/app/ivy), the
one-day-at-a-time to-do app for macOS. It talks to Ivy through Ivy's own command line, so nothing
is scraped, synced twice or kept in a second copy.

macOS only, and it needs Ivy 2.1.0 or later installed.

## What ships today (0.1.0.0)

**Quick Add.** Press a hotkey, type a title, press return. The thought lands in Ivy as an idea,
filed under the interest you choose once in settings, with no day attached and no form to fill in.
An optional second field takes notes.

That is the whole of it so far. Capture is the thing you need to be instant, so it shipped first.

What it already gets right, because each one cost a bug to learn:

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

The design covers an agenda, a deep sweep for things slipping into the future, search, today's
plan, interests, start and end of day, and a Raycast AI tools layer. None of that exists yet.
Treat this README as a description of Quick Add until the list above grows.

## Licence

MIT. See [LICENSE](LICENSE).

Ivy is made by someone else and no part of it is included here. This extension only calls the
command line Ivy already provides.
