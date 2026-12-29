import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { afterAll, describe, expect, it } from "vitest";

import { run } from "./ivy";
import type { Idea } from "./types";

// D29 C: the write suite. These tests create real items in the real Ivy on this Mac and delete
// them again, so they are excluded from `npm test` and run with `npm run test:live`.
//
// Every example here makes a claim about what Ivy itself does with a write. A fixture can restate
// the reply shape measured during mapping, but it cannot notice Ivy changing it — and Ivy changed
// the write envelope once already, between builds 429 and 432, mid-review.
//
// Every title starts with `[TEST]`, so Mark knows it for a test task wherever it turns up.
// Each test creates an item with a title unique to the run and deletes it in a `finally`, so even
// a failing assertion leaves nothing behind. If a run is killed outright, search Ivy for
// "raycast-ivy-live-" to find anything stranded.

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

const IVY = "/Applications/Ivy.app/Contents/MacOS/Ivy";
const execFileAsync = promisify(execFile);

const uniqueTitle = () =>
  `[TEST] raycast-ivy-live-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Ivy's raw envelope, for the two examples whose claim is about the wire shape itself. */
async function rawEnvelope(args: string[]): Promise<Record<string, unknown>> {
  try {
    const { stdout } = await execFileAsync(IVY, [...args, "--json"], {
      timeout: 15000,
    });
    return JSON.parse(stdout);
  } catch (failure) {
    return JSON.parse(String((failure as { stdout?: string }).stdout ?? "{}"));
  }
}

async function addIdea(title: string): Promise<Idea> {
  const result = await run<{ added: Idea[] }>({
    sub: ["ideas", "add"],
    positional: [title],
    class: "write",
    produces: "added",
  });
  if (result.kind !== "ok") {
    throw new Error(`could not create the test idea: ${result.kind}`);
  }
  const idea = result.data.added[0];
  tracked(idea.id);
  return idea;
}

async function deleteItem(id: string): Promise<void> {
  await cleanUp(id);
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

/** Retire an id a test itself watched Ivy delete, without a second delete call. */
function settled(id: string): void {
  outstanding.delete(id);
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

describe("ivy adapter against the real Ivy (writes)", () => {
  it("E4.7: ideas add -> exit 0 with a fourth top-level key `sync`, a sibling of ok and notes rather than a member of data", async () => {
    const title = uniqueTitle();
    const envelope = await rawEnvelope(["ideas", "add", title]);
    const data = envelope.data as { added: { id: string }[] };
    tracked(data.added[0].id);
    try {
      expect(envelope.ok).toBe(true);
      expect(Object.keys(envelope).sort()).toEqual([
        "data",
        "notes",
        "ok",
        "sync",
      ]);
      expect(data).not.toHaveProperty("sync");
      expect(data.added[0].id).toEqual(expect.any(String));
    } finally {
      await deleteItem(data.added[0].id);
    }
  });

  it("E13.1: ideas add with Ivy open -> sync 'app', so Ivy itself sends the change to iCloud", async () => {
    const status = await run<{ appRunning: boolean }>({ sub: ["status"] });
    if (status.kind !== "ok") throw new Error(`status: ${status.kind}`);
    if (!status.data.appRunning) {
      throw new Error(
        "open Ivy before running the live suite: E13.1 is about Ivy sending the change itself",
      );
    }

    const created: string[] = [];
    try {
      const first = await addIdea(uniqueTitle());
      created.push(first.id);

      const again = await run<{ added: Idea[] }>({
        sub: ["ideas", "add"],
        positional: [uniqueTitle()],
        class: "write",
        produces: "added",
      });
      if (again.kind !== "ok") throw new Error(`got ${again.kind}`);
      created.push(again.data.added[0].id);

      expect(again.sync).toBe("app");
    } finally {
      // Every id collected so far, whatever failed: a stranded idea is a real item in a real
      // database, not a test artifact.
      await Promise.allSettled(created.map(deleteItem));
    }
  });

  it("E1.2: a title of 'Call Mom && open -a Calendar' -> Ivy stores that exact title and nothing is executed", async () => {
    const title = `[TEST] Call Mom && open -a Calendar ${uniqueTitle()}`;
    const idea = await addIdea(title);
    try {
      expect(idea.title).toBe(title);
    } finally {
      await deleteItem(idea.id);
    }
  });

  it("E4.8: task delete <id> -> exit 0 with both `canceled` and `deleted` present, one of them empty, so a caller reads which array is non-empty", async () => {
    const idea = await addIdea(uniqueTitle());
    let deleted = false;

    try {
      const envelope = await rawEnvelope(["task", "delete", idea.id]);
      const data = envelope.data as { canceled: string[]; deleted: string[] };

      expect(envelope.ok).toBe(true);
      expect(data).toHaveProperty("canceled");
      expect(data).toHaveProperty("deleted");
      expect(data.deleted).toEqual([idea.id]);
      expect(data.canceled).toEqual([]);
      deleted = true;
      // This delete bypassed cleanUp, because the raw envelope is what the example is about.
      // Ivy just confirmed the id in `deleted`, so retire it by hand: leaving it outstanding
      // would make afterAll chase an item that is already gone and report a false strand.
      settled(idea.id);
    } finally {
      // The delete under test is also the cleanup; if it did not take, try again.
      if (!deleted) await deleteItem(idea.id);
    }
  });
});
