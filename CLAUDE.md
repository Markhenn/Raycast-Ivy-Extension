# Raycast Ivy Extension

A native Raycast extension for [Ivy](https://apps.apple.com/app/ivy), the one-day-at-a-time to-do
app, driven entirely through Ivy's command line (`ivy`, Ivy 2.1.0+). It replaces the five Raycast
*script commands* in the dotfiles repo (`~/dotfiles/raycast/scripts/`), which hit Raycast's
three-argument limit on day one.

## Two things that will waste your time if you don't know them

1. **Ivy's Command-Line Access must be on** (Ivy › Settings › General). Until it is, *every*
   subcommand exits **3**. No flag, no `defaults` key, no scripting hook sets it — only a human
   can. `ivy status` answers either way and exits 0, so it is the first command to run.
2. **Never reach Ivy's binary through a symlink.** The hardened runtime plus App Store sandbox
   kill it with SIGTRAP (exit 133) and print *nothing at all*. Call the real path, or `exec` it
   from a wrapper:

   ```sh
   /Applications/Ivy.app/Contents/MacOS/Ivy "$@"
   ```

   Raycast does not read `.zshrc`, so the extension must not rely on `ivy` being on `PATH`.

Ivy's exit codes are the error contract, so callers branch on them rather than parsing text:
0 ok, 1 unexpected, 2 usage, **3 access off**, 4 not found, 5 ambiguous, **6 not allowed now**,
7 data unreadable, 8 sync failed. The dotfiles wrapper adds 127 ("Ivy not installed"), outside
Ivy's range on purpose.

Background, gotchas and history: the Obsidian vault page `tools/ivy.md`.

## Testing

```sh
npm test          # the everyday suite. Excludes the write suite by config.
npm run test:live # writes to the real Ivy and deletes what it makes. Before shipping only.
npm run test:live-agenda # changes [TEST] tasks in the real Ivy and uses them up. Only when Mark says so.
npm run typecheck # tsc --noEmit over src/. The type-tests fixtures are compiled by npm test.
npx ray lint      # ESLint + Prettier, via the Raycast CLI
npx ray build     # compiles the extension
```

End-to-end examples: run `bash scripts/agenda-examples.sh` with the tests (/example-data). Local only: it calls
~/.claude/skills/example-data/scripts/scenarios.py; a CI worker needs a vendored copy.

Vitest, configured in `vitest.config.mts` (everyday) and `vitest.live.config.mts` (write suite).
Three things about this suite are not guessable:

1. **`npm test` spawns the real Ivy** for a handful of read-only subcommands, on purpose: mocking
   the envelope is what hid Ivy's `sync` key from the design. With Ivy absent or its
   Command-Line Access off, those cases fail with a named precondition rather than a bare
   assertion. That is the suite working. Check with
   `/Applications/Ivy.app/Contents/MacOS/Ivy status`, which answers either way and exits 0.
2. **Never spawn Ivy through a symlink in a test.** It dies on SIGTRAP and macOS files a crash
   report every single run. `test-fixtures/dies-on-sigtrap.sh` reproduces the identical
   `code: null` / `signal: "SIGTRAP"` / empty stdout without touching Ivy.
3. **A test name must start with an example ID** from the feature's map in `docs/specs/`, and
   `check-example-ids.sh` fails both ways. An example with no active test fails it, and so does
   a test citing an ID the map does not define. So **a new test is a spec change first**. Add the
   example to the map, then write the test. Scope the check per map, because it reads every test
   file under the path you give it.

   ```sh
   bash ~/.claude/skills/example-spec/scripts/check-example-ids.sh \
     docs/specs/ivy-adapter.examples.md src/lib
   bash ~/.claude/skills/example-spec/scripts/check-example-ids.sh \
     docs/specs/quick-add.examples.md \
     src/quick-add-logic.test.ts src/quick-add.test.ts src/quick-add.live.test.ts
   ```

Never quote another map's example ID in a test name or comment. The ID gate reads it as an
undefined example of the map being checked.

**Four examples are covered only by the write suite**, so the ID gate and `npm test` can both be
green while these go unexercised. Run `npm run test:live` before shipping, which is the only thing
that checks them: adapter E13.1, E4.7 and E4.8, and quick-add E2.1. The write suite also refuses to
run outside `npm run test:live`, which sets `IVY_LIVE=1`; the two `*.live.test.ts` files throw
without it, because vitest treats explicit file paths as filters over the config `exclude` and
would otherwise drop them silently while still reporting green.

## Test Coverage

Minimum: 60%
Target: 80%
Base control: off

Base control is off because the base branch carries no source to control a regression test
against. Since 2026-12-20, step 4 of Mark's dev workflow is `/lane-brief`, and from step 4 on a
feature's end-to-end examples go through `/example-data`; `docs/layers.md` stays only as history.

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. Route only to skills in the session's available-skills list; answer directly for quick questions or small scoped edits.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → fix them directly: one read-only check of the cause, or a focused failing test first when the cause is unclear; then fix it and run that test
- QA/testing site behavior → no skill, gstack 1.115 removed its QA skill: test it like a user would and report what you saw happen, without fixing anything yet; then fix what the user picks, failing test first
- Code review/diff check → invoke /review
- Visual polish → no skill, gstack 1.115 removed its design one: open the page at desktop and phone width, fix what looks wrong, show before and after screenshots
- Ship/deploy/PR → invoke /ship (merge + deploy: the user types /land-and-deploy)
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec
