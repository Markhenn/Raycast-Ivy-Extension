import { describe, expect, it } from "vitest";

import { fakeIvy } from "../test-fixtures/fake-ivy";
import { type AgendaRun, checkAgenda, readAgenda } from "./agenda-read";
import type { IvyCall } from "./lib/ivy";
import { run } from "./lib/ivy";

// R6 of docs/specs/agenda.examples.md: the real Ivy, read-only, part of `npm test`.
//
// What Ivy holds is private and this suite's output is not. So a reply becomes field names and types first, and only
// those reach an assertion: a failing one cannot print a title. The invented Ivy goes through the same assertions.

const TASK_STATES = ["incomplete", "completed", "canceled"];
const DAY_STATES = ["planning", "going", "done"];

/** A word for the kind of value, never the value. */
function kindOf(field: string, value: unknown): string {
  if (typeof value !== "string") return value === null ? "null" : typeof value;
  if (field === "id") return value.length === 36 ? "complete id" : "other id";
  if (field === "day" || field === "today") {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) ? "day" : "not a day";
  }
  if (field === "dayState") {
    return DAY_STATES.includes(value) ? "day state" : "unknown state";
  }
  if (field === "state") {
    if (TASK_STATES.includes(value)) return "task state";
    return DAY_STATES.includes(value) ? "day state" : "unknown state";
  }
  return "string";
}

/**
 * Every path in a reply with the kinds found there, e.g. `"interests[].tasks[].day": "day"`. A field that some entries
 * of a list lack is `"missing or string"`.
 */
function shapeOf(reply: unknown): Record<string, string> {
  const kinds = new Map<string, Set<string>>();
  const objects = new Map<string, number>();
  const present = new Map<string, { parent: string; count: number }>();
  const add = (path: string, kind: string) =>
    kinds.set(path, (kinds.get(path) ?? new Set()).add(kind));

  const visit = (value: unknown, path: string, field: string) => {
    if (Array.isArray(value)) {
      add(path, "list");
      for (const entry of value) visit(entry, `${path}[]`, field);
    } else if (typeof value === "object" && value !== null) {
      add(path, "object");
      objects.set(path, (objects.get(path) ?? 0) + 1);
      for (const [key, inner] of Object.entries(value)) {
        const innerPath = path === "" ? key : `${path}.${key}`;
        const count = (present.get(innerPath)?.count ?? 0) + 1;
        present.set(innerPath, { parent: path, count });
        visit(inner, innerPath, key);
      }
    } else {
      add(path, kindOf(field, value));
    }
  };
  visit(reply, "", "");

  for (const [path, { parent, count }] of present) {
    if (count < (objects.get(parent) ?? 0)) add(path, "missing");
  }
  return Object.fromEntries(
    [...kinds].map(([path, found]) => [path, [...found].sort().join(" or ")]),
  );
}

/** The shape of one reply's data. The reply itself does not leave this function. */
async function shapeFrom(ivy: AgendaRun, call: IvyCall) {
  const result = await ivy(call);
  if (result.kind === "not-installed" || result.kind === "access-off") {
    throw new Error(
      "precondition: this test needs Ivy installed and its Command-Line Access on (Ivy › Settings › General)",
    );
  }
  if (result.kind !== "ok") throw new Error(`the reply was ${result.kind}`);
  return shapeOf(result.data);
}

const NEEDED = {
  id: "complete id",
  title: "string",
  state: "task state",
  supertask: "boolean",
};
const OPTIONAL = ["notes", "time", "repeat", "repeatAfter"];

/** Every item under `path` has the fields the rules read, and the optional ones are text wherever they are. */
function expectItems(shape: Record<string, string>, path: string) {
  expect(shape).toMatchObject(
    Object.fromEntries(
      Object.entries(NEEDED).map(([field, kind]) => [`${path}.${field}`, kind]),
    ),
  );
  for (const field of OPTIONAL) {
    expect(
      [undefined, "string", "missing or string"],
      `${path}.${field}`,
    ).toContain(shape[`${path}.${field}`]);
  }
}

