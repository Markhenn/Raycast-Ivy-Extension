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

## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. Route only to skills in the session's available-skills list; answer directly for quick questions or small scoped edits.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → fix them directly: one read-only check of the cause, or a focused failing test first when the cause is unclear; then fix it and run that test
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Building UI → once it renders, invoke /design-review --build <preview url> (opt-in)
- Ship/deploy/PR → invoke /ship (merge + deploy: the user types /land-and-deploy)
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec
