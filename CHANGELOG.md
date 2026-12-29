# Changelog

All notable changes to the Raycast Ivy extension are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are
`MAJOR.MINOR.PATCH.MICRO`.

## [0.1.1.0] - 2026-12-29

### Added

- **Agenda shows everything planned in Ivy in one list, in date order.** One section per day. Each row carries what the
  task has: a star for a supertask, the repeat rule in words, the time, a mark for notes and the interest. It only reads:
  nothing in Ivy can be changed from it. It needs Ivy 2.1.1 or later.
- **Type to filter by title or interest.** The days stay in date order while you do.
- **It keeps up while it is open.** A change in Ivy shows within a few seconds, without a key press, and so does a new day.
- **A failure says what is wrong and goes away by itself.** The Agenda tries again on its own, after 3 seconds at first and
  at most a minute apart. Try Again reads at once.
- **It says so while Ivy isn't running**, because changes from your other devices may be missing then. Return on that row
  opens Ivy.

### Known limits

- A repeating task more than two months away can be missing or show a later date than its next one. A task that
  far away with no interest can be missing when no word in its title starts with a Latin letter or a digit.
- Two separate repeating tasks with the same title, interest, repeat rule and time show as one row.

## [0.1.0.1] - 2026-12-29

Nothing changes in Raycast with this version. Quick Add works as before, and there is no new command.

### Internal

- **Groundwork for reading what is planned in Ivy.** The extension's code can now turn Ivy's replies into one list of
  planned tasks, or into the first failure. No command uses it yet, and it only reads: it cannot change anything in Ivy.
- **The behaviour it follows is written down** in `docs/specs/agenda.examples.md`, with invented tasks throughout, and
  the plan for the rest is in `docs/plans/step-4-agenda.md`.

## [0.1.0.0] - 2026-11-30

### Added

- **Quick Add captures a thought as an Ivy idea from a hotkey.** Press the key, type a title,
  press return. The idea lands in Ivy under the interest you picked once in settings, with no
  day attached and no form to fill in.
- **Notes are optional and keep their shape.** A second field takes free text, and a note that
  starts with a dash or holds its own indentation arrives intact instead of being eaten as a
  command-line flag.
- **Raycast asks for your default interest before the first capture.** The setup form is
  Raycast's own and shows the extension's help beside it, so nothing is hardcoded and no
  separate configuration command exists.
- **Every failure says what to do about it, never an exit code.** With Ivy's Command-Line
  Access turned off the message names the switch and where to find it. With Ivy not installed
  it says so. When a save cannot be confirmed it says to check Ivy before adding again, so a
  duplicate is never invited.
- **A default interest that no longer exists stops losing captures.** The idea is saved to
  Ideas without an interest and the message says that is what happened, so a renamed or
  mistyped interest costs you a line of text rather than the thought.
- **A capture that has not reached iCloud yet says so.** The message reads "(this Mac only)"
  and carries Ivy's own explanation, so a success that only exists locally is not mistaken for
  one that synced.

### Changed

- **The licence is now MIT.** Raycast's extension manifest accepts no other value, and the
  Raycast Store requires it.
