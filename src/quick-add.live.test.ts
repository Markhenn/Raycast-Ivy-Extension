import { afterAll, describe, expect, it } from "vitest";

import { run } from "./lib/ivy";
import type { Idea } from "./lib/types";

// D29 C: creates one real idea and deletes it again. Run with `npm run test:live`.

/**
 * Structural guard, not a convenience. `npm test` keeps this file out by one `exclude` line in
 * `vitest.config.mts`, and a config line is a thin thing to put between a test run and someone's
 * real to-do list. Vitest also treats explicit paths as filters over that exclude, so passing a
 * live file to the everyday config drops it silently and still reports green. This throws instead:
 * the suite runs only from `npm run test:live`, which sets IVY_LIVE=1, and any other route fails
 * loudly rather than writing to real data. The check is `=== "1"`, not truthiness: IVY_LIVE=0
 * and IVY_LIVE=false are non-empty strings and would otherwise read as permission to write.
 */
if (process.env.IVY_LIVE !== "1") {
  throw new Error(
    "This is the write suite: it creates and deletes real items in Ivy. Run it with `npm run test:live` (which sets IVY_LIVE=1), never with `npm test`.",
  );
}

/**
 * Cleanup that cannot fail quietly. `run()` returns failures as values, so `await run(["task",
 * "delete", id])` resolves just as happily when Ivy refused the delete — if access is switched off
 * between the create and the cleanup, the test passed and a real item stayed in the real database.
 *
 * So every created id is tracked, cleanup only forgets an id Ivy confirmed it deleted, and
 * `afterAll` fails the suite naming whatever is left. The failure lands outside the test's own
 * `finally`, so a stranded item never masks the assertion that actually broke.
 */
const outstanding = new Set<string>();

function tracked(id: string): string {
  outstanding.add(id);
  return id;
}

async function cleanUp(id: string): Promise<void> {
  const result = await run<{ canceled: string[]; deleted: string[] }>({
    sub: ["task", "delete", id],
    class: "write",
  });
  if (result.kind !== "ok") return;
  const gone = [...result.data.deleted, ...result.data.canceled];
  if (gone.includes(id)) outstanding.delete(id);
}

afterAll(async () => {
  for (const id of [...outstanding]) await cleanUp(id);
  const left = [...outstanding];
  if (left.length > 0) {
    throw new Error(
      `left ${left.length} item(s) in the real Ivy: ${left.join(", ")}. Search Ivy for "raycast-ivy-live-" and delete them.`,
    );
  }
});

describe("quick add against the real Ivy", () => {
  it("E1.2: a note beginning with a dash survives the round trip, which only the --notes=value form allows", async () => {
    // D30 A's reason for existing. As two tokens Ivy answers "Missing value for '--notes'"
    // and the whole capture is lost; a dash-bulleted note is how most people write one.
    const note = "- ask about the crown";
    const title = `[TEST] raycast-ivy-live-${Date.now()}-dashnote`;
    const created = await run<{ added: Idea[] }>({
      sub: ["ideas", "add"],
      positional: [title],
      options: { notes: note },
      class: "write",
      produces: "added",
    });
    if (created.kind !== "ok") throw new Error(`create: ${created.kind}`);
    tracked(created.data.added[0].id);
    const id = created.data.added[0].id;

    try {
      const shown = await run<{ title: string; notes?: string }>({
        sub: ["task", "show", id],
      });
      if (shown.kind !== "ok") throw new Error(`task show: ${shown.kind}`);
      expect(shown.data.title).toBe(title);
      expect(shown.data.notes).toBe(note);
    } finally {
      await cleanUp(id);
    }
  });

  it("E3.1: preference 'Inbox' -> Ivy really files the idea under that interest, not at the top of Ideas", async () => {
    // The end-to-end half of E3.1. The unit tests assert argv; only Ivy can say where the idea
    // landed. This is the exact defect three reviewers found: `--interest` was built into the
    // structured call, type-checked, and then dropped before argv.
    const interests = await run<{ interests: { title: string }[] }>({
      sub: ["interest", "list"],
    });
    if (interests.kind !== "ok")
      throw new Error(`interest list: ${interests.kind}`);
    const target = interests.data.interests[0]?.title;
    if (target === undefined) throw new Error("no interest to file under");

    const title = `[TEST] raycast-ivy-live-${Date.now()}-interest`;
    const created = await run<{ added: Idea[] }>({
      sub: ["ideas", "add"],
      positional: [title],
      options: { interest: target },
      class: "write",
      produces: "added",
    });
    if (created.kind !== "ok") throw new Error(`create: ${created.kind}`);
    tracked(created.data.added[0].id);

    try {
      // True or false, so a failure does not print the name of a real interest.
      expect(created.data.added[0].interest?.title === target).toBe(true);
    } finally {
      await cleanUp(created.data.added[0].id);
    }
  });

  it("E2.1: a captured idea has no day key in the create reply and none in task show, so being an idea is readable without a second call", async () => {
    const title = `[TEST] raycast-ivy-live-${Date.now()}`;
    const created = await run<{ added: Idea[] }>({
      sub: ["ideas", "add"],
      positional: [title],
      class: "write",
      produces: "added",
    });
    if (created.kind !== "ok") throw new Error(`create: ${created.kind}`);
    tracked(created.data.added[0].id);
    const idea = created.data.added[0];

    try {
      expect(idea).not.toHaveProperty("day");

      const shown = await run<Record<string, unknown>>({
        sub: ["task", "show", idea.id],
      });
      if (shown.kind !== "ok") throw new Error(`task show: ${shown.kind}`);
      // `shown` is the result wrapper, which never carries `day`; the payload is what the
      // claim is about. Asserting the wrapper passed whatever the code did.
      expect(shown.data).not.toHaveProperty("day");
      expect(shown.data.title).toBe(title);
    } finally {
      await cleanUp(idea.id);
    }
  });
});
