# Plan: build steps 1 and 2 — the adapter, and Quick Add

Slice 1 of the approved design, `docs/designs/raycast-ivy-extension.md` (Approach B, steps 1 and 2).
Mapped under D2 = D: map and build one slice at a time rather than mapping all of v1 up front.

## The behaviour contract

Two approved example maps are the spec. Every test name starts with an example ID from them.

- `docs/specs/ivy-adapter.examples.md` — 14 rules, 56 examples, 8 parked questions with readings.
- `docs/specs/quick-add.examples.md` — 6 rules, 33 examples, 7 parked questions with readings.
  (R7 and examples E7.1/E7.2, the write stamp, retired from the map on 2026-11-30 per **D28 A**,
  executing D10 A and the Ivy 2.1.0 (432) amendment below. Counts are as the map lints today.)

A scope change this plan's review proposes goes into the relevant map before the plan is approved.

## In scope

| Module | What it is | Proposed layer |
|---|---|---|
| `package.json` | the manifest: `mode: no-view`, the `title` and `notes` arguments, and the `required` command-level default-interest preference. Owns quick-add R1, E1.1, E1.3 and E3.6 | n/a |
| `tsconfig.json` | the `ray` CLI's build config; `@raycast/api` 2.13.1 needs Node >= 22.22.2, local Node is v26.13.1 | n/a |
| `src/lib/ivy.ts` | the single exec wrapper and its result type; the whole of the adapter map | 2 (`/exact-coding`) |
| `src/lib/types.ts` | `Task`, `Idea`, `Interest`, `DayState`, `IvyNote`, `IvyError`, the envelope incl. `sync` | 1 (`/mattpocock-skills:tdd`) |
| `src/quick-add.ts` | the `no-view` command: glue only, per D18 A. Reads the preference, calls the two pure functions below, shows the HUD | 1 |
| `src/quick-add-logic.ts` | the pure decision surface, per D18 A: `planCapture({title, notes, interest}) -> IvyArgs` and `describeOutcome(result) -> {hud, note?}`. No `@raycast/api` import, so it is testable outside Raycast's host | 1 |
| `help.md` | the setup instructions Raycast renders beside its own first-run form: choose a capture interest, and turn on Command-Line Access | n/a |
| `vitest.config.ts` | the test runner, chosen at D17 A. Raycast ships none; `ray lint` and `ray build` stay as they are. Jest remains the fallback if Vitest fights Raycast's tsconfig | n/a |

`src/lib/ivy.ts` is proposed at layer 2 because it is a pure input-to-output contract with a
ten-branch error table, one side effect (a spawn) and no other I/O — the closest thing in this
extension to a core domain rule. Decided for real with `/pick-layer` and recorded in
`docs/layers.md`.

## Explicitly not in scope

Steps 3 to 8 of the design and their maps: the Add Task form, the read model, Agenda, Deep Sweep,
Search, Today, Interests, Start/End Day, the AI tools. Plus the `LocalStorage` default-interest
picker and the offer to create an interest, both recorded as New Stories in the Quick Add map.

First-run setup is **in** scope and costs almost nothing: a `required: true` preference plus
`help.md`. Raycast asks for the preference before the extension runs and renders `help.md` beside
its form. Nothing is hardcoded, and Raycast's guidelines explicitly say not to build a separate
command for configuration.

## One spike, before anything leans on it

Each has a named fallback, so none can block the slice.

**Deferred to step 4 by D10 A, then cancelled outright by Ivy 2.1.0 (432):** the `Cache`
cross-process spike, the view-reactivation spike and `src/lib/stamp.ts` itself. D10 A deferred them
because the `Cache` spike needs two commands and this slice ships one. The update removes the need
entirely: `ivy changes` returns a token plus five change buckets and takes `--wait`, and its help
states the changes arrive "whoever changed them: Ivy, another command, or iCloud". One
request/response mechanism therefore covers this extension's own writes, edits made inside Ivy and
arrivals from iCloud, where the stamp covered only the first, and it needs no cross-process `Cache`
trick because each view can hold its own token. Quick Add examples E7.1 and E7.2 retire with the
stamp rather than moving. Step 4 maps `ivy changes` in their place.

1. **Preference dropdowns** — are preference dropdown options static manifest data, as confirmed
   for dropdown *arguments*? And are preferences read-only to extension code? Both are inferred,
   not verified; the D8 decision (text field now, `LocalStorage` picker later) already assumes the
   answer is yes, so a no would simplify rather than break the plan.

   **Answered 2026-11-30 (T4). Both yes, so D8 A stands unchanged.** Measured against the shipped
   `@raycast/api` 2.14.1 type definitions rather than inferred from the argument docs:

   - *Dropdown options are static manifest data.* `node_modules/@raycast/api/types/index.d.ts`
     declares `data?: unknown[]` on the preference interface, documented as "The data that is used
     for dropdowns. For the dropdown items, add an array of objects with `title` and `value`
     properties", and the interface itself "maps to a defined preference in the `package.json`
     manifest file". A preference dropdown is therefore exactly as stale as a dropdown argument,
     which is what D4 B rejected for the interest.
   - *Preferences are read-only to extension code.* The whole exported surface is
     `getPreferenceValues()`, the deprecated `preferences` constant, and `openCommandPreferences()`
     / `openExtensionPreferences()`, which open Raycast's own UI. There is no setter of any name:
     a grep for `setPreference`, `updatePreference` and `writePreference` across the type
     definitions returns nothing. So D8 phase B's picker must write to `LocalStorage` rather than
     back into the preference, exactly as planned.
   - *Bonus receipt for E3.6 and E6.4.* The same file documents `required`: "If the preference is
     required, an onboarding view is shown when the extension is opened for the first time." The
     first-run form is Raycast's own behaviour, not an assumption.

The keyword-tokenisation question from the design's step 5 is not a spike for this slice — it
belongs to Search.

## Order of work

