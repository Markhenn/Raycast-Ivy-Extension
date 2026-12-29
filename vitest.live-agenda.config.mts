import { defineConfig } from "vitest/config";

// The live write test of the Agenda's actions, by itself. It changes `[TEST]` tasks in the real Ivy and uses up the four
// Mark made for it, so it has a command of its own, `npm run test:live-agenda`, and runs only when Mark says so.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/agenda.live.test.ts"],
  },
});
