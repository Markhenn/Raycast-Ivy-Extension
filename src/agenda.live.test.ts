import { appendFileSync, mkdirSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { agendaLiveSteps } from "../test-fixtures/agenda-live-steps";
import { run } from "./lib/ivy";

// The live write test of the Agenda's actions: it changes `[TEST]` tasks in the REAL Ivy on this Mac. It runs only when
// Mark says so. Spec: R3, R15, R17, R18 and R22 of docs/specs/agenda.examples.md.
//
//   Only this file:    npm run test:live -- src/agenda.live.test.ts
//   After Begin Day:   npm run test:live -- src/agenda.live.test.ts -t "E15.5|E15.6"
//
// The first one needs Mark's four daily tasks, `[TEST] Repeat 1` to `4`, and uses them up. The second one does not.
//
// What it does and what keeps every other task safe is in `test-fixtures/agenda-live-steps.ts`, which
// `src/agenda-live-steps.test.ts` checks against an invented Ivy. Each test prints its answer before it judges it, so a
// red test has its answer above it; the same lines go to `.context/agenda-live-result.txt`. Where the map leaves the answer open, both answers pass.

/** As in the two other write suites: only `npm run test:live` sets it, and any other route has to fail loudly. */
if (process.env.IVY_LIVE !== "1") {
  throw new Error(
    "This is the write suite: it changes real tasks in Ivy. Run it with `npm run test:live` (which sets IVY_LIVE=1), never with `npm test`.",
  );
}

/**
 * The answers also go into a file, line by line. Vitest does not show what a passing test prints when an agent runs it,
 * and the four tasks can't be used a second time. Git ignores `.context/`.
 */
const RESULT_FILE = ".context/agenda-live-result.txt";

function say(line: string) {
  console.log(line);
  appendFileSync(RESULT_FILE, `${line}\n`);
}

mkdirSync(".context", { recursive: true });
say(`--- ${new Date().toISOString()}`);

const live = agendaLiveSteps({
  ivy: run,
  say,
  runName: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
});

/** A change can take 8 s when Ivy is closed, and a step makes up to three. */
const LIMIT = 120_000;

// Outside both groups, so it also runs after a failed test or a failed check of the four tasks.
afterAll(() => live.cleanUp(), LIMIT);

const OPEN_ANSWERS = ["recorded", "refused"];

describe("a made-up one-off task", () => {
  it(
    "E15.1: a task on a later day, --on=today -> recorded as completed today",
    async () => {
      const { answer } = await live.completeOneOffOn("a later day", "today");
      expect(answer).toBe("recorded");
    },
    LIMIT,
  );

  it(
    "E15.4: a task on a later day, --on=yesterday -> whether Ivy accepts another day than today; refused, the task is unchanged",
    async () => {
      const result = await live.completeOneOffOn("a later day", "yesterday");
      expect(OPEN_ANSWERS).toContain(result.answer);
    },
    LIMIT,
  );

  it(
    "E15.5: a task on today, --on=today -> recorded, or refused and unchanged",
    async () => {
      const { answer } = await live.completeOneOffOn("today", "today");
      expect(OPEN_ANSWERS).toContain(answer);
    },
    LIMIT,
  );

  it(
    "E15.6: a task on today, --on=yesterday -> recorded, or refused and unchanged",
    async () => {
      const { answer } = await live.completeOneOffOn("today", "yesterday");
      expect(OPEN_ANSWERS).toContain(answer);
    },
    LIMIT,
  );

  it(
    "E17.13: task move, then task complete -> both work, and the names of the fields the replies carry",
    async () => {
      const result = await live.replies();
      expect(result.movedTo).toBe(result.wanted);
      expect(result.state).toBe("completed");
    },
    LIMIT,
  );
});

describe("one date of a task that repeats every day", () => {
  beforeAll(() => live.checkRepeats(), LIMIT);

  it(
    "E18.1: today's date completed -> the other dates are unchanged",
    async () => {
      const result = await live.completeToday();
      expect(result.state).toBe("completed");
      expect(result.changedDays).toEqual([]);
    },
    LIMIT,
  );

  it(
    "E18.2: one date moved to another day -> the other dates are unchanged",
    async () => {
      const result = await live.moveDate();
      expect(result.day).toBe(result.wanted);
      expect(result.changedDays).toEqual([]);
    },
    LIMIT,
  );

  it(
    "E18.5: the moved date looked at again -> its id, rule and time, and how Ivy and the Agenda show it",
    async () => {
      const shown = await live.lookAtMovedDate();
      expect(shown.taskShow?.state).toBe("incomplete");
    },
    LIMIT,
  );

  it(
    "E18.3: one date moved to Ideas -> the other dates are unchanged",
    async () => {
      const result = await live.sendDateToIdeas();
      expect(result.day).toBeUndefined();
      expect(result.changedDays).toEqual([]);
    },
    LIMIT,
  );

  it(
    "E18.6: the date in Ideas, then planned again -> its id, rule and time both times; the other dates are unchanged",
    async () => {
      const result = await live.planDateAgain();
      expect(result.again.taskShow?.day).toBe(result.wanted);
      expect(result.changedDays).toEqual([]);
    },
    LIMIT,
  );

  it(
    "E18.4: a later date completed as today -> only that date is completed",
    async () => {
      const result = await live.completeLaterDate();
      expect(result).toMatchObject({ state: "completed", day: result.today });
      expect(result.changedDays).toEqual([]);
    },
    LIMIT,
  );
});