1. `src/lib/types.ts` from the measured envelope shapes, including the top-level `sync` key.
2. `src/lib/ivy.ts` against the adapter map. Test the access gate and the missing binary **first**:
   adapter E8.1, E8.2 and E3.1. They are the two failures that otherwise look like a broken
   extension.
3. The one remaining spike above, as a throwaway check, with its answer recorded here.
4. `src/quick-add-logic.ts` against the Quick Add map: the trim guard (E1.3, E1.4), the `(none)`
   sentinel (E3.2), the retry (E3.3 to E3.5) and the `sync` branch (E5.5, E5.6). Pure, no Raycast
   import, so all eight of the command's decision paths are reachable in a test.
5. `src/quick-add.ts`: glue only. Read the preference, call `planCapture`, call `run()`, call
   `describeOutcome`, `showHUD`. Nothing here is worth asserting, which is the point of D18 A.
6. `/build-check`, then `/review`.
7. **Manual gate before retiring anything** (D24 A): one capture through the real Raycast hotkey,
   with a uniquely named idea, verified present in Ivy. The suite cannot observe a hotkey, a
   first-run setup form or a write reply, so a green suite is not evidence that capture works. Only
   after that passes does `~/dotfiles/raycast/scripts/ivy-add-idea.sh` get retired.

## What this slice has to be true at the end

From the design's Success Criteria, the ones this slice owns:

- Quick Add fires from a hotkey and an idea is in Ivy with no further input.
- With Command-Line Access off, Quick Add names the switch and its location — never a raw exit
  code. **Amended by D7, then partly restored by D9**: at runtime a `no-view` command cannot render
  a view, so that path is a HUD; on first run Raycast's setup form renders `help.md`, which is a
  real screen carrying the instruction. So the design's "one screen" holds for the install case and
  narrows to "one message" only for the runtime case.
- With Ivy.app absent, Quick Add says Ivy isn't installed — the `ENOENT` path, tested.
- A write made by Quick Add is visible in an already-open Agenda on its next activation, via the
  write stamp. **Not owned by this slice** (D10 A): there is no Agenda and no second command to
  observe a `Cache` bump, so the stamp, its two spikes and examples E7.1/E7.2 all move to step 4.

## Known costs this plan accepts

- A wrong default-interest preference costs **two writes**, not one: the first call fails with
  `interest-not-found`, the retry runs without `--interest`. Accepted over checking the interest
  against `interest list` on every capture.
- Nothing is hardcoded and the preference ships with no default, so the first run of Quick Add is
  Raycast's setup form rather than a capture. Accepted over a shipped `Inbox` default, on Mark's
  stated preference against hardcoding anything.
- Until the `LocalStorage` picker lands, the interest is **typed** into a text preference rather
  than chosen from the live list. A typo or a later rename degrades through E3.3's retry — the
  capture survives, filed without an interest, and the HUD says so.


## Decisions taken during implementation

Answered by Mark on 2026-11-30, at the start of the build. They continue the D-numbering of the
ledger below and bind the same way.

- **D26 A** — `docs/layers.md` names modules the way `check-layers.sh` reads them: one bare folder
  name per row. Three rows — `lib` at layer 2, `quick-add-logic.ts` and `quick-add.ts` at layer 1,
  the two files passed as `--require` since the script allows a required module with no folder.
  The plan's split of `src/lib` into `ivy.ts` at 2 and `types.ts` at 1 cannot be expressed: a row
  named as a path fails the check. `types.ts` is declaration-only and its single example (E12.3) is
  a compile-time check, so folding it into `lib`'s layer-2 row costs nothing real.
- **D27 A** — the repository is relicensed **MIT**. Raycast's manifest schema pins `license` to the
  constant `"MIT"` and refuses both `GPL-3.0` and omission, and the design's distribution plan ends
  at the Raycast Store, which accepts MIT only. `LICENSE` and the manifest now agree.
- **D28 A** — quick-add R7 and examples E7.1/E7.2 are deleted from the map rather than skipped.
  `check-example-ids.sh` demands an active test per defined example, so keeping them would leave
  the strict ID gate red for the life of the slice.
- **D29 C** — real-binary tests are split in two. `npm test` runs read-only subcommands only
  (`status`, `interest list`, `task show <bogus id>`, `day show 2026-11-99`, `nosuchcommand`, and
  `ideas add ""`, which errors and creates nothing). A separate `npm run test:live` carries the
  write cases that need a create-then-delete against real data, run before shipping rather than on
  every save. Ivy moved 429 → 432 mid-review and changed the envelope, so a machine-checkable write
  test has already earned its place once; it just must not fire on every run.

## Review record

Reviewed by `/plan-eng-review` on 2026-11-24. Target, fixed at the scope gate:
`docs/plans/step-1-2-adapter-and-quick-add.md`, with `docs/specs/ivy-adapter.examples.md` and
`docs/specs/quick-add.examples.md` as its behaviour contract.

### Binding decisions

These outrank project defaults and CLAUDE.md. Recorded here because `gstack-decision-search
--scope branch` returned nothing and they existed only in chat (finding F3).

- **D1 A** (modified): the examples come before the plan review, and only `/plan-eng-review` runs.
  No CEO review (nothing widens or narrows the scope) and no design review (Raycast supplies the UI).
- **D2 D**: map and build one slice at a time. Mapping all of v1 up front would write fiction for
  Search, whose rules depend on an unverified Raycast behaviour.
- **D3 A**: Ivy's `message` is split, first line as title, remainder as detail, title capped at 120
  characters with the whole message kept for a copy action.
- **D4 B**: Quick Add takes two arguments, `title` required and `notes` optional. No interest
  argument: a `dropdown` argument's options are static manifest JSON, the staleness this extension
  exists to remove.
- **D5 C**: a default interest is set and the HUD names it.
- **D6 C**: the preference stores the interest's **title**; `interest-not-found` retries without
  `--interest` so a capture is never lost.
- **D7 A**: at runtime a `no-view` command reports access-off in a HUD, since it cannot render a view.
- **D8 A now, B later**: a `required: true` command-level preference with no default now; a
  `LocalStorage` picker with a searchable live list, set from an action inside the Interests
  command, later. Nothing is hardcoded at any point.
