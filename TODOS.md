# TODOS

## Quick Add

### Colour the outcome, once a surface can carry it

**What:** Show success, information and failure in distinguishable colours rather than as one
uniform line of text.

**Why:** Right now every outcome looks the same. A capture that synced, a capture that stayed on
this Mac, and a capture that failed all read as the same grey line, and the line is gone before it
can be read. Colour would let the result land at a glance, which is what builds trust in the
integration.

**Context:** Checked against the installed `@raycast/api` 2.14.1 and Raycast's own docs, not
assumed. Three facts bound this:

1. `showHUD(title, options?)` takes only `clearRootSearch` and `popToRootType`. A HUD has no
   colour, style or duration of any kind.
2. `showToast` does have colour, but only two outcome styles plus a spinner:
   `Toast.Style.Success`, `Toast.Style.Failure`, `Toast.Style.Animated`. There is no
   informational or yellow style, so a three-way green/yellow/red split is not available as such.
   The nearest honest mapping is Success for a clean capture, Failure for an error, and Success
   with a qualifying word for the informational middle (filed without an interest, or saved on
   this Mac only).
3. Raycast's docs state that `showToast()` "will fallback to `showHUD()` if the Raycast window is
   closed". A hotkey launch of a `no-view` command is exactly that case, so on Quick Add's primary
   path a toast **is** a HUD and the colour is lost.

So this is not a Quick Add change. It needs a surface whose window is open, which arrives with the
first `view` command at step 3 of `docs/designs/raycast-ivy-extension.md`. Do it there, and keep
the composed-line order the extension already uses (status first, title last) as the fallback for
the hotkey path.

**Effort:** S (once a view command exists)
**Priority:** P2
**Depends on:** step 3 of the design, the first `view` command

### An activity log the user can open

**What:** Record each operation the extension performs, with its outcome, and add a Raycast
command that lists the recent ones.

**Why:** This is the real fix for the problem colour only softens. A HUD cannot be read in the time
it is shown, and no option changes that. A log makes the outcome retrievable instead of
instantaneous: what was added, what was edited, what failed and why. That is what lets someone
trust the extension rather than re-checking Ivy by hand after every capture.

**Why it is worth more than it looks:** it turns every one-line surface in the extension from the
only record of an action into a convenience, so the "a HUD is one line" and "a HUD is gone before
it can be read" limits stop being data loss.

**Context:** Not scoped yet, and deliberately not limited to captures. Editing, moving, scheduling
and deleting all want the same treatment. Open questions worth settling before building: where the
log lives (`LocalStorage` is the obvious candidate and needs no new dependency), how many entries
are kept, whether a failed operation keeps Ivy's own message verbatim, and whether the list is its
own command or a section inside another view. Ivy's `changes` command in 2.1.0 build 432 covers
what changed in Ivy; this log covers what *this extension asked for*, which is a different and
complementary record.

**Effort:** M
**Priority:** P2
**Depends on:** None, though it reads better alongside the first view command

## Adapter

### The four coverage gaps left open at 0.1.0.0

**What:** Four branches in `src/lib/ivy.ts` have no test: the `maxBuffer` option value, the
`ERR_CHILD_PROCESS_STDIO_MAXBUFFER` branch, a terminating signal other than SIGTERM or SIGTRAP, and
an unrecognised `sync` value.

**Why:** Each is a guard a reviewer asked for, and none of them has a guard of its own. A later
change can delete any of the four and the suite stays green.

**Context:** Found by the coverage audit during the 0.1.0.0 ship and left open on a deliberate
call: the two gaps whose failure a user would actually see were closed instead, as example E7.4 in
the adapter map and E3.7 in the quick-add map. These four protect message wording and a buffer
limit rather than behaviour, and all four sit in the layer 2 module where the discipline is one
predictive cycle per test. Each needs a new example in `docs/specs/ivy-adapter.examples.md` before
its test can exist, because test names are gated against that map. Value cards for all four are in
the 0.1.0.0 pull request body.

**Effort:** M
**Priority:** P3
**Depends on:** None

### Findings deferred from the 0.1.0.0 review

**What:** Seven real defects the pre-landing review found and this ship deliberately did not fix,
plus two decisions worth revisiting.

**Why:** Each is a real wrong outcome, but each either degrades with an honest message or needs a
reversal of a recorded decision, so they were ranked below the four that hang or lose things. All
four of those were fixed before 0.1.0.0 landed.

