# Test layers

One row per module, chosen with `/pick-layer`. The layer decides the loop a module is built with:

| Layer | Loop | For |
|---|---|---|
| 1 | `/mattpocock-skills:tdd` | most modules: parsing, adapters, glue |
| 2 | `/exact-coding` (predictive TDD) | core domain: rules, calculations, state |
| none | `/qa`, `/design-review` | UI layout, visuals, spikes |

Modules are named the way `~/.claude/skills/pick-layer/scripts/check-layers.sh` reads them: one
bare folder name under `src/`, never a path. Files that are modules in their own right but will
never be folders — Raycast requires a command's entry point at `src/<command-name>.ts` — are named
by their file name and passed to the checker with `--require`.

The gate:

```sh
bash ~/.claude/skills/pick-layer/scripts/check-layers.sh \
  --require quick-add-logic.ts --require quick-add.ts \
  --changed origin/main docs/layers.md src
```

## Modules

| Module | Layer | Why |
|---|---|---|
| `lib` | 2 | The Ivy CLI adapter, `src/lib/ivy.ts`: a pure input-to-output contract over a ten-branch error table, with one side effect (a spawn) and no other I/O — the closest thing in this extension to a core domain rule, and the only module every command reaches Ivy through. All 60 examples of `docs/specs/ivy-adapter.examples.md` sit at `run()`'s boundary, so nothing internal needs exporting to test it. `src/lib/types.ts` shares this row per **D26 A**: it is declaration-only, carries no runtime behaviour, and its one example (E12.3, the envelope type must not be importable from outside `lib/ivy.ts`) is a compile-time check rather than a test of behaviour. |
| `quick-add-logic.ts` | 1 | `capture(input, run)`: the pure decision surface of the Quick Add command — validation, the call, the retry and the HUD text, per **D21 A**. Real rules, but they are composition over the adapter's contract rather than a domain of their own, and every path is reachable with an injected `run`. Moves to 2 if the referee finds real survivors in the retry or HUD-composition branches. Its `CaptureRun` type lives in the same file rather than a module of its own: one alias did not earn a row (review, 2026-11-30). |
| `quick-add.ts` | 1 | Glue only, per **D18 A**: read the preference, pass the real `run`, show what `capture` returns. Nothing here is worth asserting, which is the point of the seam. It stays at 1 rather than `none` because it is logic, however thin, and a `none` row would say a future change to it needs no test. |

## Moves

None yet. A move edits the module's row in place: Layer gets the new layer, Why gains
`1->2 on <date>: <evidence>`.