- **D9 A**: first-run setup is Raycast's own, via `required: true` plus `help.md`. Raycast's
  guidelines forbid a separate command for configuration.

### Scope record (Scope Challenge B)

Complexity gate tripped: 8 files, 3 new modules.

- **Feature answers:** D10 A — defer `src/lib/stamp.ts` and spikes 1 and 2 to step 4, because the
  `Cache` cross-process spike needs two commands and this slice ships one. Quick Add examples E7.1
  and E7.2 move to the write stamp's own map.
- **Structure:** D11 A — original arrangement. `src/lib/types.ts` stays its own file, so the
  boundary where Ivy's JSON becomes domain types is where step 3's form will already expect it.
- **Accepted scope:** `package.json`, `tsconfig.json`, `help.md`, `src/lib/types.ts`,
  `src/lib/ivy.ts`, `src/quick-add.ts`, `docs/layers.md`. Two new modules, one remaining spike.
- **Pending remedies:** none; F1, F2, F3 and F4 are applied.
- **Testing:** Vitest (D17 A). The adapter's envelope, exit-code and message-shape tests run
  against the real `/Applications/Ivy.app/Contents/MacOS/Ivy` using read-only subcommands, because
  mocking the envelope is what hid the `sync` key and the four-line `usage` message from the design.
  Four paths can only be fixtures and say so in their `no_claim`: exit 3, and `sync` values
  `pushed`, `pending` and `off`. Test plan artifact:
  `~/.gstack/projects/Markhenn-Raycast-Ivy-Extension/mark-Markhenn-raycast-ivy-extension-eng-review-test-plan-20261129-130801.md`
- **Post-answer amendment, 2026-11-29:** Ivy updated from 2.1.0 (429) to **2.1.0 (432)**, adding
  `ivy changes`. This only removes work from D10 A's accepted scope: both `Cache` spikes and
  `src/lib/stamp.ts` are cancelled rather than deferred, and the slice drops to one spike. Nothing
  is added to steps 1 and 2, which never watch for anything.
- **Scope Challenge result:** scope reduced per recommendation.

## NOT in scope

- Steps 3 to 8 of the design: Add Task form, read model, Agenda, Deep Sweep, Search, Today,
  Interests, Start/End Day, AI tools. Each gets its own map when it is built (D2 D).
- `src/lib/stamp.ts` and the two `Cache` spikes. Cancelled, not deferred: `ivy changes` in Ivy
  2.1.0 (432) replaces the mechanism outright.
- The `LocalStorage` default-interest picker with a live searchable list, and the offer to create an
  interest for a user who has none. D8 phase B, after this slice.
- A periodic check that the stored default interest still exists. The at-capture half already ships
  here as E3.3 and E5.3.
- Store submission and any CI. v1 is a local development install, per the design's Distribution Plan.
- Capturing more than one idea per invocation, and reading a date or interest out of the capture
  text. The second belongs to the AI tools layer, which drafts into a form rather than writing.

## What already exists

- **Ivy's CLI is the whole backend.** No database, no HTTP, no credentials. Every behaviour in the
  adapter map is a property of `/Applications/Ivy.app/Contents/MacOS/Ivy`, measured against build
  432 rather than taken from docs.
- **Raycast supplies the UI and the first-run flow.** `required: true` on a preference plus
  `help.md` is Raycast's own setup form, so no onboarding command is built (D9 A), which is also
  what Raycast's guidelines require. `ray lint` and `ray build` exist; no test runner does, which
  is why D17 A picks Vitest.
- **Five dotfiles script commands already capture.** `~/dotfiles/raycast/scripts/` is the interim
  path that made Approach B affordable. They are replaced, not refactored, so no regression
  contract applies. One of them retires at step 7, behind the manual gate (D24 A).
- **Reused rather than rebuilt:** Raycast's arguments, preferences, setup form and HUD; Ivy's exit
  codes, error envelope, `notes[]`, `sync` reporting and `changes` token feed. Nothing in this
  slice reimplements any of them.
- **No shared-code extraction.** The rubric needs two verified first-party callers; this slice has
  one consumer of one module.

## Diagrams

Corrected after D12, D13, D14, D19, D20, D22, D23 and D25. The version printed during Section 1
predates them.

```
hotkey ──► Raycast root search
             │  title (required), notes (optional)      ── manifest owns these
             │  required preference unset?
             │     └──► Raycast setup form + help.md ──► STOP            E3.6, E6.4
             ▼
         src/quick-add.ts         glue only: read preference, pass the real run, show HUD
             ▼
         capture(input, run)      pure; owns validation, both attempts and the HUD    D21 A
             │
             ├─ title blank after trim ──► HUD "A task needs a title."  E1.3, E1.6 (run not called)
             │
             ▼
         lib/ivy.ts  run({ sub, positional, options, class })            D20 A: no flat argv
             │  appends --json itself; no option name can come from user text
             │  class "write" → timeout 15000 · "read" → 10000 · scan → 30ms×window+2s
             │  spawned with node:child_process execFile, never a React hook           R9
             │
             ├─ ENOENT ──────────────────► "Ivy isn't installed."              E3.1, E3.2
             ├─ signal SIGTRAP, code null ► "binary path looks wrong"          E1.3, E5.1
             ├─ exit 3 ──────────────────► access-off (primary path)           E8.2, D19 A
             ├─ stdout unparseable
             │     ├─ write ─────────────► unconfirmed                        E14.2
             │     └─ read ──────────────► exit-code message                  E14.3, E5.2-5.4
             ├─ timeout on a write ──────► unconfirmed                        E14.1
             ├─ parses, wrong shape ─────► envelope / operation validator rejects   E10.3-E10.5
             │                              write → unconfirmed · read → unreadable
             └─ parses, right shape
                   ├─ ok:false ──────────► error{code,title,detail,hint} + notes   R6, E14.4
                   │     └─ interest-not-found | ambiguous-interest
                   │           └─► capture retries once without interest     E1.8, E3.3, E3.4
                   │                 ├─ ok      ──► HUD with filing warning   E5.3
                   │                 ├─ error   ──► Ivy's message             E3.5
                   │                 └─ unconfirmed ──► E5.7
                   └─ ok:true ──────────► domain result + notes + sync        R12, E12.1
                         ├─ sync "app" | "pushed" ──► HUD plain               E5.1, E5.6
                         └─ sync "pending" ────────► HUD "(this Mac only)"    E5.5
                                                     + Ivy's note             R7, E13.3

HUD composition, one fixed order (D23 A):  destination · filing warning · sync state · title
                                           title is the only part truncated     E5.8, E5.9
```

