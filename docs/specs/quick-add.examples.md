# Example Mapping: quick-add

## Story

As Mark, I want to capture a thought as an Ivy idea straight from a hotkey, with a title and an
optional note, filed automatically under the interest I chose once, so that nothing I think of has
to wait for me to open an app.

Scope: the `quick-add` command (`mode: no-view`) and the default-interest preference. It is build
step 2 of the design, and it retires `~/dotfiles/raycast/scripts/ivy-add-idea.sh`. First-run
onboarding is out of scope — see New Stories.

## Rules

- R1: One pure `capture(input, run)` owns the whole decision: validation, the call, the retry and the HUD text. `src/quick-add.ts` is glue that reads the preference, passes the real `run`, and shows what it returns. Two Raycast arguments feed it, `title` required and `notes` optional. No form, no confirmation.
- R2: The idea is created with no day, and the title is never parsed for dates or interests — it is stored as typed.
- R3: The interest comes from a command-level preference holding its title, marked `required: true` with **no default**, so Raycast's own setup form asks for it on first run; the literal value `(none)` means no interest, and an interest Ivy cannot find is retried without one, so a capture is never lost.
- R4: The call passes no sync flag and gets the adapter's 15 s write timeout.
- R5: The outcome is one composed HUD string in a fixed order: destination, then any filing warning, then the sync state, then the title. The title is the only part truncated when the line runs long, because it is the only part the user can reconstruct from memory.
- R6: Access-off and not-installed name the fix in the HUD at runtime, and `help.md` carries the same instruction beside Raycast's setup form on first run. No write is attempted either way. The two copies of that sentence are kept in step by hand and nothing asserts it, per D16 B.

## Examples

### R1: one call, two arguments, nothing in between

- E1.1: hotkey, `title` = `Call the dentist`, `notes` empty -> argv `["ideas", "add", "--interest=Inbox", "--json", "--", "Call the dentist"]`, with no `--notes` (**D30 A**: option values take the `=` form and positionals follow `--`); the reply is `{"data":{"added":[{"id":"...","interest":{"id":"...","title":"Inbox"},"kind":"task","state":"incomplete","supertask":false,"title":"Call the dentist"}]},"notes":[],"ok":true,"sync":"app"}`. Measured.
- E1.2: `title` = `Call the dentist`, `notes` = `ask about the crown` -> argv also carries `"--notes=ask about the crown"`, as one element. A note beginning with a dash, which is how most people write a list, only survives in that form (**D30 A**).
- E1.3: `title` = `   ` (spaces only) -> no process is spawned at all; the HUD reads `A task needs a title.`, Ivy's own wording for this case, so one string serves both paths. Measured: Ivy answers `"   "` with exit 2, `{"error":{"code":"usage","message":"A task needs a title."},"notes":[],"ok":false}`, so blocking locally buys instant feedback rather than a different message - and with Ivy closed that spawn could cost seconds before saying the same thing.
- E1.4: `title` = ` Call the dentist ` -> trimmed to `Call the dentist` before spawning, so Ivy never stores the padding.
- E1.5: `notes` = `   ` -> treated as empty; `notes` is left out of `options` rather than passed blank.
- E1.6: the zero-call path - `title` = `   ` -> `capture` returns the HUD without calling `run` at all. Testable by passing a `run` that fails the test if invoked.
- E1.7: the one-call path - a title and a findable interest -> `run` is called once.
- E1.8: the two-call path - a title and an interest Ivy cannot find -> `run` is called twice, the second time with no `interest` in `options`. All three paths are reachable with no Raycast import and no process, which is what D18 A and D21 A exist to make true.

### R2: no day, and no parsing of the title

- E2.1: after E1.1, `data.added[0]` has no `day` key, and `ivy task show <id> --json` returns `{"data":{"id":"...","interest":{...},"kind":"task","notes":"...","state":"incomplete","supertask":false,"title":"..."},"notes":[],"ok":true}` - no `day` key there either, so being an idea is readable from the create reply without a second call. Measured.
- E2.2: `title` = `Call the dentist tomorrow` -> the idea's title is the whole string `Call the dentist tomorrow`; argv carries no `--on` and the word `tomorrow` is not read as a date.
- E2.3: `title` = `Call the dentist #Household` -> the title keeps `#Household` verbatim; the interest still comes from the preference.