**Context:** Each needs a new example in its map before its test can exist, because test names are
gated against `docs/specs/`. Named by what a user would see:

1. **A preference that prefix-matches an interest ID files the idea under the wrong interest,
   silently.** Found by the outside reviewer, and the premise is this project's own measured record
   in `docs/specs/quick-add.examples.md`: `--interest` takes "its title, or 4 or more characters of
   its id". So a preference of `cafe`, where no interest has that title but one interest's id
   starts with `cafe`, is accepted; Ivy files the idea there, no error fires and the retry never
   runs. The honest fix resolves the title against `interest list` before writing, which reverses
   the plan's recorded choice to accept two writes instead of that check. The worst class in the
   review: a silent wrong destination.
2. **"Added to Ideas" is reported even when an interest was sent and the reply omitted it.**
   `src/quick-add-logic.ts` reads `added[0].interest?.title ?? "Ideas"`. The fallback is right only
   when no interest was sent; otherwise it names a destination the idea may not have.
3. **An untrimmed preference loses every capture.** `"Inbox "` degrades through the retry to an
   unfiled idea, which is survivable. A whitespace-only value, which Raycast's `required: true`
   accepts, becomes `--interest=" "`, whose `usage` error is not in `INTEREST_REJECTED`, so no
   retry fires and the capture is lost outright. Normalise once: trim, and compare the `(none)`
   sentinel case-insensitively.
4. **A whitespace-only message from Ivy produces a completely empty HUD.** In `splitMessage`,
   every line's `trim()` is empty, so `findIndex` returns -1 and the title becomes `""`. The guard
   there was written for a leading newline and does not cover the all-blank case.
5. **Every Ivy note after the first is dropped.** `notes[0]?.message` only. A reply carrying both
   "interest ignored" and "sync deferred" loses the second without a trace. The note is also
   appended to the HUD with no cap, so a long one can push the title off the end, against the rule
   that only the title is ever truncated.
6. **A NUL byte in a title says "Ivy could not be started (ERR_INVALID_ARG_VALUE)".** `execFile`
   refuses the arguments before any child exists, and the generic branch blames Ivy and surfaces a
   Node identifier, against the rule that an errno never reaches the user.
7. **A title of only zero-width characters passes the blank check,** because `String.trim` does not
   strip U+200B or U+FEFF, so an invisible idea is created or Ivy answers with a usage error.

Found by the final adversarial pass, after the Tier 1 fixes:

8. **An exit-8 write says "Save unconfirmed" though Ivy saved the idea.** Exit 8 means "saved on
   this Mac, iCloud sync failed", which is a *known* outcome, but a write with empty stdout takes
   the `unconfirmed` branch before `exitMessage` is consulted, so the user is told the outcome is
   unknown and nothing about sync. `ideas add` is the only call this extension makes and it is a
   write, so this is the production path, reachable any time iCloud is unavailable. Two details
   worth keeping: `EXIT_MESSAGES[8]` ("Saved on this Mac; iCloud sync failed.") is therefore
   unreachable for a write, and adapter example E5.2 passes only because its test uses a *read*.
   The plan already carries the general shape of this forward on purpose, since rule R14 as written
   says unconfirmed; what is new is that exit 3 is already carved out of that branch the same way,
   so carving out exit 8 would be consistent rather than exceptional.
9. **`capture` drops Ivy's `hint` and `detail` on every error except the retry.** The adapter
   produces both, and `quick-add-logic.ts` reads only `title`. For a usage or invalid-id error the
   first line can say little and the actionable part is in `detail`. A HUD is one line, so this is
   partly forced, but a view surface would have room, and the design says to surface the message
   and the hint.

Two recorded decisions the review argued against, left as they are:

- **A SIGTRAP on a write is reported as "the binary path looks wrong".** The plan's triage reasoned
  that a trap happens at launch so nothing was written, which holds for the symlink cause. SIGTRAP
  is also how a Swift runtime trap kills a process, and a trap after the write committed would
  invite a duplicate. Revisit with a measurement of what Ivy actually does.
- **`ambiguous-interest` is reported as "not found".** Example E3.4 pins the shared wording on
  purpose, and it is factually wrong for that code. The interest matched several, not none. The
  help text tells the user to fix a field that has no typo in it.

**Effort:** M for items 2 to 7, L for item 1
**Priority:** P2 for item 1, P3 for the rest
**Depends on:** None

## Completed

<!-- Finished items move here with **Completed:** vX.Y.Z.W (YYYY-MM-DD) -->