## Failure modes

| New path | Realistic production failure | Covered by | User sees |
|---|---|---|---|
| Capture with Ivy closed, iCloud unreachable | `ok:true, sync:"pending"`; the idea is on this Mac only | E5.5, E13.3, R7 | "(this Mac only)" plus Ivy's note. **Was the one critical gap in this review**; closed by D12 A |
| Capture whose reply is lost after Ivy committed | retrying creates a duplicate; there is no undo | E14.1, E14.2, E5.7 | "Save unconfirmed. Check Ivy before adding again." Nothing invites a retry |
| Reply parses but has an empty `added` | `added[0].interest.title` throws, defeating R10 | E10.5 | unconfirmed, not a crash |
| Command-Line Access off | every subcommand exits 3 and prints nothing | E8.2, E6.1, E6.3 | one HUD naming the switch and its location. Fixture plus one manual pass; only a human can flip it |
| Ivy.app absent | spawn `ENOENT`, errno -2, no JSON | E3.1, E3.2 | "Ivy isn't installed." No errno |
| Binary reached through a symlink | SIGTRAP, empty stdout, nothing printed | E1.3, E5.1 | "binary path looks wrong" |
| Preference naming a renamed interest | capture could be lost | E3.3, E3.4, E5.3 | the idea lands in Ideas and the HUD says why |
| A note whose text is literally `--no-sync` | a flat-argv strip eats it and `--notes` dangles | E1.4, E1.5 | nothing: option names cannot come from user text (D20 A) |

**Critical gaps: 1 flagged, 0 open.** The `sync:"pending"` path had no test, no handling and a
silent wrong outcome when this review began. D12 A closed it.

## Worktree parallelization strategy

Sequential implementation, no parallelization opportunity. One primary module (`src/lib/ivy.ts`)
and a single dependent chain: types feed the adapter, the adapter feeds `capture`, `capture` feeds
the command.

## Implementation Tasks
Synthesized from this review's findings. Each task derives from a specific
finding above. Run with Claude Code or Codex; checkbox as you ship.

- [x] **T1 (P1, human: ~1h / CC: ~5min)** — scaffold — Create `package.json`, `tsconfig.json`, `vitest.config.ts` and `help.md`
  - Surfaced by: Scope Challenge F1 — the manifest owns quick-add R1, E1.1, E1.3 and E3.6 and was absent from the plan's scope table
  - Files: `package.json`, `tsconfig.json`, `vitest.config.ts`, `help.md`
  - Verify: `npx ray lint` passes; `npx vitest run` runs and reports zero tests
  - **Done 2026-11-30.** `package.json` (mode `no-view`, `title`/`notes` arguments, command-level `defaultInterest` required with no default), `tsconfig.json`, `vitest.config.mts` + `vitest.live.config.mts` (D29 C), `eslint.config.js`, `help.md`, `.gitignore`, `assets/extension-icon.png` (generated placeholder). `npx ray lint` and `npx ray build` pass. `license` had to become `MIT` — Raycast's schema pins it to that constant and refuses both `GPL-3.0` and omission (**D27 A**).
- [x] **T2 (P1, human: ~2h / CC: ~10min)** — types — `src/lib/types.ts` from the measured shapes
  - Surfaced by: Section 1 A2 and D13 A — the envelope type stays unexported; the domain types and result union are what callers see
  - Files: `src/lib/types.ts`
  - Verify: `E12.3` — an import of the envelope type from outside `lib/ivy.ts` fails `tsc`
  - **Done 2026-11-30.** `src/lib/types.ts` exports `IvyNote`, `SyncState`, `Interest`, `Idea`, `Task` and the `IvyResult` union. The envelope is declared inside `src/lib/ivy.ts` and exported nowhere; E12.3 asserts it by running `tsc` over `type-tests/envelope-import.ts` and requiring TS2459.
- [x] **T3 (P1, human: ~2d / CC: ~45min)** — adapter — `src/lib/ivy.ts` against all 56 adapter examples
  - Surfaced by: the whole adapter map; D14 A and D19 A for the lazy gate, D20 A for the structured call, D25 A for shape validation
  - Files: `src/lib/ivy.ts`, `src/lib/ivy.test.ts`
  - Verify: `npx vitest run src/lib/ivy.test.ts`; test E8.2 and E3.1 first, they are the failures that look like a broken extension
  - **Done 2026-11-30.** `src/lib/ivy.ts` + `src/lib/ivy.test.ts` (53 tests) and `src/lib/ivy.live.test.ts` (4). All 56 adapter examples covered by active tests. 24 predictive cycles ran red first; 6 listed driving tests were moved to `verification` before activation because an earlier generalization already covered them (E1.5, E7.1, E6.2, E7.3, E10.1, E12.3). One prediction was wrong, at E3.1, and the cause was the test asserting more than the map does — corrected in the test, not the code.
- [x] **T4 (P2, human: ~30min / CC: ~5min)** — spike — Confirm preference dropdowns take static manifest data and that preferences are read-only to extension code
  - Surfaced by: the plan's one remaining spike — both are inferred from the dropdown-*argument* docs, not verified
  - Files: throwaway; record the answer in this plan
  - Verify: a `no` simplifies D8 A rather than breaking it, so this cannot block
  - **Done 2026-11-30: both yes.** Answer and receipts in `## One spike, before anything leans on it` above. D8 A unchanged; the slice has no open spike left.
