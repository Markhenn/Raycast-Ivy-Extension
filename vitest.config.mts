import { defineConfig } from "vitest/config";

// D17 A: Vitest. Raycast ships no test runner; `ray lint` and `ray build` stay as they are.
//
// Node environment on purpose: this slice's only command is `no-view`, so there is no React and no
// DOM. `src/quick-add.ts` is never imported by a test (D18 A), so `@raycast/api` is never loaded
// outside Raycast's host.
//
// D29 C: this is the everyday suite. It spawns the real Ivy binary, but only read-only
// subcommands plus `ideas add ""`, which Ivy rejects with exit 2 and creates nothing. Tests that
// write to real data live in `*.live.test.ts` and run from `npm run test:live` instead.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    exclude: ["**/node_modules/**", "src/**/*.live.test.ts"],
    // Real spawns and one shell-out to `tsc` are slower than a unit test, but far below the 5 s
    // default that would otherwise fire first.
    testTimeout: 30_000,
  },
});
