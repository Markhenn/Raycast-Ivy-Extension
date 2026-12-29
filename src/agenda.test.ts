import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type FakeBehaviour,
  type FakeDataset,
  type FakeIvy,
  type FakeTask,
  fakeIvy as makeFakeIvy,
} from "../test-fixtures/fake-ivy";
import { type AgendaControl, agendaControl } from "./agenda-control";
import {
  type AgendaReading,
  type AgendaRun,
  type PlannedTask,
  readAgenda,
} from "./agenda-read";
import {
  type AgendaRow,
  type AgendaScreen,
  repeatAfterInWords,
  scheduleInWords,
  screenOf,
} from "./agenda-view";
import { run } from "./lib/ivy";

// Spec: docs/specs/agenda.examples.md. Every test name starts with its example ID and copies its expected values from
// there. The tests of R1 to R5 go through `readAgenda`, the others through `agendaControl` and look at what
// `agenda-view.ts` makes of it. The adapter is the real one; only the process behind it is invented.
//
// Every task, interest and date here is made up.

/** Every invented Ivy of the running test. */
const ivies: FakeIvy[] = [];

function fakeIvy(dataset: FakeDataset): FakeIvy {
  const ivy = makeFakeIvy(dataset);
  ivies.push(ivy);
  return ivy;
}

/** The real adapter with an invented Ivy behind it. Every call of this makes another `run` function. */
const connect =
  (ivy: FakeIvy): AgendaRun =>
  (call) =>
    run(call, { exec: ivy.exec });

/** Reads a dataset and expects a list. */
async function readOk(
  dataset: FakeDataset,
  behaviours: Record<string, FakeBehaviour> = {},
): Promise<AgendaReading & { calls: string[] }> {
  const ivy = fakeIvy(dataset);
  for (const [command, behaviour] of Object.entries(behaviours)) {
    ivy.on(command, behaviour);
  }
  const reading = await readAgenda(connect(ivy));
  if (reading.kind !== "ok") {
    throw new Error(`no list but "${reading.title} ${reading.detail}"`);
  }
  return { ...reading, calls: ivy.calls };
}

const titleAndDay = (reading: AgendaReading) =>
  reading.tasks.map((task) => [task.title, task.day]);

const lookOnly = (reading: AgendaReading) =>
  reading.tasks.map((task) => [task.title, task.day, task.lookOnly]);

const WEEKDAYS = "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR";
const FRIDAYS = "FREQ=WEEKLY;BYDAY=FR";
const MONTHLY = "FREQ=MONTHLY;BYMONTHDAY=1";

/** Lets go of whatever the running test still holds back. */
const releases: (() => void)[] = [];

/** For `FakeBehaviour.hold`. Let go after the test at the latest, also when it failed before it came to that. */
function holdBack(): { hold: Promise<void>; release: () => void } {
  let release = () => {};
  const hold = new Promise<void>((resolve) => (release = resolve));
  releases.push(release);
  return { hold, release };
}

/** Every Agenda the running test has opened. */
const opened: AgendaControl[] = [];

/** Opens the Agenda, as Raycast does, and keeps every screen it shows. */
function openAgenda(ivy: FakeIvy) {
  const control = agendaControl(connect(ivy));
  opened.push(control);
  const screen = () => screenOf(control.state());
  const screens: AgendaScreen[] = [screen()];
  control.subscribe(() => screens.push(screen()));
  control.start();
  return { control, screen, screens };
}