- [x] **T5 (P1, human: ~4h / CC: ~20min)** — capture logic — `src/quick-add-logic.ts` with `capture(input, run)`
  - Surfaced by: Codex finding 1 and D21 A — `planCapture`/`describeOutcome` could not express the stop-without-calling path or name the rejected interest
  - Files: `src/quick-add-logic.ts`, `src/quick-add-logic.test.ts`
  - Verify: E1.6, E1.7 and E1.8 — the zero-, one- and two-call paths, with an injected `run` and no Raycast import
  - **Done 2026-11-30.** `src/quick-add-logic.ts` + `src/quick-add-logic.test.ts` (29 tests). `capture(input, run)` is pure and imports nothing from `@raycast/api`. 14 tests went red first; 15 passed without red because an earlier slice already covered them.
- [x] **T6 (P1, human: ~1h / CC: ~5min)** — command — `src/quick-add.ts` as glue
  - Surfaced by: D18 A — read the preference, pass the real `run`, show the HUD; nothing here is worth asserting
  - Files: `src/quick-add.ts`
  - Verify: `npx ray build`; then `npm run dev` and fire the command
  - **Done 2026-11-30.** `src/quick-add.ts` reads the preference, passes the real `run`, and shows the HUD. `npx ray build` compiles it. Its three testable claims (E3.6, E6.4, E5.4) live in `src/quick-add.test.ts`, which never imports the module — `@raycast/api` cannot load outside Raycast's host.
- [x] **T7 (P1, human: ~15min / CC: n/a)** — manual gate — One hotkey capture with a uniquely named idea, verified in Ivy
  - Surfaced by: Codex finding 7 and D24 A — the suite cannot observe a hotkey, a setup form or a write reply
  - Files: none
  - Verify: `ivy ideas list --json | grep` the unique title; delete it afterwards. Only then retire `~/dotfiles/raycast/scripts/ivy-add-idea.sh`
  - **Runbook, 2026-11-30.** Mark performs this; no agent can observe a hotkey, a setup form or a
    write reply, which is the whole reason D24 A exists.
    1. `npm run dev` in this worktree. Raycast picks the extension up in development mode and
       keeps it until the process is stopped.
    2. Open Raycast and type `Ivy: Quick Add`. **Expect Raycast's own setup form first**, not the
       command: the `defaultInterest` preference is `required: true` with no default (E3.6), and
       `help.md` should be rendered beside it (E6.4). If the command runs straight away, E3.6 is
       wrong and that is a finding.
    3. Put an interest title in the field, exactly as Ivy spells it, or `(none)`.
    4. Give the command a hotkey in Raycast, then fire it from the hotkey — not from the root
       search. The hotkey is the thing under test.
    5. Title: `raycast-manual-gate-<today>`. Leave notes empty.
    6. Expect the HUD `Added to <interest>: raycast-manual-gate-<today>` and Raycast's window to
       close. Note the exact wording if it differs.
    7. `ivy ideas list --json | grep raycast-manual-gate` — the idea is there, under the interest
       you chose, with no day.
    8. Delete it: `ivy task delete <id>`.
    9. Only after all of that does `~/dotfiles/raycast/scripts/ivy-add-idea.sh` get retired.
  - **Worth doing while you are in there** (each is a path the suite covers only by fixture):
    turn Command-Line Access off in Ivy › Settings › General and fire the hotkey once — expect
    `Turn on Command-Line Access in Ivy › Settings › General` and no exit code (E6.1, E6.3);
    then set the preference to a name no interest has and fire it again — expect
    `Added to Ideas (interest "<name>" not found): ...` and the idea still saved (E3.3, E5.3).
  - **PASSED 2026-11-30, by Mark.** The capture gate itself (steps 1 to 8) passed: the hotkey
    fired, the idea reached Ivy, it was verified and deleted. The access-off extra passed too —
    Command-Line Access off produced the named message and no exit code (E6.1, E6.3).
    **Both extras passed.** The wrong-interest retry (E3.3, E5.3) was run once the preference
    was found: Root Search → highlight `Ivy: Quick Add` → `⇧⌘,` (or `⌘K` → Configure Command →
    Open Command Settings), which is where the `Default Interest` field lives. A name no interest
    has produced the retry and the idea was saved with no interest, as the map says.
    `~/dotfiles/raycast/scripts/ivy-add-idea.sh` is therefore retired (**D37 A**).
    **Trap for the next session:** turning Command-Line Access off for that extra leaves it off,
    and the four real-binary cases in `src/lib/ivy.test.ts` then fail with
    `precondition: turn on Command-Line Access …`. That is the suite working, not a regression.
    `/Applications/Ivy.app/Contents/MacOS/Ivy status` answers either way and says which it is.

## What the build found

Five things the maps and the review did not know, each with its receipt. None changes an approved
decision; all five are worth carrying into step 3.

1. **`ivy help` names the access-off code.** It states that commands "run only while Command-Line
   Access is on ... otherwise they exit 3 ("access-off")". E4.4 no longer rests on a guess about
   what an exit-3 envelope would carry.
2. **A Raycast HUD is one line.** `showHUD(title: string)` takes a single string, so quick-add
   E5.5's "with Ivy's own note under it" cannot be a second line. `capture` keeps `hud` and `note`
   separate — E5.5's HUD string stays exactly as the map pins it — and `src/quick-add.ts` appends
   the note to the line. A view in a later step can place it properly.
3. **Two examples disagree about the `ok` result's shape.** Adapter E4.3 says "result ok with
   `data.sessions` empty"; E12.1 says `{ kind: "ok", added: [Idea], notes: [], sync: "app" }`, with
   no `data`. Quick-add E5.3 also reads `added[0].interest.title` with no `data`. The build takes
   the two-against-one reading — the payload is spread onto the result — and states it in E4.3's
   test name. Worth correcting E4.3's wording in the map before step 3 reads it.