### R3: the interest comes from the preference, and a bad one degrades loudly

- E3.1: preference = `Inbox`, set by Mark on first run -> argv carries `"--interest=Inbox"`; Ivy files the idea last among Inbox's ideas, which for an Inbox holding zero open items is also first.
- E3.2: preference = `(none)` -> argv carries no `--interest`; Ivy puts the idea at the top of Ideas. This is the route that keeps the design's P4 option of capturing without an interest reachable, now that the preference cannot be left unset.
- E3.6: the preference has never been set -> Raycast shows its own setup form instead of running the command, so Quick Add is never entered with no interest configured and the code has no unset branch to handle.
- E3.3: preference = `Inbux` -> exit 4, `{"error":{"code":"interest-not-found","hint":"ivy interest list","message":"No interest matches \"Inbux\"."},"notes":[],"ok":false}` and nothing is created -> a second call runs without `--interest`, the idea is created, and the HUD reports that it was filed without an interest. Measured, including that the failed first call writes nothing.
- E3.4: an `ambiguous-interest` reply, exit 5 -> the same retry and the same HUD wording, keyed on `error.code` rather than on the exit number.
- E3.5: the retry returns an **explicit** error envelope -> nothing was created (adapter E14.4), and the HUD carries Ivy's own message from the second attempt. A retry that instead times out or returns unreadable stdout is `unconfirmed`, not this case, and goes to E5.7.
- E3.7: preference = `(none)`, so no `--interest` is sent, and Ivy nonetheless replies with an interest rejection -> exactly **one** call is made and the HUD carries Ivy's own message. There is nothing to retry: a second call would repeat identical arguments and claim `interest "(none)" not found`, naming a preference the user deliberately set. Added at ship time: the guard was written during review but nothing held it in place.

### R4: no sync flag, the write timeout

- E4.1: any capture -> argv contains neither `--sync` nor `--no-sync`.
- E4.2: any capture -> the spawn carries `timeout: 15000`, the adapter's write class from its E9.1.
- E4.3: Ivy is open -> the call returns in about 82 ms and the result reports `sync: "app"`, so iCloud is reached by Ivy itself. With Ivy closed the same call can report `"pushed"` or `"pending"` instead, which E5.5 and E5.6 handle.

### R5: the HUD says what happened and where it went

- E5.1: E1.1 succeeds -> HUD `Added to Inbox: Call the dentist`, with the interest name read from the result's `data.added[0].interest.title` domain field (**D31 A**: the payload is nested, not spread), which `lib/ivy.ts` parsed out of Ivy's envelope, rather than from the preference, so a renamed interest shows its current name.
- E5.2: E3.2 succeeds -> HUD `Added to Ideas: Call the dentist`, naming Ideas because there is no interest to name.
- E5.3: E3.3's retry succeeds -> HUD `Added to Ideas (interest "Inbux" not found): Call the dentist`, with the warning ahead of the title so a long title cannot hide it.
- E5.4: any outcome -> the HUD closes Raycast's main window, so capture leaves no window behind.
- E5.5: the capture succeeds with `sync: "pending"` -> HUD `Added to Inbox (this Mac only): Call the dentist`, with Ivy's own note under it. The adapter's E13.3 supplies the case; without this branch the HUD would assert a sync that did not happen.
- E5.7: the call is `unconfirmed` (adapter E14.1 or E14.2) -> HUD `Save unconfirmed. Check Ivy before adding again.` No destination and no title, because neither is known to have been stored, and nothing in the wording invites a retry.
- E5.8: the interest was not found **and** `sync` is `pending` -> HUD `Added to Ideas (interest "Inbux" not found, this Mac only): Call the dentist`. Both conditions arise on one capture, and the fixed order means neither is lost.
- E5.9: a 300-character title with the E5.8 conditions -> the status part survives whole and the title is cut at the HUD's 120 characters with an ellipsis. The adapter caps nothing (D15 A); this is the HUD applying its own width.
- E5.6: the capture succeeds with `sync: "pushed"` -> the HUD reads as E5.1, because the change did reach iCloud and there is nothing extra to tell.

### R6: access-off and not-installed name the fix