/** Lets everything else run, without the clock: `setImmediate` is never faked here. */
async function turns(count: number) {
  for (let turn = 0; turn < count; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function until(condition: () => boolean) {
  for (let turn = 0; !condition(); turn += 1) {
    if (turn === 5000) throw new Error("it never came to that");
    await turns(1);
  }
}

/** Opens the Agenda on a dataset and waits for what it shows after the first reading. */
async function firstScreen(
  dataset: FakeDataset,
  behaviours: Record<string, FakeBehaviour> = {},
) {
  const ivy = fakeIvy(dataset);
  for (const [command, behaviour] of Object.entries(behaviours)) {
    ivy.on(command, behaviour);
  }
  const agenda = openAgenda(ivy);
  await until(() => !agenda.screen().loading);
  return { ...agenda, ivy };
}

function sectionsIn(screen: AgendaScreen) {
  if (screen.kind !== "list") throw new Error(`no list but ${screen.kind}`);
  return screen.sections;
}

const rowsIn = (screen: AgendaScreen): AgendaRow[] =>
  sectionsIn(screen).flatMap((section) => section.rows);

const titlesIn = (screen: AgendaScreen) =>
  screen.kind === "list" ? rowsIn(screen).map((row) => row.title) : [];

const projectFile = (name: string) =>
  readFile(join(process.cwd(), name), "utf8");

afterEach(async () => {
  vi.useRealTimers();
  for (const control of opened) control.stop();
  // All readings share one queue, so no call of this test may still have a place in it when the next one starts.
  for (const release of releases.splice(0)) release();
  // Nor may its reading still run: the next test would get the result.
  for (const control of opened.splice(0)) {
    await until(() => !screenOf(control.state()).loading);
  }
  const used = ivies.splice(0);
  await vi.waitFor(
    () => {
      for (const ivy of used) expect(ivy.ended()).toBe(ivy.calls.length);
    },
    { interval: 1 },
  );
});

describe("R1: planned means open, on a day that has not ended", () => {
  it("E1.1: Renew the passport, open, on 2027-05-14 -> in the Agenda", async () => {
    const reading = await readOk({
      tasks: [{ title: "Renew the passport", day: "2027-05-14" }],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Renew the passport", "2027-05-14"],
    ]);
  });

  it("E1.2: Learn to juggle, open, no day -> not in the Agenda", async () => {
    const reading = await readOk({
      interests: ["Fun"],
      tasks: [{ title: "Learn to juggle", interest: "Fun" }],
    });

    expect(titleAndDay(reading)).toEqual([]);
  });

  it("E1.3: Water the plants, incomplete, on 2026-12-28 -> not in the Agenda; that day has ended", async () => {
    const reading = await readOk({
      interests: ["Home"],
      tasks: [
        { title: "Water the plants", day: "2026-12-28", interest: "Home" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([]);
  });

  it("E1.4: today is marked done and still lists Call the plumber as incomplete -> not in the Agenda", async () => {
    const reading = await readOk({
      dayState: "done",
      tasks: [
        { title: "Call the plumber", day: "2026-12-29" },
        { title: "Buy stamps", day: "2026-12-30" },
      ],
    });

    // Only today has ended: tomorrow's task stays.
    expect(titleAndDay(reading)).toEqual([["Buy stamps", "2026-12-30"]]);
  });

  it("E1.5: Call the plumber, on today, completed or canceled -> not in the Agenda", async () => {
    const reading = await readOk({
      tasks: [
        { title: "Call the plumber", day: "2026-12-29", state: "completed" },
        { title: "Call the plumber", day: "2026-12-29", state: "canceled" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([]);
  });

  it("E1.6: today is planning, or going -> Call the plumber is in the Agenda in both cases", async () => {
    for (const dayState of ["planning", "going"]) {
      const reading = await readOk({
        dayState,
        tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
      });

      expect(titleAndDay(reading), dayState).toEqual([
        ["Call the plumber", "2026-12-29"],
      ]);
    }
  });

  it("E1.7: today is marked done and still lists Call the plumber, planned for 2026-12-30 by now -> in the Agenda, on 2026-12-30", async () => {
    const reading = await readOk({
      dayState: "done",
      interests: ["Home"],
      tasks: [
        {
          title: "Call the plumber",
          day: "2026-12-30",
          stillListedOn: "2026-12-29",
        },
        // Planned for a day nobody asks for: only the index and the searches know the new one.
        {
          title: "Renew the passport",
          day: "2027-05-14",
          stillListedOn: "2026-12-29",
          interest: "Home",
        },
      ],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Call the plumber", "2026-12-30"],
      ["Renew the passport", "2027-05-14"],
    ]);
  });
});

describe("R2: where the tasks come from", () => {
  it("E2.1: Renew the passport, no interest, on 2044-05-14 -> found, through a search for r", async () => {
    const reading = await readOk(
      { tasks: [{ title: "Renew the passport", day: "2044-05-14" }] },
      // Its other words begin with t and p. Without those answers only the search for r is left.
      {
        "task search t": { edit: (data) => (data.results = []) },
        "task search p": { edit: (data) => (data.results = []) },
      },
    );

    expect(titleAndDay(reading)).toEqual([
      ["Renew the passport", "2044-05-14"],
    ]);
  });

  it("E2.2: Review the budget, in the index, in the search for b and in day show 2027-01-01 -> one row", async () => {
    const reading = await readOk({
      interests: ["Money"],
      tasks: [
        { title: "Review the budget", day: "2027-01-01", interest: "Money" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([["Review the budget", "2027-01-01"]]);
  });

  it("E2.3: today is 2026-12-29 -> status, changes, index, 36 searches, then day show for 2026-12-29 up to and including 2027-01-05", async () => {
    const reading = await readOk({
      tasks: [
        {
          title: "Clean the filter",
          day: "2026-12-29",
          repeat: "FREQ=WEEKLY;BYDAY=TU",
          state: "completed",
        },
        {
          title: "Clean the filter",
          day: "2027-01-05",
          repeat: "FREQ=WEEKLY;BYDAY=TU",
          calculated: true,
        },
      ],
    });

    expect(reading.calls).toEqual([
      "status",
      "changes",
      "interest list --with-tasks",
      ..."abcdefghijklmnopqrstuvwxyz0123456789"
        .split("")
        .map((character) => `task search ${character}`),
      "day show 2026-12-29",
      "day show 2026-12-30",
      "day show 2026-12-31",
      "day show 2027-01-01",
      "day show 2027-01-02",
      "day show 2027-01-03",
      "day show 2027-01-04",
      "day show 2027-01-05",
    ]);
    expect(reading.token).toBe("token-1");
    // A weekly task just completed on its day still shows its next date.
    expect(titleAndDay(reading)).toEqual([["Clean the filter", "2027-01-05"]]);
  });

  it("E2.4: 01:00 on 30 Dec on the Mac, Ivy's days start at 04:00 -> today is what status says, 2026-12-29", async () => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date(2026, 11, 30, 1, 0),
    });

    const reading = await readOk({
      today: "2026-12-29",
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });

    expect(reading.today).toBe("2026-12-29");
    expect(reading.calls).toContain("day show 2026-12-29");
    expect(reading.calls).not.toContain("day show 2027-01-06");
    expect(titleAndDay(reading)).toEqual([["Call the plumber", "2026-12-29"]]);
  });

  it("E2.5: Ölwechsel buchen, no interest, on 2027-06-10 -> found; a search for o answers with Ö titles too", async () => {
    const reading = await readOk(
      { tasks: [{ title: "Ölwechsel buchen", day: "2027-06-10" }] },
      { "task search b": { edit: (data) => (data.results = []) } },
    );

    expect(titleAndDay(reading)).toEqual([["Ölwechsel buchen", "2027-06-10"]]);
  });

  it("E2.6: a search returns finished tasks beside open ones -> the finished ones are dropped", async () => {
    const reading = await readOk({
      tasks: [
        { title: "Renew the passport", day: "2027-05-14" },
        { title: "Renew the lease", day: "2027-05-15", state: "completed" },
        { title: "Renew the domain", day: "2027-05-16", state: "canceled" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Renew the passport", "2027-05-14"],
    ]);
  });

  it("E2.7: the same id with two days, moved while reading -> the day show answer wins, then the index, then search", async () => {
    // In the index on 31 Dec, moved before the days are asked for.
    const budget = {
      title: "Review the budget",
      day: "2026-12-31",
      interest: "Money",
    };
    // In the index on 14 May, moved before the searches are asked for.
    const passport = {
      title: "Renew the passport",
      day: "2027-05-14",
      interest: "Money",
    };
    // On two of the days asked for: listed on 30 Dec, then moved to 2 Jan.
    const stamps = { title: "Buy stamps", day: "2026-12-30" };

    const reading = await readOk(
      { interests: ["Money"], tasks: [budget, passport, stamps] },
      {
        "interest list --with-tasks": {
          after: () => (passport.day = "2027-06-10"),
        },
        "task search 9": { after: () => (budget.day = "2027-01-02") },
        "day show 2026-12-30": { after: () => (stamps.day = "2027-01-02") },
      },
    );

    expect(titleAndDay(reading)).toEqual([
      ["Buy stamps", "2026-12-30"],
      ["Review the budget", "2027-01-02"],
      ["Renew the passport", "2027-05-14"],
    ]);
  });

  it("E2.7: completed as today while reading, the index still had it open on 2027-05-14 -> the completed copy wins", async () => {
    // Also when today has ended since: only what an ended day lists as open is out of date.
    for (const dayState of ["going", "done"]) {
      const passport: FakeTask = {
        title: "Renew the passport",
        day: "2027-05-14",
        interest: "Money",
      };
      const reading = await readOk(
        { dayState, interests: ["Money"], tasks: [passport] },
        {
          "task search 9": {
            after: () => {
              passport.day = "2026-12-29";
              passport.state = "completed";
            },
          },
        },
      );

      expect(titleAndDay(reading), dayState).toEqual([]);
    }
  });

  it("E2.8: reading runs at most 8 calls at a time", async () => {
    const ivy = fakeIvy({});

    await readAgenda(connect(ivy));

    expect(ivy.calls).toHaveLength(47);
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: Try Again, through another run, while 7 calls of the failed reading still run -> still at most 8 at a time", async () => {
    const ivy = fakeIvy({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });
    const { hold, release } = holdBack();
    ivy.on("task search q", { timeOut: true });
    for (const character of "rstuvwx") {
      ivy.on(`task search ${character}`, { hold });
    }
    const first = await readAgenda(connect(ivy));
    expect(first.kind).toBe("unreadable");
    expect(ivy.calls.length - ivy.ended()).toBe(7);

    ivy.on("task search q", {});
    const second = readAgenda(connect(ivy));
    // Far enough into the second reading that a queue of its own would show.
    await vi.waitFor(() => expect(ivy.ended()).toBeGreaterThan(25));
    release();

    expect((await second).kind).toBe("ok");
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: Try Again pressed twice -> one reading, 47 calls", async () => {
    const ivy = fakeIvy({});
    const agendaRun = connect(ivy);

    await Promise.all([readAgenda(agendaRun), readAgenda(agendaRun)]);
    expect(ivy.calls).toHaveLength(47);

    // Once it has ended, asking again reads again.
    await readAgenda(agendaRun);
    expect(ivy.calls).toHaveLength(94);
  });

  it("E2.8: two readings at once through two different run functions -> one reading, 47 calls, at most 8 at a time", async () => {
    const ivy = fakeIvy({});

    await Promise.all([readAgenda(connect(ivy)), readAgenda(connect(ivy))]);

    expect(ivy.calls).toHaveLength(47);
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.9: today is marked done right after status has answered -> Call the plumber, on today, is not in the list", async () => {
    const dataset: FakeDataset = {
      dayState: "going",
      tasks: [
        { title: "Call the plumber", day: "2026-12-29" },
        { title: "Buy stamps", day: "2026-12-30" },
      ],
    };

    const reading = await readOk(dataset, {
      status: { after: () => (dataset.dayState = "done") },
    });

    expect(titleAndDay(reading)).toEqual([["Buy stamps", "2026-12-30"]]);
  });
});

describe("R3: one row per repeating task", () => {
  it("E3.1: Water the plants, every weekday, on five of the next days -> one row, on 2026-12-29", async () => {
    const days = [
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-04",
    ];
    const reading = await readOk({
      tasks: days.map((day) => ({
        title: "Water the plants",
        day,
        repeat: WEEKDAYS,
        calculated: day !== "2026-12-29",
      })),
    });

    expect(titleAndDay(reading)).toEqual([["Water the plants", "2026-12-29"]]);
  });

  it("E3.1: Water the plants on two days beyond those asked for, the later one first in Ivy's answers -> the earliest date, and the list in date order", async () => {
    const plants = { title: "Water the plants", repeat: WEEKDAYS };
    const reading = await readOk({
      tasks: [
        { ...plants, day: "2027-04-01" },
        { ...plants, day: "2027-03-01" },
        { title: "Renew the passport", day: "2027-02-01" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Renew the passport", "2027-02-01"],
      ["Water the plants", "2027-03-01"],
    ]);
  });

  it("E3.2: Stretch every Friday in Health and in Garden -> two rows; the interest differs", async () => {
    const reading = await readOk({
      interests: ["Health", "Garden"],
      tasks: ["Health", "Garden"].map((interest) => ({
        title: "Stretch",
        day: "2027-01-01",
        repeat: FRIDAYS,
        interest,
      })),
    });

    expect(reading.tasks.map((task) => task.interest?.title)).toEqual([
      "Health",
      "Garden",
    ]);
  });

  it("E3.2: Stretch four times in Health, each with another repeat rule -> four rows; the rule differs", async () => {
    const rules = [
      { repeat: FRIDAYS },
      { repeat: "FREQ=MONTHLY;BYMONTHDAY=8" },
      { repeatAfter: "3w" },
      { repeatAfter: "2w" },
    ];
    const reading = await readOk({
      interests: ["Health"],
      tasks: rules.map((rule) => ({
        title: "Stretch",
        day: "2027-01-08",
        interest: "Health",
        ...rule,
      })),
    });

    expect(
      reading.tasks.map(({ repeat, repeatAfter }) => repeat ?? repeatAfter),
    ).toEqual([FRIDAYS, "FREQ=MONTHLY;BYMONTHDAY=8", "3w", "2w"]);
  });

  it("E3.6: Stretch every Friday in two interests that are both called Health -> two rows; they are two interests", async () => {
    const reading = await readOk({
      interests: ["Health", "Health"],
      tasks: [0, 1].map((interest) => ({
        title: "Stretch",
        day: "2027-01-01",
        repeat: FRIDAYS,
        interest,
      })),
    });

    expect(titleAndDay(reading)).toEqual([
      ["Stretch", "2027-01-01"],
      ["Stretch", "2027-01-01"],
    ]);
  });

  it("E3.3: Pay the rent, calculated for 2027-01-01 and stored for 2027-02-01 -> one row, on 2027-01-01, even though it is look-only", async () => {
    const reading = await readOk({
      interests: ["Money"],
      tasks: [
        {
          title: "Pay the rent",
          day: "2027-02-01",
          repeat: MONTHLY,
          interest: "Money",
        },
        {
          title: "Pay the rent",
          day: "2027-01-01",
          repeat: MONTHLY,
          interest: "Money",
          calculated: true,
        },
      ],
    });

    expect(lookOnly(reading)).toEqual([["Pay the rent", "2027-01-01", true]]);
  });

  it("E3.4: Call the plumber twice on 2026-12-30, neither repeating -> two rows", async () => {
    const reading = await readOk({
      tasks: [
        { title: "Call the plumber", day: "2026-12-30" },
        { title: "Call the plumber", day: "2026-12-30" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Call the plumber", "2026-12-30"],
      ["Call the plumber", "2026-12-30"],
    ]);
  });

  it("E3.5: Descale the kettle, repeatAfter 3w, on 2027-01-08 -> one row on that day", async () => {
    const reading = await readOk({
      tasks: [
        {
          title: "Descale the kettle",
          day: "2027-01-08",
          repeatAfter: "3w",
        },
        {
          title: "Descale the kettle",
          day: "2027-01-29",
          repeatAfter: "3w",
        },
      ],
    });

    expect(
      reading.tasks.map((task) => [task.title, task.day, task.repeatAfter]),
    ).toEqual([["Descale the kettle", "2027-01-08", "3w"]]);
  });
});

describe("R4: which rows are look-only", () => {
  it("E4.1: Stretch, every Friday, calculated for 2027-01-01 -> look-only", async () => {
    const reading = await readOk({
      tasks: [
        {
          title: "Stretch",
          day: "2027-01-01",
          repeat: FRIDAYS,
          calculated: true,
        },
      ],
    });

    expect(lookOnly(reading)).toEqual([["Stretch", "2027-01-01", true]]);
  });

  it("E4.1: Water the plants, calculated for 2026-12-31, the day after tomorrow -> look-only; the first day that can be", async () => {
    const reading = await readOk({
      tasks: [
        {
          title: "Water the plants",
          day: "2026-12-31",
          repeat: WEEKDAYS,
          calculated: true,
        },
      ],
    });

    expect(lookOnly(reading)).toEqual([
      ["Water the plants", "2026-12-31", true],
    ]);
  });

  it("E4.2: Water the plants, calculated for 2026-12-29 or 2026-12-30 -> not look-only", async () => {
    for (const day of ["2026-12-29", "2026-12-30"]) {
      const reading = await readOk({
        tasks: [
          {
            title: "Water the plants",
            day,
            repeat: WEEKDAYS,
            calculated: true,
          },
        ],
      });

      expect(lookOnly(reading)).toEqual([["Water the plants", day, false]]);
    }
  });

  it("E4.3: Review the budget, monthly, stored for 2027-01-01 in the index -> not look-only", async () => {
    const reading = await readOk(
      {
        interests: ["Money"],
        tasks: [
          {
            title: "Review the budget",
            day: "2027-01-01",
            repeat: MONTHLY,
            interest: "Money",
          },
        ],
      },
      // Only the index is left to know its id.
      Object.fromEntries(
        [..."rtb"].map((character) => [
          `task search ${character}`,
          { edit: (data) => (data.results = []) },
        ]),
      ),
    );

    expect(lookOnly(reading)).toEqual([
      ["Review the budget", "2027-01-01", false],
    ]);
  });

  it("E4.3: Review the budget, monthly, stored for 2027-01-01, no interest, so only a search knows it -> not look-only", async () => {
    const reading = await readOk({
      tasks: [
        { title: "Review the budget", day: "2027-01-01", repeat: MONTHLY },
      ],
    });

    expect(lookOnly(reading)).toEqual([
      ["Review the budget", "2027-01-01", false],
    ]);
  });

  it("E4.4: ✈️, not repeating, no interest, on 2027-01-02, found only by day show -> not look-only", async () => {
    const reading = await readOk({
      tasks: [{ title: "✈️", day: "2027-01-02" }],
    });

    expect(lookOnly(reading)).toEqual([["✈️", "2027-01-02", false]]);
  });
});

describe("R5: all or nothing", () => {
  const timedOut = {
    kind: "unreadable",
    title: "Ivy did not answer in time.",
    detail: "The command was still running when its time ran out.",
  };

  it("E5.1: 46 calls succeed and the search for q times out -> the result is that failure, with no tasks in it", async () => {
    const ivy = fakeIvy({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });
    const { hold, release: giveUp } = holdBack();
    ivy.on("task search q", { hold, timeOut: true });

    const reading = readAgenda(connect(ivy));
    await vi.waitFor(() => expect(ivy.ended()).toBe(46));
    giveUp();

    expect(await reading).toEqual(timedOut);
  });

  it("E5.1: the search for q fails while calls are waiting -> no new call starts after it", async () => {
    const ivy = fakeIvy({});
    ivy.on("task search q", { timeOut: true });

    const failure = await readAgenda(connect(ivy));
    const started = ivy.calls.length;
    await vi.waitFor(() => expect(ivy.ended()).toBe(started));

    expect(failure).toEqual(timedOut);
    expect(ivy.calls).toHaveLength(started);
    // p to w ran together. Only p, which ended first, still passed its place on, to x.
    expect(ivy.calls.at(-1)).toBe("task search x");
  });

  it("E5.2: Command-Line Access is off -> status says so and no other call is made", async () => {
    const ivy = fakeIvy({ access: "off" });

    const failure = await readAgenda(connect(ivy));

    expect(failure.kind).toBe("access-off");
    expect(ivy.calls).toEqual(["status"]);
  });

  // One task that is in every kind of reply, and one finished one. Each case spoils one field of one reply.
  const spoiled: FakeDataset = {
    interests: ["Money"],
    tasks: [
      { title: "Review the budget", day: "2027-01-01", interest: "Money" },
      { title: "Learn to juggle", interest: "Money" },
      { title: "Quiet the door", day: "2027-03-01", state: "completed" },
    ],
  };
  const INDEX = "interest list --with-tasks";
  const cases: [string, string, FakeBehaviour["edit"]][] = [
    ["status, no today", "status", (d) => delete d.today],
    ["status, no such day", "status", (d) => (d.today = "2026-02-30")],
    ["changes, no token", "changes", (d) => delete d.token],
    ["changes, empty token", "changes", (d) => (d.token = "")],
    ["changes, token is a number", "changes", (d) => (d.token = 7)],
    ["index, no list", INDEX, (d) => delete d.interests],
    ["index, no tasks", INDEX, (d) => delete d.interests[0].tasks],
    ["index, no ideas", INDEX, (d) => delete d.interests[0].ideas],
    ["index, no id", INDEX, (d) => delete d.interests[0].tasks[0].id],
    ["index, no title", INDEX, (d) => delete d.interests[0].tasks[0].title],
    ["index, no state", INDEX, (d) => delete d.interests[0].tasks[0].state],
    ["index, no day", INDEX, (d) => delete d.interests[0].tasks[0].day],
    ["index, idea, no id", INDEX, (d) => delete d.interests[0].ideas[0].id],
    ["search, no list", "task search r", (d) => delete d.results],
    ["search, no id", "task search r", (d) => delete d.results[0].id],
    ["search, cut-off id", "task search r", (d) => (d.results[0].id = "b0000")],
    ["search, no title", "task search r", (d) => delete d.results[0].title],
    ["search, no state", "task search r", (d) => delete d.results[0].state],
    ["search, new state", "task search r", (d) => (d.results[0].state = "x")],
    ["search, bad day", "task search r", (d) => (d.results[0].day = "Friday")],
    ["search, finished", "task search q", (d) => delete d.results[0].title],
    ["search, not a task", "task search r", (d) => (d.results[0] = null)],
    ["day, no list", "day show 2027-01-01", (d) => delete d.items],
    ["day, other day", "day show 2027-01-01", (d) => (d.day = "2027-01-02")],
    ["today, no state", "day show 2026-12-29", (d) => delete d.state],
    ["today, new state", "day show 2026-12-29", (d) => (d.state = "paused")],
    ["day, no id", "day show 2027-01-01", (d) => delete d.items[0].id],
    ["day, no title", "day show 2027-01-01", (d) => delete d.items[0].title],
    ["day, no state", "day show 2027-01-01", (d) => delete d.items[0].state],
    ["day, item's day", "day show 2027-01-01", (d) => (d.items[0].day = 7)],
    ...["supertask", "notes", "time", "repeat", "repeatAfter", "interest"].map(
      (field): (typeof cases)[number] => [
        `search, ${field} is a number`,
        "task search r",
        (d) => (d.results[0][field] = 7),
      ],
    ),
    [
      "search, interest without an id",
      "task search r",
      (d) => delete d.results[0].interest.id,
    ],
    [
      "search, interest without a title",
      "task search r",
      (d) => delete d.results[0].interest.title,
    ],
  ];

  it.each(cases)("E5.3: %s -> the call counts as failed", async (...each) => {
    const [, command, edit] = each;
    const ivy = fakeIvy(spoiled);
    ivy.on(command, { edit });

    const failure = await readAgenda(connect(ivy));

    expect(failure).toMatchObject({
      kind: "unreadable",
      title: "Ivy's reply could not be read.",
    });
    // It names the call and the field, never what a task says.
    const words = JSON.stringify(failure);
    expect(words).toContain(command.replace(" --with-tasks", ""));
    expect(words).not.toMatch(/budget|juggle|door|Money/);
  });

  it("E5.3: a task that was not checked -> does not compile as a PlannedTask", () => {
    // `npm run typecheck` fails here when a PlannedTask can be made outside parseItem.
    // @ts-expect-error the mark of a checked item is missing, and no other file can name it
    const forged: PlannedTask = {
      id: "01a2b3c4",
      title: "Call the plumber",
      state: "incomplete",
      supertask: false,
      day: "2026-12-29",
      lookOnly: false,
    };

    expect(Object.getOwnPropertySymbols(forged)).toEqual([]);
  });

  it.each(["2026-12-28", "2026-12-30", undefined])(
    "E5.8: day show 2026-12-29 is answered with the day %s -> the call counts as failed",
    async (day) => {
      const ivy = fakeIvy(spoiled);
      ivy.on("day show 2026-12-29", { edit: (data) => (data.day = day) });

      const failure = await readAgenda(connect(ivy));

      expect(failure).toMatchObject({
        kind: "unreadable",
        detail:
          'Ivy answered "day show 2026-12-29", but without a readable day.',
      });
    },
  );

  it("E5.4: no interests at all, interests: [] -> not a failure", async () => {
    const reading = await readOk({
      interests: [],
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });

    expect(titleAndDay(reading)).toEqual([["Call the plumber", "2026-12-29"]]);
  });

  it("E5.5: every reply carries overdue-days-pending -> not a failure and not shown; any other note comes once, in Ivy's words", async () => {
    const other = {
      code: "calendar-not-authorized",
      message: "Calendar events are left out.",
    };

    const reading = await readOk({
      notes: [
        { code: "overdue-days-pending", message: "Some days are pending." },
        other,
      ],
    });

    expect(reading.notes).toEqual([other]);
  });

  it.each([
    "status",
    "changes",
    "interest list --with-tasks",
    "task search q",
    "day show 2026-12-29",
    "day show 2027-01-02",
  ])(
    "E5.7: only the reply to %s carries a note -> it comes with the list",
    async (command) => {
      const note = {
        code: "calendar-not-authorized",
        message: "Calendar events are left out.",
      };

      const reading = await readOk({}, { [command]: { notes: [note] } });

      expect(reading.notes).toEqual([note]);
    },
  );
});

describe("R7: sections", () => {
  it("E7.1: tasks on 2026-12-29, 2026-12-30 and 2027-05-14 only -> three sections in that order", async () => {
    const { screen } = await firstScreen({
      tasks: [
        { title: "Renew the passport", day: "2027-05-14" },
        { title: "Buy stamps", day: "2026-12-30" },
        { title: "Call the plumber", day: "2026-12-29" },
        { title: "Feed the cat", day: "2026-12-29" },
      ],
    });

    expect(
      sectionsIn(screen()).map(({ day, rows }) => [
        day,
        rows.map((row) => row.title),
      ]),
    ).toEqual([
      ["2026-12-29", ["Call the plumber", "Feed the cat"]],
      ["2026-12-30", ["Buy stamps"]],
      ["2027-05-14", ["Renew the passport"]],
    ]);
  });

  async function headings(today: string, days: string[]) {
    const { screen } = await firstScreen({
      today,
      tasks: days.map((day) => ({ title: "Call the plumber", day })),
    });
    return sectionsIn(screen()).map((section) => section.heading);
  }

  it("E7.2: headings -> Today · Tue 29 Dec, Tomorrow · Wed 30 Dec, Thu 31 Dec, Fri 14 May 2027", async () => {
    expect(
      await headings("2026-12-29", [
        "2026-12-29",
        "2026-12-30",
        "2026-12-31",
        "2027-05-14",
      ]),
    ).toEqual([
      "Today · Tue 29 Dec",
      "Tomorrow · Wed 30 Dec",
      "Thu 31 Dec",
      "Fri 14 May 2027",
    ]);
  });

  it("E7.2: today is the last day of the year -> tomorrow's heading has the year", async () => {
    expect(await headings("2026-12-31", ["2027-01-01"])).toEqual([
      "Tomorrow · Fri 1 Jan 2027",
    ]);
  });

  it("E7.2: every month and every weekday -> its own short name", async () => {
    const days = Array.from(
      { length: 12 },
      (_, month) => `2027-${String(month + 1).padStart(2, "0")}-03`,
    );
    const name = (day: string, part: Intl.DateTimeFormatOptions) =>
      new Date(day).toLocaleDateString("en-US", { ...part, timeZone: "UTC" });

    expect(await headings("2027-01-01", days)).toEqual(
      days.map(
        (day) =>
          `${name(day, { weekday: "short" })} 3 ${name(day, { month: "short" })}`,
      ),
    );
  });

  it("E7.3: rows on a day day show was asked for -> Ivy's own order; on a later day -> by title", async () => {
    // A search for a finds the first one before a search for b finds the second.
    const titles = ["Zip up the attic", "Paint", "Ölwechsel buchen", "buy ink"];
    const { screen } = await firstScreen({
      tasks: ["2027-01-05", "2027-01-06"].flatMap((day) =>
        titles.map((title) => ({ title, day })),
      ),
    });

    expect(
      sectionsIn(screen()).map((section) =>
        section.rows.map((row) => row.title),
      ),
    ).toEqual([
      titles,
      ["buy ink", "Ölwechsel buchen", "Paint", "Zip up the attic"],
    ]);
  });
});

describe("R8: a row", () => {
  async function onlyRow(task: FakeTask) {
    const { screen } = await firstScreen({
      interests: ["Money", "Home"],
      tasks: [task],
    });
    const rows = rowsIn(screen());
    expect(rows).toHaveLength(1);
    return rows[0];
  }

  it("E8.1: Review the budget, monthly on the 1st, has notes, interest Money, no time -> title, repeat mark with Monthly on the 1st, notes icon, Money", async () => {
    const row = await onlyRow({
      title: "Review the budget",
      day: "2027-01-01",
      repeat: MONTHLY,
      notes: "Made up.",
      interest: "Money",
    });

    expect(row.title).toBe("Review the budget");
    expect(row.marks).toEqual([
      { kind: "repeat", text: "Monthly on the 1st" },
      { kind: "notes" },
      { kind: "interest", text: "Money" },
    ]);
  });

  it("E8.2: Call the plumber, time 14:00, interest Home, nothing else -> title, 14:00, Home", async () => {
    const row = await onlyRow({
      title: "Call the plumber",
      day: "2026-12-29",
      time: "14:00",
      interest: "Home",
    });

    expect(row.title).toBe("Call the plumber");
    expect(row.marks).toEqual([
      { kind: "time", text: "14:00" },
      { kind: "interest", text: "Home" },
    ]);
  });

  it("E8.3: Renew the passport, supertask, no interest -> star and title", async () => {
    const row = await onlyRow({
      title: "Renew the passport",
      day: "2027-05-14",
      supertask: true,
    });

    expect(row.title).toBe("Renew the passport");
    expect(row.marks).toEqual([{ kind: "supertask" }]);
  });

  it("E8.1: a row that has everything -> star, repeat mark, time, notes icon, interest, in that order", async () => {
    const row = await onlyRow({
      title: "Review the budget",
      day: "2026-12-30",
      supertask: true,
      repeatAfter: "3w",
      time: "09:30",
      notes: "Made up.",
      interest: "Money",
    });

    expect(row.marks).toEqual([
      { kind: "supertask" },
      { kind: "repeat", text: "3 weeks after completion" },
      { kind: "time", text: "09:30" },
      { kind: "notes" },
      { kind: "interest", text: "Money" },
    ]);
  });

  it("E8.4: a look-only row -> looks like any other row", async () => {
    const stretch = { title: "Stretch", day: "2027-01-01", repeat: FRIDAYS };
    const lookOnlyRow = await onlyRow({ ...stretch, calculated: true });
    const otherRow = await onlyRow(stretch);

    expect(lookOnlyRow).toEqual(otherRow);
  });
});

describe("R9: the repeat rule in words", () => {
  const inWords = (rules: Record<string, string>) =>
    Object.fromEntries(
      Object.keys(rules).map((rule) => [rule, scheduleInWords(rule)]),
    );

  it("E9.1: weekly and daily rules -> Every weekday, Every Friday, Every Monday, Wednesday, Every day", () => {
    const rules = {
      [WEEKDAYS]: "Every weekday",
      [FRIDAYS]: "Every Friday",
      "FREQ=WEEKLY;BYDAY=MO,WE": "Every Monday, Wednesday",
      "FREQ=WEEKLY;BYDAY=SU,TU,TH,SA":
        "Every Tuesday, Thursday, Saturday, Sunday",
      "FREQ=DAILY": "Every day",
    };

    expect(inWords(rules)).toEqual(rules);
  });

  it("E9.2: monthly rules -> Monthly on the 1st, on the last Saturday, on the first Sunday", () => {
    const rules = {
      [MONTHLY]: "Monthly on the 1st",
      "FREQ=MONTHLY;BYDAY=-1SA": "Monthly on the last Saturday",
      "FREQ=MONTHLY;BYDAY=1SU": "Monthly on the first Sunday",
      "FREQ=MONTHLY;BYDAY=2TU": "Monthly on the second Tuesday",
      "FREQ=MONTHLY;BYDAY=3WE": "Monthly on the third Wednesday",
      "FREQ=MONTHLY;BYDAY=4TH": "Monthly on the fourth Thursday",
      "FREQ=MONTHLY;BYDAY=5FR": "Monthly on the fifth Friday",
      "FREQ=MONTHLY;BYMONTHDAY=2": "Monthly on the 2nd",
      "FREQ=MONTHLY;BYMONTHDAY=3": "Monthly on the 3rd",
      "FREQ=MONTHLY;BYMONTHDAY=4": "Monthly on the 4th",
      "FREQ=MONTHLY;BYMONTHDAY=11": "Monthly on the 11th",
      "FREQ=MONTHLY;BYMONTHDAY=12": "Monthly on the 12th",
      "FREQ=MONTHLY;BYMONTHDAY=13": "Monthly on the 13th",
      "FREQ=MONTHLY;BYMONTHDAY=20": "Monthly on the 20th",
      "FREQ=MONTHLY;BYMONTHDAY=31": "Monthly on the 31st",
      "FREQ=MONTHLY;BYMONTHDAY=1,15": "Monthly on the 1st, 15th",
      "FREQ=MONTHLY;BYMONTHDAY=-1": "Monthly on the last day",
    };

    expect(inWords(rules)).toEqual(rules);
  });

  it("E9.3: rules with an interval -> Every 2 weeks on Monday, Every 3 months on the first Sunday", () => {
    const rules = {
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO": "Every 2 weeks on Monday",
      "FREQ=MONTHLY;INTERVAL=3;BYDAY=1SU": "Every 3 months on the first Sunday",
      "FREQ=DAILY;INTERVAL=10": "Every 10 days",
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR":
        "Every 2 weeks on Monday, Tuesday, Wednesday, Thursday, Friday",
      "FREQ=WEEKLY;INTERVAL=1;BYDAY=FR": "Every Friday",
    };

    expect(inWords(rules)).toEqual(rules);
  });

  it("E9.4: repeatAfter 3w -> 3 weeks after completion", () => {
    expect(["3w", "1w", "10d", "1m"].map(repeatAfterInWords)).toEqual([
      "3 weeks after completion",
      "1 week after completion",
      "10 days after completion",
      "1 month after completion",
    ]);
  });

  it("E9.5: a rule this extension does not know -> Repeats, never the raw rule", () => {
    const unknown = [
      "",
      "every Friday",
      "FREQ=YEARLY",
      "FREQ=WEEKLY",
      "FREQ=MONTHLY",
      "BYDAY=FR",
      "freq=daily",
      "FREQ=DAILY;",
      "FREQ=DAILY;INTERVAL=0",
      "FREQ=DAILY;INTERVAL=two",
      "FREQ=DAILY;INTERVAL=",
      "FREQ=DAILY;BYDAY=MO",
      "FREQ=DAILY;BYMONTHDAY=1",
      "FREQ=DAILY=WEEKLY",
      "FREQ=WEEKLY;BYDAY=FR;COUNT=3",
      "FREQ=WEEKLY;BYDAY=FR;BYDAY=MO",
      "FREQ=WEEKLY;BYDAY=FR;BYMONTHDAY=13",
      "FREQ=WEEKLY;BYDAY=1FR",
      "FREQ=WEEKLY;BYDAY=FR,XX",
      "FREQ=MONTHLY;BYDAY=SU",
      "FREQ=MONTHLY;BYDAY=6SU",
      "FREQ=MONTHLY;BYDAY=1SU,XX",
      "FREQ=MONTHLY;BYDAY=1SU;BYMONTHDAY=1",
      "FREQ=MONTHLY;BYMONTHDAY=0",
      "FREQ=MONTHLY;BYMONTHDAY=32",
      "FREQ=MONTHLY;BYMONTHDAY=-2",
    ];
    expect(
      unknown.filter((rule) => scheduleInWords(rule) !== "Repeats"),
    ).toEqual([]);

    const unknownAfter = ["", "w", "3", "0w", "3y", "3 w", "-1w", "3w2d"];
    expect(
      unknownAfter.filter((after) => repeatAfterInWords(after) !== "Repeats"),
    ).toEqual([]);
  });

  it("E9.5: a task with such a rule -> in the list with Repeats, never a failure", async () => {
    const { screen } = await firstScreen({
      tasks: [
        { title: "Stretch", day: "2026-12-29", repeat: "FREQ=HOURLY" },
        { title: "Descale the kettle", day: "2026-12-29", repeatAfter: "3h" },
      ],
    });

    expect(rowsIn(screen()).map((row) => row.marks)).toEqual([
      [{ kind: "repeat", text: "Repeats" }],
      [{ kind: "repeat", text: "Repeats" }],
    ]);
  });

  it("E9.6: FREQ=WEEKLY;BYDAY=FR;UNTIL=20270226 -> Every Friday; the end date is not shown", () => {
    expect(scheduleInWords("FREQ=WEEKLY;BYDAY=FR;UNTIL=20270226")).toBe(
      "Every Friday",
    );
  });
});

// Raycast does the filtering, over the title and the keywords. These hold our part: what it is given to search.
describe("R10: filtering", () => {
  const open = () =>
    firstScreen({
      interests: ["Money", "Side Projects"],
      tasks: [
        {
          title: "Review the budget",
          day: "2026-12-29",
          interest: "Money",
          notes: "Ask about the umbrella.",
        },
        {
          title: "Paint the shed",
          day: "2027-05-14",
          interest: "Side Projects",
        },
        { title: "Buy stamps", day: "2027-05-14" },
      ],
    });

  it("E10.1: typing budget -> Review the budget; the row's title is the task's, and Raycast filters", async () => {
    const { screen } = await open();

    expect(titlesIn(screen())).toContain("Review the budget");
    // With one of these, Raycast stops filtering by itself.
    const command = await projectFile("src/agenda.tsx");
    expect(command).not.toContain("onSearchTextChange");
    expect(command).not.toContain("filtering={false}");
    expect(command).toContain("title={row.title}");
  });

  it("E10.2: typing money -> the interest and each of its words are the row's keywords", async () => {
    const { screen } = await open();

    expect(rowsIn(screen()).map((row) => [row.title, row.keywords])).toEqual([
      ["Review the budget", ["Money"]],
      ["Buy stamps", []],
      ["Paint the shed", ["Side Projects", "Side", "Projects"]],
    ]);
    expect(await projectFile("src/agenda.tsx")).toContain(
      "keywords={row.keywords}",
    );
  });

  it("E10.3: a word that is only in a task's notes -> nowhere in what is searched or drawn", async () => {
    const { screen } = await open();

    expect(JSON.stringify(screen())).not.toContain("umbrella");
  });

  it("E10.4: a word nothing matches -> Raycast's own No Results; with tasks there is no Nothing planned to draw", async () => {
    const { screen } = await open();

    expect(screen().kind).toBe("list");
    expect(JSON.stringify(screen())).not.toContain("Nothing planned");
  });

  it("E10.5: matches on 2026-12-29 and 2027-05-14 -> both sections in date order; Raycast is told to keep it", async () => {
    const { screen } = await open();

    expect(sectionsIn(screen()).map((section) => section.day)).toEqual([
      "2026-12-29",
      "2027-05-14",
    ]);
    expect(await projectFile("src/agenda.tsx")).toContain(
      "filtering={{ keepSectionOrder: true }}",
    );
  });
});

describe("R11: loading, empty and failed", () => {
  const plumber = { title: "Call the plumber", day: "2026-12-29" };

  it("E11.1: opening the command -> loading bar and no rows until all of it has arrived", async () => {
    const ivy = fakeIvy({ tasks: [plumber] });
    const { hold, release } = holdBack();
    ivy.on("day show 2027-01-05", { hold });
    const { screen, screens } = openAgenda(ivy);

    await until(() => ivy.ended() === 46);
    await turns(20);
    expect(screen()).toEqual({ kind: "reading", loading: true });
    release();
    await until(() => !screen().loading);

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    // Nothing else was shown on the way.
    expect([...new Set(screens.map((each) => each.kind))]).toEqual([
      "reading",
      "list",
    ]);
  });

  it("E11.2: Command-Line Access off -> a screen that says where to turn it on; once it is on, Try Again shows the list", async () => {
    const dataset: FakeDataset = { access: "off", tasks: [plumber] };
    const { control, screen, screens } = await firstScreen(dataset);

    expect(screen()).toMatchObject({
      kind: "failed",
      title: "Turn on Command-Line Access in Ivy › Settings › General",
    });

    dataset.access = "on";
    control.tryAgain();
    // The loading bar at once, and not the old failure.
    expect(screens.at(-1)).toEqual({ kind: "reading", loading: true });
    await until(() => !screen().loading);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
  });

  it("E11.3: the search for q times out -> a screen with Ivy did not answer in time. and no rows; Try Again pressed twice reads once", async () => {
    const { control, screen, ivy } = await firstScreen(
      { tasks: [plumber] },
      { "task search q": { timeOut: true } },
    );

    expect(screen()).toEqual({
      kind: "failed",
      loading: false,
      title: "Ivy did not answer in time.",
      description: "The command was still running when its time ran out.",
    });

    await until(() => ivy.ended() === ivy.calls.length);
    ivy.on("task search q", {});
    const before = ivy.calls.length;
    control.tryAgain();
    control.tryAgain();
    await until(() => !screen().loading);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(ivy.calls.length - before).toBe(47);
  });

  it("E11.2, E11.3: the failure screen -> agenda.tsx draws its title, its description and Try Again", async () => {
    const command = await projectFile("src/agenda.tsx");

    expect(command).toContain("title={screen.title}");
    expect(command).toContain("description={screen.description}");
    expect(command).toMatch(/title="Try Again"[^>]*onAction=\{tryAgain\}/);
  });

  it("E11.4: nothing planned -> Nothing planned, not an error", async () => {
    const { screen } = await firstScreen({
      interests: ["Fun"],
      tasks: [{ title: "Learn to juggle", interest: "Fun" }],
    });

    expect(screen()).toEqual({
      kind: "empty",
      loading: false,
      title: "Nothing planned",
    });
  });

  it("E11.5: opening the command a second time -> Ivy is asked again and nothing of the first time is shown", async () => {
    const task: FakeTask = { ...plumber };
    const { control, ivy } = await firstScreen({ tasks: [task] });
    control.stop();
    task.state = "completed";

    const second = openAgenda(ivy);

    expect(second.screens[0]).toEqual({ kind: "reading", loading: true });
    await until(() => !second.screen().loading);
    expect(second.screen().kind).toBe("empty");
    expect(ivy.calls).toHaveLength(94);
  });

  it("E11.5: no list is kept -> no file of the Agenda uses Raycast's storage or the disk", async () => {
    for (const name of [
      "-read.ts",
      "-day.ts",
      "-view.ts",
      "-control.ts",
      ".tsx",
    ]) {
      expect(await projectFile(`src/agenda${name}`), name).not.toMatch(
        /\b(Cache|LocalStorage|useCachedState|useCachedPromise|supportPath)\b|["'](node:)?fs/,
      );
    }
  });

  it("E11.6: Ivy refuses a call in its own words, with a hint -> a screen with that message and the hint below it", async () => {
    const { screen } = await firstScreen(
      { tasks: [plumber] },
      {
        "day show 2026-12-31": {
          refuse: {
            code: "invalid-day",
            message: "That isn't a day.\nUse today or tomorrow.",
            hint: "ivy help day",
          },
        },
      },
    );

    expect(screen()).toEqual({
      kind: "failed",
      loading: false,
      title: "That isn't a day.",
      description: "Use today or tomorrow.\nivy help day",
    });
  });
});

describe("R19: saying what can be missing", () => {
  // Line breaks in the README are only layout.
  const readme = async () =>
    (await projectFile("README.md")).replace(/\s+/g, " ");
  const MISSING = /repeating tasks more than a week away can be missing/i;

  it("E19.1: a repeating task more than 7 days away whose date is not stored -> not in the list; README and description say so, the list does not", async () => {
    const { screen } = await firstScreen({
      tasks: [
        { title: "Call the plumber", day: "2026-12-29" },
        {
          title: "Pay the rent",
          day: "2027-02-01",
          repeat: MONTHLY,
          calculated: true,
        },
      ],
    });

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(JSON.stringify(screen())).not.toMatch(/missing/i);
    expect(await readme()).toMatch(MISSING);
    const manifest = JSON.parse(await projectFile("package.json"));
    const command = manifest.commands.find(
      (each: { name: string }) => each.name === "agenda",
    );
    expect(command.mode).toBe("view");
    expect(command.description).toMatch(MISSING);
  });

  it("E19.2: ✈️, no interest, on 2031-03-01 -> not in the list; the README says so", async () => {
    const { screen } = await firstScreen({
      tasks: [{ title: "✈️", day: "2031-03-01" }],
    });

    expect(screen().kind).toBe("empty");
    expect(await readme()).toContain(
      "can be missing when no word in its title starts with a Latin letter or a digit",
    );
  });
});

describe("R20: an open list keeps up with Ivy", () => {
  const CHECK = "changes --since=token-1";
  const checksIn = (ivy: FakeIvy) =>
    ivy.calls.filter((call) => call.startsWith("changes --since"));

  /** An open list with the clock in our hands. */
  async function openList(behaviours: Record<string, FakeBehaviour> = {}) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const plumber: FakeTask = {
      title: "Call the plumber",
      day: "2026-12-29",
    };
    const dataset: FakeDataset = {
      tasks: [plumber, { title: "Buy stamps", day: "2026-12-30" }],
    };
    const agenda = await firstScreen(dataset, behaviours);
    await turns(20);
    return { ...agenda, dataset, plumber };
  }

  /** The clock moves on, then everything that caused comes to an end. */
  async function pass(ms: number) {
    await vi.advanceTimersByTimeAsync(ms);
    // More turns than a reading takes: 47 calls, 8 at a time.
    await turns(100);
  }

  it("E20.1: Call the plumber is moved to Ideas in Ivy -> its row is gone at most 5 seconds later; the old rows stay until then", async () => {
    const { screen, screens, dataset, plumber } = await openList();
    expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
    const before = screens.length;

    delete plumber.day;
    await pass(5000);

    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
    // The task's own id, so Raycast knows the row again and keeps it selected.
    expect(rowsIn(screen())[0].id).toBe(dataset.tasks?.[1].id);
    // In between: the same rows, with the loading bar.
    expect(
      screens.slice(before).map((each) => [each.loading, titlesIn(each)]),
    ).toEqual([
      [true, ["Call the plumber", "Buy stamps"]],
      [false, ["Buy stamps"]],
    ]);
  });

  it("E20.1: a second change after the first -> followed too, with the new token", async () => {
    const { screen, ivy, plumber } = await openList();
    delete plumber.day;
    await pass(3000);

    plumber.day = "2026-12-31";
    await pass(3000);

    expect(titlesIn(screen())).toEqual(["Buy stamps", "Call the plumber"]);
    expect(checksIn(ivy)).toEqual([CHECK, "changes --since=token-2"]);
  });

  it("E20.2: nothing changed in Ivy -> one small call every 3 seconds, no new reading, and the list does not move", async () => {
    const { control, screens, ivy } = await openList();
    const before = control.state();
    const shown = screens.length;

    await pass(2999);
    expect(ivy.calls).toHaveLength(47);
    await pass(1);
    expect(ivy.calls.slice(47)).toEqual([CHECK]);
    await pass(3000);
    await pass(3000);

    expect(ivy.calls.slice(47)).toEqual([CHECK, CHECK, CHECK]);
    expect(control.state()).toBe(before);
    expect(screens).toHaveLength(shown);
  });

  it("E20.1: nothing was planned, then Buy stamps is, in Ivy -> its row appears", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const stamps: FakeTask = { title: "Buy stamps" };
    const { screen } = await firstScreen({ tasks: [stamps] });
    expect(screen().kind).toBe("empty");

    stamps.day = "2026-12-30";
    await pass(3000);

    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
  });

  it("E20.3: no timer ran for a minute while the window was closed -> the overdue check brings the list up to date", async () => {
    const { screen, ivy, plumber } = await openList();
    delete plumber.day;
    // Time goes by, but nothing fires: the clock is only moved once the window is open again.
    await turns(100);
    expect(ivy.calls).toHaveLength(47);

    await pass(3000);

    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
    expect(checksIn(ivy)).toHaveLength(1);
  });

  it("E20.4: the check fails because Command-Line Access was turned off -> that failure instead of the rows, and no more checks", async () => {
    const { screen, ivy, dataset } = await openList();

    dataset.access = "off";
    await pass(3000);

    expect(screen()).toMatchObject({
      kind: "failed",
      title: "Turn on Command-Line Access in Ivy › Settings › General",
    });
    expect(ivy.calls.slice(47)).toEqual([CHECK, "status"]);
    await pass(9000);
    expect(ivy.calls).toHaveLength(49);
  });

  const badChecks: [string, FakeBehaviour][] = [
    ["times out", { timeOut: true }],
    ["is refused", { refuse: { code: "invalid-token", message: "No." } }],
    ["has no token", { edit: (data) => delete data.token }],
    ["has an empty token", { edit: (data) => (data.token = "") }],
    ["has a number for a token", { edit: (data) => (data.token = 1) }],
    ["has a list for a token", { edit: (d) => (d.token = ["token-1"]) }],
  ];
  it.each(badChecks)(
    "E20.4: the check %s -> everything is read again, and the list stays when that works",
    async (_, behaviour) => {
      const { screen, ivy } = await openList({ [CHECK]: behaviour });

      await pass(3000);

      expect(ivy.calls).toHaveLength(47 + 1 + 47);
      expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
    },
  );

  it("E20.5: a reading is running, the first one or a later one -> no check until it is done", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const plumber: FakeTask = { title: "Call the plumber", day: "2026-12-29" };
    const ivy = fakeIvy({ tasks: [plumber] });
    const first = holdBack();
    ivy.on("day show 2027-01-05", { hold: first.hold });
    openAgenda(ivy);
    await turns(100);

    // Below 10 seconds: there the call would run out of time.
    await pass(9000);
    expect(ivy.calls).toHaveLength(47);

    const second = holdBack();
    first.release();
    await turns(100);
    ivy.on("day show 2027-01-05", { hold: second.hold });
    plumber.time = "14:00";
    await pass(3000);
    expect(ivy.calls).toHaveLength(47 + 1 + 47);
    await pass(9000);
    expect(ivy.calls).toHaveLength(47 + 1 + 47);

    second.release();
    await turns(100);
    await pass(3000);
    expect(checksIn(ivy)).toHaveLength(2);
  });

  it("E20.5: a check is running -> no second one and no reading beside it", async () => {
    const { hold, release } = holdBack();
    const { control, ivy } = await openList({ [CHECK]: { hold } });

    await pass(3000);
    control.stop();
    control.start();
    await pass(9000);

    expect(ivy.calls.slice(47)).toEqual([CHECK]);
    release();
  });

  it("E20.7: Ivy changes while the list is still being read -> the next check finds it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const plumber: FakeTask = { title: "Call the plumber", day: "2026-12-29" };
    const { screen } = await firstScreen(
      { tasks: [plumber] },
      // Moved to Ideas right after today's reply was made, so that reply still lists it.
      { "day show 2026-12-29": { after: () => delete plumber.day } },
    );
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);

    await pass(3000);

    expect(screen().kind).toBe("empty");
  });

  it("E20.8: the Agenda is closed -> no further call to Ivy", async () => {
    const { control, ivy } = await openList();

    control.stop();
    await pass(9000);

    expect(ivy.calls).toHaveLength(47);
  });

  it("E20.8: it is closed in the middle of a check that finds a change -> no reading starts", async () => {
    const { hold, release } = holdBack();
    const { control, ivy, plumber } = await openList({ [CHECK]: { hold } });
    delete plumber.day;
    await pass(3000);

    control.stop();
    release();
    await turns(100);
    await pass(9000);

    expect(ivy.calls.slice(47)).toEqual([CHECK]);
  });

  it("E20.8: it is closed in the middle of a reading -> no check follows", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const ivy = fakeIvy({});
    const { hold, release } = holdBack();
    ivy.on("day show 2027-01-05", { hold });
    const { control } = openAgenda(ivy);
    await turns(100);

    control.stop();
    release();
    await turns(100);
    await pass(9000);

    expect(ivy.calls).toHaveLength(47);
  });

  it("E20.2: started, stopped and started again at once, as React does in development -> one reading and one check every 3 seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const ivy = fakeIvy({});
    const { control } = openAgenda(ivy);
    control.stop();
    control.start();
    await turns(100);

    await pass(3000);

    expect(ivy.calls.slice(47)).toEqual([CHECK]);
  });
});