4. **The two spec-kit scripts disagree about questions.** `check-example-map.sh` requires a question
   to start with what it is about; `check-example-ids.sh` greps the whole file for list items
   starting with an example ID and counts those as definitions. Four questions across the two maps
   read as duplicate definitions and failed the ID gate. All four were reworded to name their rule
   and mention the example in the sentence. The same applies in reverse inside test files: an
   *adapter* example ID quoted in a quick-add test reads as an undefined quick-add example, so
   cross-map references cite the rule instead.
5. **A test that crashed Ivy.** E1.3's first form spawned the real Ivy through a symlink to observe
   the SIGTRAP, which filed a macOS crash report on every `npm test` — 22 of them before Mark
   noticed. What the adapter branches on is Node's error object, so the test now spawns
   `test-fixtures/dies-on-sigtrap.sh`, verified to produce the identical `code: null`,
   `signal: "SIGTRAP"`, empty stdout. The symlink behaviour itself stays a hand-measured receipt in
   CLAUDE.md and that fixture's comment.

## Found by the review, after the build

- **The `ok` result's discriminant could be set by Ivy.** `src/lib/ivy.ts` built the success
  result as `{ kind: "ok", ...envelope.data, ... }`, so a `kind` key at the top of Ivy's `data`
  would overwrite the discriminant and the result would silently stop being an `ok`. Ivy does use
  `kind` on its own objects — an item's `kind` is `"task"` — though no reply on build 432 puts one
  at the top of `data`, so it was latent rather than live. Fixed by spreading the payload first;
  E12.1's test now fails without the fix (it reports `kind: "task"`), which was checked by
  reverting it.

## Found by T7, the manual gate

**A HUD carrying an error is gone before it can be read, and no code here can change that.**
Mark's words from the wrong-interest run: the message "disappeared very quickly, so I could just
glance that there was an error". Checked against the installed `@raycast/api` 2.14.1 rather than
assumed: `showHUD(title, options?)` takes only `clearRootSearch` and `popToRootType`, with no
duration of any kind, and Raycast's own settings expose no HUD duration either (the nearest
setting, Launcher → Pop to Root Search, times the window's reset, not the HUD). `showToast` is
not an escape: the docs state it "will fallback to `showHUD()` if the Raycast window is closed",
and a hotkey launch is exactly that case, so on the primary path a toast *is* a HUD.

So the duration belongs to Raycast. What this extension controls is what the one line says and
in which order, which is what **D23 A** already fixed: status first, title last, and the title is
the only part ever cut (E5.8, E5.9). This is the same limit as the existing "a HUD is one line"
finding and it has the same remedy: a surface that can hold a message. Step 3 brings the first
`view` command, and a failure that today flashes past could render there instead. Recorded as a
step-3 question, not a defect in this slice.

## The /review pass, 2026-11-30

Three independent reviewers read the diff: a red team on the adapter, a spec-fidelity audit against
both maps, and a Raycast-platform review. All three independently found the same defect, which the
90-test suite did not.

**Fixed, with a regression test each:**

1. **`--interest` and `--with-tasks` never reached argv.** `toArgv` emitted only `--notes`: the
   narrow step taken at adapter E1.4 was never generalised, because the example that would have
   forced it (E8.2, `withTasks`) asserts an outcome rather than argv. Every capture would have been
   filed unfiled, the HUD would always have read `Added to Ideas:`, and the whole
   `interest-not-found` retry (quick-add R3) was unreachable. The suite was green because the
   adapter's argv tests never passed an option other than `notes`, and the quick-add tests assert
   the structured call one layer above argv. Now an explicit `OPTION_FLAGS` table maps every key of
   `IvyOptions`, so a declared option without a flag fails to compile. Adapter E1.1 and E8.2 now
   assert argv, and quick-add E3.1 has a live test proving Ivy really files the idea under the
   interest.
