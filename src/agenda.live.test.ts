import { appendFileSync, mkdirSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import { agendaLiveSteps } from "../test-fixtures/agenda-live-steps";
import { run } from "./lib/ivy";

// The live write test of the Agenda's actions: it changes `[TEST]` tasks in the REAL Ivy on this Mac. It runs only when
// Mark says so, and only by its own command; `npm run test:live` leaves it out. Spec: R3, R15, R17, R18 and R22 of
// docs/specs/agenda.examples.md.
//
//   1. Only look whether all is ready, changes nothing:   npm run test:live-agenda -- -t "E22.4"
//   2. The whole test, before Begin Day:                  npm run test:live-agenda
//   3. After Begin Day:                                   npm run test:live-agenda -- -t "E15.5|E15.6"
//
// The second one needs Mark's four daily tasks, `[TEST] Repeat 1` to `4`, and uses them up. The third one does not.
//
// What it does and what keeps every other task safe is in `test-fixtures/agenda-live-steps.ts`, which
// `src/agenda-live-steps.test.ts` checks against an invented Ivy. The steps judge what they find: when anything is not as
// expected, the step fails and no later one changes anything. The answers are printed and written to
// `.context/agenda-live-result.txt`, also those of a red test.

/** Not the switch of the two other write suites: whoever runs those must not use up the four tasks. */
if (process.env.IVY_LIVE_AGENDA !== "1") {
  throw new Error(
    "This changes real tasks in Ivy and uses up the four Mark made for it. Run it only when Mark says so, with `npm run test:live-agenda`.",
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

afterAll(() => live.cleanUp(), LIMIT);

const OPEN_ANSWERS = ["accepted", "refused"];

describe("the live write test", () => {
  // First, so that nothing at all is changed when one of the four is not as it has to be.
  it(
    "E22.4: Mark's four tasks -> each has exactly one open date on every day",
    async () => {
      await live.checkRepeats();
    },
    LIMIT,
  );

  it(
    "E15.1: a task on a later day, --on=today -> completed; on which day it is then, and where Ivy keeps today",
    async () => {
      const { answer } = await live.completeOneOffOn("a later day", "today");
      expect(answer).toBe("accepted");
    },
    LIMIT,
  );

  it(
    "E15.4: a task on a later day, --on=yesterday -> whether Ivy accepts another day than today; refused, the task is unchanged",
    async () => {
      const { answer } = await live.completeOneOffOn(
        "a later day",
        "yesterday",
      );
      expect(OPEN_ANSWERS).toContain(answer);
    },
    LIMIT,
  );

  it(
    "E15.5: a task on today, --on=today -> completed, or refused and unchanged",
    async () => {
      const { answer } = await live.completeOneOffOn("today", "today");
      expect(OPEN_ANSWERS).toContain(answer);
    },
    LIMIT,
  );

  it(
    "E15.6: a task on today, --on=yesterday -> completed, or refused and unchanged",
    async () => {
      const { answer } = await live.completeOneOffOn("today", "yesterday");
      expect(OPEN_ANSWERS).toContain(answer);
    },
    LIMIT,
  );

  it(
    "E17.13: task move, then task complete -> both work, and the names of the fields the replies carry",
    async () => {
      await live.replies();
    },
    LIMIT,
  );

  it(
    "E18.1: today's date completed -> the other dates are unchanged",
    async () => {
      await live.completeToday();
    },
    LIMIT,
  );

  it(
    "E18.2: one date moved to another day -> the other dates are unchanged",
    async () => {
      await live.moveDate();
    },
    LIMIT,
  );

  it(
    "E18.5: the moved date looked at again -> its id, rule and time, and how Ivy and the Agenda show it",
    async () => {
      await live.lookAtMovedDate();
    },
    LIMIT,
  );

  it(
    "E18.3: one date moved to Ideas -> the other dates are unchanged",
    async () => {
      await live.sendDateToIdeas();
    },
    LIMIT,
  );

  it(
    "E18.6: the date in Ideas, then planned again -> its id, rule and time both times; the other dates are unchanged",
    async () => {
      await live.planDateAgain();
    },
    LIMIT,
  );

  it(
    "E18.4: a later date completed as today -> only that date is completed",
    async () => {
      await live.completeLaterDate();
    },
    LIMIT,
  );
});
