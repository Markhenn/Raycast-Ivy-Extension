import { defineConfig } from "vitest/config";

// D29 C: the write suite. These tests create real items in the real Ivy on this Mac and delete
// them again, so they are not part of `npm test`. Run them with `npm run test:live` before
// shipping, and whenever Ivy itself updates — the build that moved 429 -> 432 changed the write
// envelope, which is the drift this suite exists to catch.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.live.test.ts"],
    // It uses up tasks Mark has to make first, so it runs only on purpose: `npm run test:live-agenda`.
    exclude: ["**/node_modules/**", "src/agenda.live.test.ts"],
    // One Ivy at a time: these tests share one real database, so a parallel run could see another
    // test's item.
    fileParallelism: false,
    testTimeout: 30_000,
  },
});