2. **The payload spread could overwrite the result's own discriminant.** `{ kind: "ok",
   ...envelope.data }` let a `kind` inside Ivy's data silently stop a result being `ok`. The payload
   is spread first now; E12.1's test fails without the fix.
3. **A write whose reply was valid JSON but not an envelope was reported as a definite failure.**
   `unreadable`, where `types.ts` says in so many words that a write with no readable reply is
   `unconfirmed`. Reachable through exactly the envelope drift the live suite exists to catch.
4. **An empty or null-bearing `added` could still throw.** The operation check accepted
   `added: [null]`, and `added[0].interest?.title` then threw — the one path R10 names explicitly.
5. **Four fields were cast rather than checked**, which is R10 verbatim: a missing `error.message`
   rendered as the literal word `undefined`; `sync` accepted any string as a `SyncState`; `notes`
   accepted a string as `IvyNote[]`; `hint` accepted any value as a `string`. All four are checked
   now, and a non-object `data` no longer scatters a string across the result.
6. **A reply over Node's 1 MB default was reported as "Ivy could not be started."** `maxBuffer` is
   now stated explicitly at 16 MB per R9's rule that no call inherits a default, and the
   `ERR_CHILD_PROCESS_STDIO_MAXBUFFER` code gets its own message.
7. **A timed-out read said "exit null".** A killed child reports a signal and a null code, so the
   message now names the timeout.

**Tests that passed without constraining anything, now fixed:** quick-add E1.6 recorded a `run` it
never handed to `capture`, so it held whatever `capture` did (verified: it now fails when the trim
guard is removed); adapter E12.3 asserted only that the envelope type is *not* importable, never
that the domain types are; E4.5 and E11.2 were both named "727 characters" over fixtures of 891 and
729 that asserted no length; E14.1 set `killed`/`SIGTERM` that nothing read, and now pins the
write-versus-read contrast that is the whole of R14.

**Known-weak and left as is:** adapter E8.5 greps sources for `child_process`, so an import through
a variable or `require` would pass it. It is a structural smoke check, not a proof.

### Second round: the specialist army and the outside voice

Five checklist specialists (testing, maintainability, security, performance, simplification) and a
Codex adversarial pass ran after the first three reviewers. **Fixed:** the live suite's E13.1 and
E4.8 deleted their created ideas inside the `try`, so a failed assertion would have stranded a real
item (both now clean up in a `finally`); `data.access === "off"` was read on every reply rather than
only on `status`, so a successful write carrying that field would have been reported as refused;
a read that could not produce its payload got the write-only "Save unconfirmed" wording, against
R14 and E14.3; an error message beginning with a newline produced a completely blank HUD; notes
were checked as an array but not as notes, so a numeric `message` reached the HUD; the retry fired
even when no interest had been sent, repeating identical arguments and claiming `interest "(none)"
not found`; the note's own indentation was trimmed away; a title truncated mid-emoji; every signal
was reported as a timeout; a rejection with a non-object value could throw; `src/quick-add-logic-types.ts`
held one type alias and is gone. Tests: E6.3 compared a global idea count across two reads of a
syncing database, E5.4 grepped a token that appears in the file's own comment, `fitTitle`'s 120/121
boundary was untested, and the real-binary tests now fail with a named precondition rather than
four bare assertion errors when Ivy is absent or its switch is off.

**Outside voice:** Codex `gpt-6.2-astra`, adversarial pass, `OUTSIDE_STATUS: unverified` —
**missing coverage, not a pass**. It completed and returned 16 findings, but the gate refused the
response for untagged severities, the same shape of refusal the plan review recorded. Its findings
were triaged anyway: the actionable ones are in the fixed list above. Three were judged wrong on
reachability and left: a SIGTRAP write stays `unreadable` rather than `unconfirmed`, because the
trap happens at launch so nothing was written; `ambiguous-interest` keeps the same HUD wording
because E3.4 pins it; and the `(none)` retry it flagged is the one now guarded.

**Open, waiting on a decision:** the leading-dash positional (the security specialist rates it
CRITICAL) and the payload-spread collision with an item's own `notes`. Both are below as D30 and
D31.

### D30 A and D31 A, decided and built 2026-11-30

- **D30 A — argv carries dash-leading user text safely.** Option values go as `--opt=value` and
  positionals after an end-of-options `--`, with `--json` before it. Every form was verified
  read-only against Ivy 2.1.0 (432) before any code changed: `task show --json -- --version`
  answers `"--version" isn't an id` rather than reading a flag, and `--interest=…` parses. The
  adapter map's parked R1 question is now answered rather than parked. Adapter E1.1 and E1.4 and
  quick-add E1.1, E1.2 and E3.1 carry the new argv; a live test proves a note of
  `- ask about the crown` survives the round trip, which is the case that was silently losing
  whole captures.
- **D31 A — the operation's payload is nested under `data`.** `{ kind: "ok", data: Payload,
  notes, sync }`. The spread let Ivy's own `notes` on an item collide with the envelope's
  `notes[]`, so an item's note text was unreachable; nesting makes the collision impossible
  instead of unlikely. E12.1 and quick-add E5.1 are updated; adapter E4.3 already read that way.
  Callers now read `result.data.added[0]`, and the type checker found every site.

### Settled 2026-11-30, after the review

- **Raycast author handle:** `mrkhngr`, set in `package.json`. It must match the raycast.com
  account at `ray publish` time; Ivy never sees it.
- **Extension icon:** the generated placeholder in `assets/extension-icon.png` stays, deliberately
  — a plain serif capital I on a dark square, chosen so it is obvious at a glance that it is *not*
  final artwork. Mark may ask Ivy's makers whether there is a logo he may use; until they approve
  one, nothing of theirs goes in this repo. Copying the app's own icon would be fine privately and
  a trademark problem at the Store.
- **gstack checks:** trusted for this worktree, so `gstack-checks run` may execute the repo's own
  `typecheck`, `lint` and `build` scripts plus its pregate test selection (**D32 A**). The pregate
  selection passes both `*.live.test.ts` files to vitest, but `exclude` in `vitest.config.mts`
  still wins over an explicit path — `npx vitest list` on the two live files returns nothing, and
  the run reports 5 files selected and 3 run. So a trusted check cannot reach the write suite.
  That safety rests on one config line; an in-test guard would make it structural.
- **D35 A — `"platforms": ["macOS"]` is in the manifest.** The extension spawns
  `/Applications/Ivy.app/Contents/MacOS/Ivy`, so it can never work on Raycast for Windows, and
  the Store checklist asks for the field to match what the extension needs. Without it a Windows
  user would reach the `not-installed` path and be told "Ivy isn't installed", which is the wrong
  sentence for the wrong OS. `ray lint` and `ray build` pass with it.

## The gates, and how to run them

The two ID checks must be scoped to their own module's test files: `check-example-ids.sh` reads
every test file under a path it is given, so pointing the quick-add check at `src` makes the
adapter's 56 example IDs look like undefined quick-add examples.

```sh
npm test                 # 85 tests, excludes the write suite
npm run test:live        # 7 tests, creates and deletes real Ivy items (D29 C)
npm run typecheck
npx ray lint
npx ray build
bash ~/.claude/skills/example-spec/scripts/check-example-ids.sh \
  docs/specs/ivy-adapter.examples.md src/lib
bash ~/.claude/skills/example-spec/scripts/check-example-ids.sh \
  docs/specs/quick-add.examples.md \
  src/quick-add-logic.test.ts src/quick-add.test.ts src/quick-add.live.test.ts
bash ~/.claude/skills/pick-layer/scripts/check-layers.sh \
  --require quick-add-logic.ts --require quick-add.ts \
  --changed origin/main docs/layers.md src
