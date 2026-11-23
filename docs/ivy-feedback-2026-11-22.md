# Feedback to Ivy's developers — 2026-11-22

> **Status: SENT 2026-11-23.** No reply yet. If item 1 is accepted, the Deep Sweep command, the
> coverage footer and the scan-window preference in `docs/designs/raycast-ivy-extension.md` all
> become deletable — check for an answer before building step 4b. If item 2 is accepted, "Show in
> Ivy" becomes a real action and premise P3 in that design weakens.

Two requests, found while building a Raycast extension on top of `ivy` (Ivy 2.1.0 (429), JSON
schema 1). Both are about reaching existing data from outside the app. Everything below was verified
by running the CLI, not inferred from the help text.

Send as one email. Draft follows the notes.

---

## Item 1 — A dated task with no interest cannot be found

**The gap.** There is no way to list a task unless you already know either its interest or its exact
date. Every read command is keyed on one or the other:

| Command | Returns | Misses |
|---|---|---|
| `ivy interest list --with-tasks` | open tasks and ideas **that have an interest** | anything with no interest |
| `ivy ideas list` | items on no day, including a "no interest" group | anything **on** a day |
| `ivy day show <day>` | one day | every other day |
| `ivy journal search <q>` | finished items, by title | open items |

So an **open task that has a day but no interest** is reachable only by guessing its date.

**Verified.** Created a task on tomorrow with no interest. It does not appear in
`interest list --with-tasks`; it does not appear in `ideas list`; it appears only in
`day show tomorrow`. A no-interest *idea* is fine — `ideas list`'s first group covers it. It is
specifically the **dated, interest-less** combination that falls through.

**Why it matters more than it sounds.** The only workaround is to walk days one at a time, and that
does not terminate: `day show` evaluates repeat rules on demand for any date, so a scan of future
days returns mostly projected occurrences of repeating tasks. Measured over 60 dates sampled from
2027-10-01 to 2031-08-17, one weekday task produced occurrences on 43 of them. A client cannot tell
"I have found everything" from "I have run out of patience".

**What would fix it.** Any one of these, cheapest first:

1. `ivy interest list --with-tasks` gains an **interest-less group**, the way `ideas list` already
   has one. This is the smallest change and makes one existing call complete.
2. `ivy ideas list --no-interest` style filter generalised to dated tasks, e.g.
   `ivy task list --no-interest`.
3. A general `ivy task list [--from <day>] [--to <day>] [--interest <x>|--no-interest]` —
   the listing the CLI currently lacks, and the one that would make any client simple.

Option 1 alone would close the hole.

---

## Item 2 — Deep links into the app

**The gap.** Nothing can open a specific task or idea in Ivy. Checked on Ivy 2.1.0 (429):

- `Info.plist` declares no `CFBundleURLTypes` — no URL scheme at all
- no `NSUserActivityTypes`
- `NSAppleScriptEnabled` absent — not scriptable
- `lsregister -dump` knows no `ivy:` scheme

So `open -a Ivy` is the only option, and it opens the app wherever it last was. For a task scheduled
months out, that is the exact scrolling the integration was meant to avoid.

**What would fix it.** A URL scheme taking the ids the CLI already hands out:

```
ivy://task/<id>        open and select a task or idea
ivy://day/<YYYY-MM-DD> open a day
ivy://interest/<id>    open an interest
```

Ids are already the CLI's currency (`ivy day show --json` returns them, and every mutating command
takes them), so nothing new needs inventing — this is a routing layer over identifiers that exist.

**Why it is worth more than one integration.** A URL scheme is the one feature that benefits every
future client at once: Raycast, Shortcuts, Alfred, a note in Obsidian linking to the task it came
from, an email signature, a calendar event's notes field. Things does exactly this and its
integrations are noticeably richer for it. It would also give focus mode a trigger
(`ivy://focus/<id>`), which is currently unreachable from outside the app — there is no CLI
equivalent either.

---

## Draft email

> Subject: Two CLI/integration requests from a happy 2.1.0 user
>
> Hi,
>
> I have been building a Raycast extension on top of Ivy's new command line, and it has been a
> genuinely good experience — `--json` on everything, documented exit codes and the `hint` field in
> error responses made the whole thing scriptable in an afternoon. Thank you for shipping it that
> way.
>
> Two things got in my way, both about reaching existing data from outside the app.
>
> **1. A task that has a day but no interest cannot be found.** Every read command is keyed on
> either an interest or an exact date: `interest list --with-tasks` only returns items that have an
> interest, `ideas list` only covers items on no day, and `day show` needs the date. So an open task
> with a day and no interest is reachable only by guessing when it is. I verified this by creating
> one.
>
> The workaround — walking days — does not terminate, because `day show` evaluates repeat rules on
> demand for any date. Sampling 60 dates between October 2027 and August 2031, one weekday task
> produced occurrences on 43 of them. A client can never conclude it has found everything.
>
> The smallest fix would be for `interest list --with-tasks` to include an **interest-less group**,
> exactly as `ideas list` already does for day-less items. A general
> `ivy task list [--from] [--to] [--no-interest]` would be even better and is the one listing the
> CLI currently lacks.
>
> **2. There is no way to open a specific task in the app.** Ivy registers no URL scheme (no
> `CFBundleURLTypes`), no user activity types, and is not AppleScript-scriptable, so `open -a Ivy`
> is all any integration has, and it lands wherever the app last was. For a task scheduled months
> out that is the scrolling I was trying to avoid.
>
> Something like `ivy://task/<id>`, `ivy://day/<YYYY-MM-DD>` and `ivy://interest/<id>` would use the
> ids the CLI already returns, so there is nothing new to invent. It would benefit every future
> integration at once rather than just mine — Shortcuts, Alfred, a note linking back to the task it
> came from. It would also give focus mode a trigger, which has no route from outside the app today.
>
> Happy to test either behind a TestFlight build.
>
> Thanks for Ivy — the one-day-at-a-time model is the only to-do app that has stuck for me.
>
> Mark

---

## Notes before sending

- Both findings are reproducible on a clean install; neither depends on Mark's data.
- Item 1 has three suggested fixes of increasing scope, deliberately — the smallest one is the ask.
- No ids, task titles or personal data appear in the email.
- If item 1 ships, the Deep Sweep command, the coverage footer and the scan-window preference in
  `docs/designs/raycast-ivy-extension.md` all become deletable.
- If item 2 ships, "Show in Ivy" becomes a real action and premise P3 in that design weakens.