async function expectIndex(ivy: AgendaRun) {
  const shape = await shapeFrom(ivy, {
    sub: ["interest", "list"],
    options: { withTasks: true },
  });
  if (shape["interests[].tasks[]"] === undefined) {
    throw new Error(
      "precondition: no interest in Ivy has an open task on a day, so there is nothing to check the fields of",
    );
  }
  expect(shape).toMatchObject({
    interests: "list",
    "interests[].tasks": "list",
    "interests[].ideas": "list",
    "interests[].tasks[].day": "day",
    "interests[].tasks[].interest.id": "complete id",
    "interests[].tasks[].interest.title": "string",
  });
  expectItems(shape, "interests[].tasks[]");
  if (shape["interests[].ideas[]"]) expectItems(shape, "interests[].ideas[]");
}

async function expectOtherReplies(ivy: AgendaRun) {
  const day = await shapeFrom(ivy, {
    sub: ["day", "show"],
    positional: ["today"],
  });
  expect(day).toMatchObject({ day: "day", state: "day state", items: "list" });
  if (day["items[]"]) expectItems(day, "items[]");

  const status = await shapeFrom(ivy, { sub: ["status"] });
  expect(status).toMatchObject({
    today: "day",
    dayState: "day state",
    appRunning: "boolean",
  });

  const changes = await shapeFrom(ivy, { sub: ["changes"] });
  expect(changes).toMatchObject({ token: "string" });

  const search = await shapeFrom(ivy, {
    sub: ["task", "search"],
    positional: ["e"],
  });
  expect(search).toMatchObject({ results: "list" });
  if (search["results[]"]) expectItems(search, "results[]");
}

/**
 * Whether Ivy answers its own token with the same one. Asked up to three times, because Mark or iCloud may change
 * something between the two calls, or Ivy's day may turn, and then the answer is rightly another one.
 */
async function sameTokenAgain(ivy: AgendaRun): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const reading = await readAgenda(ivy);
    if (reading.kind !== "ok") {
      throw new Error(`the reading was ${reading.kind}`);
    }
    if ((await checkAgenda(ivy, reading)) === "same") return true;
  }
  return false;
}

describe("R6: the real replies", () => {
  const invented = fakeIvy({
    interests: ["Money"],
    tasks: [
      {
        title: "Enter the budget",
        day: "2026-12-29",
        interest: "Money",
        notes: "Made up.",
        time: "14:00",
        repeat: "FREQ=DAILY",
      },
      { title: "Descale the kettle", day: "2027-01-08", repeatAfter: "3w" },
      { title: "Eat an apple", interest: "Money", supertask: true },
      { title: "Empty the bin", day: "2026-12-29", state: "completed" },
    ],
  });
  const inventedRun: AgendaRun = (call) => run(call, { exec: invented.exec });

  it("E6.1: interest list --with-tasks on the real Ivy -> interests[], each with tasks[] and ideas[]; every task has id, title, state, supertask, day", async () => {
    await expectIndex(run);
  });

  it("E6.1: the invented Ivy's index -> the same fields", async () => {
    await expectIndex(inventedRun);
  });

  it("E6.2: day show today -> day, state, items[]; status -> today, dayState, appRunning; task search e -> results[]", async () => {
    await expectOtherReplies(run);
  });

  it("E6.2: the invented Ivy's day show, status and search -> the same fields", async () => {
    await expectOtherReplies(inventedRun);
  });

  it("E6.3: changes --since=<token> on the real Ivy with the token it has just given -> the same token while nothing changes", async () => {
    expect(await sameTokenAgain(run)).toBe(true);
  });

  it("E6.3: the invented Ivy's changes --since -> the same", async () => {
    expect(await sameTokenAgain(inventedRun)).toBe(true);
  });

  it.each([
    ["the real Ivy", run as AgendaRun],
    ["the invented Ivy", inventedRun],
  ])(
    "E6.3: %s is asked with a token it never gave -> refused",
    async (_, ivy) => {
      const answer = await ivy({
        sub: ["changes"],
        options: { since: "token-999" },
        class: "read",
      });

      // Only the kind and the code: a failing assertion must not print a reply.
      expect(answer.kind === "error" && answer.code).toBe("invalid-token");
    },
  );

  it("E6.2: all 102 real replies -> readAgenda accepts them", async () => {
    const reading = await readAgenda(run);

    expect(reading.kind).toBe("ok");
  });
});