```

## Unresolved decisions

None. D10 through D25 are all answered, and every accepted remedy cites its answer in the ledger
below.

Two questions stay parked **by design**, with the reading the code will take recorded in the maps
rather than left blank: whether Ivy accepts a positional value beginning with `--` (adapter map,
untested because testing it writes to real data), and how `ambiguous-interest` is provoked by a
title (quick-add map, handling is identical to `interest-not-found` either way, so nothing depends
on it).

## Decision ledger

| ID | Choice | Answer | Accepted scope |
|---|---|---|---|
| F1 | `package.json` absent from scope | necessary implementation of quick-add R1/E1.1/E1.3/E3.6 | manifest and tsconfig added to the scope table |
| F3 | no binding-decisions record | factual correction | D1-D9 written into this plan |
| F4 | `15000` untagged | factual correction | tagged `[estimated]` over the `[measured: documented]` 8 s ceiling |
| A1/F2 | `sync` has four values, `pending` is a silent partial success | **D12 A** | HUD branches on `sync`; adapter R13, E13.1-E13.4; quick-add E5.5, E5.6 |
| A2 | envelope shape in two modules | **D13 A** | R12, E12.1-E12.3; envelope type unexported |
| A3 | where the access gate lives | **D14 A**, refined by **D19 A** | gate inside `run()`, lazy, no pre-flight spawn, no cached boolean |
| A4/C3 | `help.md` / HUD string hand-sync | **D16 B** | accepted drift, noted in quick-add R6, no test |
| A5 | importable internals vs layer-2 testing | closed by the map | all 56 adapter examples sit at `run()`'s boundary, so no internal needs exporting |
| C1 | who caps message width | **D15 A** | adapter splits at the newline and caps nothing; the surface caps |
| C2 | `changes` needs a 4th timeout class and `invalid-token` | recorded, not built | parked question in the adapter map; step 4 owns it |
| P1 | gate cost 2 spawns, ~200 ms | **D19 A** | one spawn, ~82 ms; exit 3 is the primary access-off path |
| P2 | retry doubles the write | accepted | ~164 ms only on a stale preference |
| T1 | `quick-add.ts` untestable | **D18 A**, revised by **D21 A** | one pure `capture(input, run)` |
| T2/T3 | real-binary tests; four fixture-only paths | accepted | folded into the test plan artifact with `no_claim` lines |
| — | test runner | **D17 A** | Vitest; Jest stays the fallback |
| — | slice contents | **D10 A**, **D11 A** | stamp deferred then cancelled; `types.ts` stays its own file |
| Codex 1 | the two-function seam cannot express the retry | **D21 A** | one `capture(input, run)` |
| Codex 2 | flag-shaped user values corrupted | **D20 A** | structured call; `--sync` has no key, so it cannot compile |
| Codex 3 | unconfirmed write reported as failure | **D22 A** | R14, E14.1-E14.4; quick-add E5.7; E3.5 narrowed to explicit errors |
| Codex 4 | `useExec` default and exit 133 | factual correction | `execFile` named; explicit 10 s read timeout; SIGTRAP branch before the code |
| Codex 5 | valid JSON, wrong shape, still throws | **D25 A** | R10 extended; E10.3-E10.5 |
| Codex 6 | HUD loses what matters | **D23 A** | one composed string, status before title; E5.8, E5.9 |
| Codex 7 | acceptance passes without a capture | **D24 A** | manual hotkey gate at step 7 before retiring the script |
| Codex 8 | access cache saves no work | factual correction | cached boolean removed from R8 and E8.4 |

**Approval readiness: PASS.** Checked IDs: F1, F3, F4, A1, A2, A3, A4, A5, C1, C2, C3, P1, P2, P3,
T1, T2, T3, and Codex 1-8. Each cites its own answer (D10-D25) or is recorded as a factual
correction that changes no approved behaviour. No remedy is carried on a setup, mode or navigation
answer.

## Completion summary

- Step 0: Scope Challenge — scope reduced per recommendation
- Reality rows: 7/7 applicable rows emitted (`PLAN_REALITY: phase=eng rows=7/7 missing=none unverified=1 verdict=complete`), 1 unverified premise
- Architecture Review: 5 issues found
- Code Quality Review: 3 issues found
- Test Review: diagram produced, 44 gaps identified
- Performance Review: 3 issues found
- NOT in scope: written
- What already exists: written
- TODOS.md updates: 0 items proposed to user
- Failure modes: 1 critical gap flagged, 0 open
- Unresolved decisions: 0 in this review
- Outside voice: codex (gpt-6.2-astra), unavailable — 8 findings returned and all 8 accepted, but
  the response carried no overall review-completion `Recommendation:` line, so the gate recorded
  missing coverage rather than a pass
- Parallelization: 1 lane, 0 parallel / 7 sequential
- Lake Score: 13/15 = answers picking a 10/10 option / answers scored for Completeness

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
|--------|---------|-----|------|--------|----------|
| CEO Review | `/plan-ceo-review` | Scope & strategy | 0 | — | skipped by the user: nothing widens or narrows this scope |
| Outside Review | codex `gpt-6.2-astra`, plan-review | Independent 2nd opinion | 1 | UNAVAILABLE | 8 findings, 8 accepted; gate refused the response for missing markers |
| Eng Review | `/plan-eng-review` | Architecture & tests (required) | 1 | ISSUES OPEN | 14 issues, 1 critical gap |
| Design Review | `/plan-design-review` | UI/UX gaps | 0 | — | skipped by the user: Raycast supplies the UI |
| DX Review | `/plan-devex-review` | Developer experience gaps | 0 | — | not run |

- **OUTSIDE COVERAGE:** provider codex, model `gpt-6.2-astra`, phase plan-review, status
  **unavailable**. The reviewer completed and returned 8 findings, every one of which was accepted
  and applied (D20-D25 plus two factual corrections), but it omitted the overall
  `Recommendation: <action> because <reason>` line the gate requires, so this records as missing
  outside coverage and not as a clean outside review. The native fallback was offered and the user
  declined it, so no second native pass ran.
- **VERDICT:** ENG REVIEW COMPLETE with issues mapped to tasks T1-T7; all 14 findings and all 8
  outside findings are resolved, so no decision blocks implementation. Eng Review is recorded
  ISSUES OPEN rather than CLEAR because `issues_found` is 14, which reflects mapped work rather
  than failure. CEO and Design reviews were skipped by the user with reasons on record.

NO UNRESOLVED DECISIONS