- E6.1: Command-Line Access off -> HUD `Turn on Command-Line Access in Ivy › Settings › General`, and no exit code reaches the screen.
- E6.4: first run, the preference unset -> Raycast's setup form appears with `help.md` rendered beside it, carrying both the interest instruction and the Command-Line Access instruction, so the design's "one screen naming the switch and its location" is met by Raycast's own form rather than by a command of ours.
- E6.2: `/Applications/Ivy.app` absent -> HUD `Ivy isn't installed.`, from the adapter's E3.1.
- E6.3: Command-Line Access off -> the `ideas add` call **is** spawned and comes back exit 3 with no stdout, because the gate is lazy (D19 A). Nothing is half-written, since exit 3 means Ivy refused the whole command rather than part of it, and the HUD names the switch. Fixture: only a human can turn access off.

## Questions

- R3: how is the preference's interest chosen from the live interest list, given a Raycast preference is a text field or a dropdown with static manifest data? [a text field holding the title in v1, with the live searchable picker arriving as part of the onboarding story]
- R3: the retry in E3.3 means a bad preference costs two writes rather than one - acceptable, or should the interest be checked against `interest list` before the first call? [accept the retry; checking first costs a read on every capture to protect against a state that is rare]
- R3: how is `ambiguous-interest` provoked in E3.4, given `--interest` takes "its title, or 4 or more characters of its id" and a missing title answers `interest-not-found` instead? Untested [unknown; the handling is identical to E3.3 either way, so nothing depends on the answer]
- R4: with Ivy closed a write can take up to 8 s with no signal on screen - does that need an in-progress indicator? [park until measured with Ivy closed; the 15 s timeout bounds it]
- R5: the exact HUD wording, which is ours rather than Ivy's [as written in E5.1 to E5.3, destination first and title second, so the destination is readable before the HUD fades]
- R3: is `(none)`, the sentinel in E3.2, a safe one, or could someone name an interest that? [safe enough; the parentheses make a collision unlikely, and a collision only means that person's captures get filed where they asked]
- R3: should the preference be command-level or extension-level? A required extension-level preference would gate every command in the extension on it [command-level, on `quick-add` only, so Today and Agenda are never blocked by a capture setting they do not use]

## New Stories

- Offering to create an interest with `ivy interest add <title>` for a user who has none. Raycast's setup form cannot run our code, so this needs the Interests command, not onboarding. Raycast's guidelines say not to build a separate command for configuration, which rules out the onboarding command this story originally proposed.
- D8 phase B, after this map ships: a "Set as Default Interest" action inside the Interests command, writing to `LocalStorage`, with a searchable picker over the live interest list. Quick Add must then read that value instead of the preference, and a migration reads the preference once.
- A periodic check that the stored default interest still exists, so Raycast can say the default interest is unavailable before a capture rather than during one. The during-one half is already in this map as E3.3 and E5.3; only the periodic check is new work.
- Changing an item's interest after capture, through a searchable dropdown over the live interest list. Already in the design's item-action table as "Change interest"; it belongs to the item-actions map.
- Reading a date or an interest out of the capture text. That is the AI tools layer's drafting job, which opens a pre-filled form rather than writing.
- Capturing more than one idea in one invocation, using `ideas add`'s multi-title or stdin form.
- Live updates through `ivy changes`, shipped in Ivy 2.1.0 (432). Measured: `{"data":{"days":[],"deleted":[],"interests":[],"sessions":[],"tasks":[],"token":"<opaque>"},"notes":[],"ok":true}`; the five buckets are always present and empty when nothing moved, the token is stable across calls while nothing changes, `--wait --timeout 3` returns after 3 s with exit 0 and a fresh token, and a bad token is exit 2 `invalid-token` with the hint `ivy changes`. Its help states changes arrive "whoever changed them: Ivy, another command, or iCloud", so one mechanism covers this extension's own writes, edits made in Ivy, and arrivals from iCloud. It replaces the write stamp rather than joining it. Belongs with the Agenda in step 4. **Retired from this map on 2026-11-30 (D28 A):** rule R7 and examples E7.1 and E7.2 covered the write stamp, which Ivy 2.1.0 (432) cancelled rather than deferred, so they retire with it instead of moving to step 4.
