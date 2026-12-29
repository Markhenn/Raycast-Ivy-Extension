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
  addDays,
  dayPicked,
  fitsSchedule,
  localMidnight,
  parseSchedule,
  type PickedDay,
} from "./agenda-day";
import {
  type AgendaReading,
  type AgendaRun,
  type DayState,
  type PlannedTask,
  readAgenda,
} from "./agenda-read";
import {
  type AgendaRow,
  type AgendaScreen,
  type Message,
  type RowAction,
  screenOf,
} from "./agenda-view";
import { IVY_APP, run } from "./lib/ivy";

// Spec: docs/specs/agenda.examples.md. Every test name starts with its example ID and copies its expected values from
// there. The tests of R1 to R5 go through `readAgenda`, the others through `agendaControl` and look at what
// `agenda-view.ts` makes of it. The adapter is the real one; only the process behind it is invented.
//
// Every task, interest and date here is made up.

/** `status`, `changes`, the index, 36 searches and 63 days. */
const READING = 102;
/** The first task of a dataset. */
const PLUMBER_ID = "b0000000-0000-4000-8000-000000000001";
/** The last day `day show` is asked for when Ivy's today is 2026-12-29: 62 days later. */
const LAST_DAY = "2027-03-01";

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

/**
 * Opens the Agenda, as Raycast does, and keeps every screen and every message it shows. `raycast` is what else it asked
 * of Raycast, in that order. `opening` is what comes of opening Ivy.
 */
function openAgenda(ivy: FakeIvy, opening = async () => {}) {
  const messages: Message[] = [];
  const raycast: string[] = [];
  const control = agendaControl(connect(ivy), {
    showMessage: (message) => messages.push(message),
    open: async (link, app) => {
      raycast.push(`open ${link} with ${app}`);
      await opening();
    },
    closeWindow: async () => {
      raycast.push("close the window");
    },
  });
  opened.push(control);
  const screen = () => screenOf(control.state());
  const screens: AgendaScreen[] = [screen()];
  control.subscribe(() => screens.push(screen()));
  control.start();
  return { control, screen, screens, messages, raycast };
}

/** For `openAgenda`: Ivy cannot be opened. */
const noSuchApp = async () => {
  throw new Error("made up: no such app");
};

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

/** Waits until no call starts or ends any more. A call a test holds back does not count: it does neither. */
async function settle() {
  const count = () =>
    ivies.reduce((sum, ivy) => sum + ivy.calls.length + ivy.ended(), 0);
  let before: number;
  do {
    before = count();
    await turns(30);
  } while (count() !== before);
}

/**
 * Brings the next reading of `ivy` to a point where exactly the searches for q to x are running, and says when it is
 * there. All eight are held back, so this does not depend on the order in which calls end.
 */
function holdQToX(ivy: FakeIvy, q: FakeBehaviour = {}) {
  const heldQ = holdBack();
  const others = holdBack();
  ivy.on("task search q", { ...q, hold: heldQ.hold });
  for (const character of "rstuvwx") {
    ivy.on(`task search ${character}`, { hold: others.hold });
  }
  return {
    reached: until(() => ivy.calls.at(-1) === "task search x"),
    releaseQ: heldQ.release,
    releaseOthers: others.release,
  };
}

/** The clock moves only when a test says so. */
const holdClock = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

/** The clock moves on, then everything that caused comes to an end. */
async function pass(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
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

/** The action of a row, as it is drawn right now. */
function actionOn(screen: AgendaScreen, row: string, title: string): RowAction {
  const found = rowsIn(screen)
    .find((each) => each.title === row)
    ?.actions.find((action) => action.title === title);
  if (!found) throw new Error(`no "${title}" on ${row}`);
  return found;
}

/** Every change Ivy was asked for. */
const changesIn = (ivy: FakeIvy) =>
  ivy.calls.filter((call) => /^task (complete|move) /.test(call));

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const control of opened.splice(0)) control.stop();
  // All readings share one queue, so no call of this test may still have a place in it when the next one starts.
  for (const release of releases.splice(0)) release();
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
  /** "01", "02" and so on, up to the last date of a month. */
  const datesTo = (last: number) =>
    Array.from({ length: last }, (_, index) =>
      String(index + 1).padStart(2, "0"),
    );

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

  it("E2.3: today is 2026-12-29 -> status, changes, index, 36 searches, then day show for 2026-12-29 up to and including 2027-03-01", async () => {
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
        {
          title: "Pay the rent",
          day: LAST_DAY,
          repeat: MONTHLY,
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
      ...["29", "30", "31"].map((date) => `day show 2026-12-${date}`),
      ...datesTo(31).map((date) => `day show 2027-01-${date}`),
      ...datesTo(28).map((date) => `day show 2027-02-${date}`),
      "day show 2027-03-01",
    ]);
    expect(reading.calls).toHaveLength(READING);
    expect(reading.token).toBe("token-1");
    // A weekly task just completed on its day still shows its next date, and so does a monthly one.
    expect(titleAndDay(reading)).toEqual([
      ["Clean the filter", "2027-01-05"],
      ["Pay the rent", LAST_DAY],
    ]);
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
    expect(reading.calls).not.toContain("day show 2027-03-02");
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

    expect(ivy.calls).toHaveLength(READING);
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: another reading, through another run, while 7 calls of the failed one still run -> still at most 8 at a time", async () => {
    const ivy = fakeIvy({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });
    const { reached, releaseQ, releaseOthers } = holdQToX(ivy, {
      timeOut: true,
    });
    const failing = readAgenda(connect(ivy));
    await reached;
    releaseQ();
    expect((await failing).kind).toBe("unreadable");
    expect(ivy.calls.length - ivy.ended()).toBe(7);

    ivy.on("task search q", {});
    const before = ivy.ended();
    const second = readAgenda(connect(ivy));
    // Far enough into the second reading that a queue of its own would show.
    await until(() => ivy.ended() > before + 5);
    releaseOthers();

    expect((await second).kind).toBe("ok");
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: the Agenda is closed while 8 of its calls run and opened again at once -> still at most 8 at a time", async () => {
    const ivy = fakeIvy({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });
    const { reached, releaseQ, releaseOthers } = holdQToX(ivy);
    const { control } = openAgenda(ivy);
    await reached;
    const before = ivy.calls.length;

    control.stop();
    const { screen } = openAgenda(ivy);
    await settle();
    // Every place is taken.
    expect(ivy.calls).toHaveLength(before);
    releaseQ();
    releaseOthers();
    await until(() => !screen().loading);

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: two readings at once -> each makes its own 102 calls, together at most 8 at a time", async () => {
    const ivy = fakeIvy({});

    await Promise.all([readAgenda(connect(ivy)), readAgenda(connect(ivy))]);

    expect(ivy.calls).toHaveLength(2 * READING);
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: Try Again pressed twice -> one reading, 102 calls", async () => {
    const { control, screen, ivy } = await firstScreen(
      {},
      { status: { timeOut: true } },
    );
    expect(ivy.calls).toEqual(["status"]);

    ivy.on("status", {});
    control.tryAgain();
    control.tryAgain();
    await until(() => !screen().loading);
    await settle();

    expect(ivy.calls).toHaveLength(1 + READING);
  });

  it("E2.8: a task is completed while 8 calls of a reading run -> the change waits for its turn too, and goes before the calls that were waiting", async () => {
    holdClock();
    const stamps: FakeTask = { title: "Buy stamps", day: "2026-12-30" };
    const { control, screen, ivy } = await firstScreen({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }, stamps],
    });
    await settle();
    stamps.time = "14:00";
    const { reached, releaseQ, releaseOthers } = holdQToX(ivy);
    await vi.advanceTimersByTimeAsync(3000);
    await reached;

    control.press(actionOn(screen(), "Call the plumber", "Complete"));
    await settle();
    expect(changesIn(ivy)).toEqual([]);
    releaseQ();
    await until(() => changesIn(ivy).length === 1);
    expect(ivy.calls[ivy.calls.indexOf("task search x", READING) + 1]).toBe(
      changesIn(ivy)[0],
    );
    releaseOthers();
    await until(() => !screen().loading);

    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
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

  it("E2.10: today is 2026-12-01 -> day show runs up to and including 2027-02-01, exactly two months away, and what is calculated for that day is in the list", async () => {
    const reading = await readOk({
      today: "2026-12-01",
      tasks: [
        {
          title: "Change the filter",
          day: "2027-02-01",
          repeat: "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=1",
          calculated: true,
        },
      ],
    });

    expect(reading.calls.at(-1)).toBe("day show 2027-02-01");
    expect(titleAndDay(reading)).toEqual([["Change the filter", "2027-02-01"]]);
  });
});

describe("R3: one row per scheduled task", () => {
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
        { ...plants, day: "2027-03-19" },
        { title: "Renew the passport", day: "2027-02-01" },
      ],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Renew the passport", "2027-02-01"],
      ["Water the plants", "2027-03-19"],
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

  it("E3.2: Stretch twice in Health, each with another repeat rule -> two rows; the rule differs", async () => {
    const rules = [FRIDAYS, "FREQ=MONTHLY;BYMONTHDAY=8"];
    const reading = await readOk({
      interests: ["Health"],
      tasks: rules.map((repeat) => ({
        title: "Stretch",
        day: "2027-01-08",
        interest: "Health",
        repeat,
      })),
    });

    expect(reading.tasks.map((task) => task.repeat)).toEqual(rules);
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

    expect(reading.tasks.map((task) => task.interest)).toEqual([
      { id: "a0000000-0000-4000-8000-000000000001", title: "Health" },
      { id: "a0000000-0000-4000-8000-000000000002", title: "Health" },
    ]);
  });

  const pills = (time: string, days: string[]) =>
    days.map((day) => ({
      title: "Take the pills",
      day,
      time,
      repeat: "FREQ=DAILY",
      interest: "Health",
      calculated: day !== "2026-12-29",
    }));
  const dayAndTime = (reading: AgendaReading) =>
    reading.tasks.map((task) => [task.title, task.day, task.time]);

  it("E3.7: Take the pills every day, once at 08:00 and once at 20:00 -> two rows on 2026-12-29, one for each time", async () => {
    const days = ["2026-12-29", "2026-12-30", "2026-12-31"];
    const reading = await readOk({
      interests: ["Health"],
      tasks: [...pills("08:00", days), ...pills("20:00", days)],
    });

    expect(dayAndTime(reading)).toEqual([
      ["Take the pills", "2026-12-29", "08:00"],
      ["Take the pills", "2026-12-29", "20:00"],
    ]);
  });

  it("E3.8: Take the pills every day at 08:00, only 2026-12-31 set to 09:00 -> that date has a row of its own", async () => {
    const reading = await readOk({
      interests: ["Health"],
      tasks: [
        ...pills("08:00", ["2026-12-29", "2026-12-30", "2027-01-01"]),
        ...pills("09:00", ["2026-12-31"]),
      ],
    });

    expect(dayAndTime(reading)).toEqual([
      ["Take the pills", "2026-12-29", "08:00"],
      ["Take the pills", "2026-12-31", "09:00"],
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
      ],
    });

    expect(
      reading.tasks.map((task) => [task.title, task.day, task.repeatAfter]),
    ).toEqual([["Descale the kettle", "2027-01-08", "3w"]]);
  });

  it("E3.9: Replace the filter, interest Home, 3 months after completion, stored for 2027-01-08 and for 2027-01-20 -> two rows", async () => {
    const reading = await readOk({
      interests: ["Home"],
      tasks: ["2027-01-08", "2027-01-20"].map((day) => ({
        title: "Replace the filter",
        day,
        repeatAfter: "3m",
        interest: "Home",
      })),
    });

    expect(titleAndDay(reading)).toEqual([
      ["Replace the filter", "2027-01-08"],
      ["Replace the filter", "2027-01-20"],
    ]);
  });

  /** The dates of one series: all calculated except today's and those in `stored`, as after a move. */
  const series = (
    task: Omit<FakeTask, "day">,
    days: string[],
    stored: string[] = [],
  ): FakeTask[] => [
    ...days.map((day) => ({ ...task, day, calculated: day !== "2026-12-29" })),
    ...stored.map((day) => ({ ...task, day })),
  ];
  const everyDay = (from: string, count: number, without: string[] = []) =>
    Array.from({ length: count }, (_, offset) => addDays(from, offset)).filter(
      (day) => !without.includes(day),
    );

  it("E3.10: Water the plants, every weekday, its date on Wed 2026-12-30 moved to Sat 2027-01-02 -> two rows: 2026-12-29 and 2027-01-02", async () => {
    const reading = await readOk({
      tasks: series(
        { title: "Water the plants", repeat: WEEKDAYS },
        ["2026-12-29", "2026-12-31", "2027-01-01", "2027-01-04"],
        ["2027-01-02"],
      ),
    });

    expect(lookOnly(reading)).toEqual([
      ["Water the plants", "2026-12-29", false],
      ["Water the plants", "2027-01-02", false],
    ]);
  });

  it("E3.11: Take the pills, every day at 08:00, its date on 2026-12-30 moved to 2027-01-07, which has one already -> three rows, and of the two on that day only the calculated one is look-only", async () => {
    const reading = await readOk({
      interests: ["Health"],
      tasks: series(
        {
          title: "Take the pills",
          repeat: "FREQ=DAILY",
          time: "08:00",
          interest: "Health",
        },
        everyDay("2026-12-29", 63, ["2026-12-30"]),
        ["2027-01-07"],
      ),
    });

    expect(lookOnly(reading)).toEqual([
      ["Take the pills", "2026-12-29", false],
      ["Take the pills", "2027-01-07", true],
      ["Take the pills", "2027-01-07", false],
    ]);
  });

  it("E3.11: Complete on the one of the two rows that has it -> the moved date is completed, and the calculated one of that day is not; in whichever order Ivy lists them", async () => {
    const pills = {
      title: "Take the pills",
      repeat: "FREQ=DAILY",
      time: "08:00",
    };
    for (const movedFirst of [false, true]) {
      const [calculated, moved] = [true, false].map((each) => ({
        ...pills,
        day: "2027-01-07",
        calculated: each,
      })) as FakeTask[];
      const both = movedFirst ? [moved, calculated] : [calculated, moved];
      const { control, screen, messages } = await firstScreen({
        tasks: [
          ...series(
            pills,
            everyDay("2026-12-29", 63, ["2026-12-30", "2027-01-07"]),
          ),
          ...both,
        ],
      });
      const rows = sectionsIn(screen())[1].rows;
      const complete = rows.flatMap((row) =>
        row.actions.filter((action) => action.title === "Complete"),
      );
      expect(complete).toHaveLength(1);

      control.press(complete[0]);
      await until(() => !screen().loading);

      expect(moved.state).toBe("completed");
      expect(calculated.state).toBeUndefined();
      expect(messages.map((message) => message.title)).toEqual([
        "Completed: Take the pills",
      ]);
    }
  });

  it("E3.11: the date is moved to the first day of the series instead -> both entries of that day, and no third row", async () => {
    const reading = await readOk({
      tasks: series(
        { title: "Take the pills", repeat: "FREQ=DAILY" },
        everyDay("2026-12-29", 63, ["2026-12-31"]),
        ["2026-12-29"],
      ),
    });

    expect(titleAndDay(reading)).toEqual([
      ["Take the pills", "2026-12-29"],
      ["Take the pills", "2026-12-29"],
    ]);
  });

  const stretch = { title: "Stretch", repeat: FRIDAYS, interest: "Health" };

  it("E3.12: two separate tasks Stretch, both every Friday, interest Health, no time -> two rows on Fri 2027-01-01", async () => {
    const reading = await readOk({
      interests: ["Health"],
      tasks: [
        ...series(stretch, ["2027-01-01"]),
        ...series(stretch, ["2027-01-01"]),
      ],
    });

    expect(titleAndDay(reading)).toEqual([
      ["Stretch", "2027-01-01"],
      ["Stretch", "2027-01-01"],
    ]);
  });

  const FIVE_FRIDAYS = [
    "2027-01-01",
    "2027-01-08",
    "2027-01-15",
    "2027-01-22",
    "2027-01-29",
  ];

  it("E3.13: the same two tasks, which share every Friday after that too -> still two rows; a third entry on one Friday gives that day three", async () => {
    const both = [
      ...series(stretch, FIVE_FRIDAYS),
      ...series(stretch, FIVE_FRIDAYS),
    ];
    const two = ["Stretch", "2027-01-01"];
    expect(
      titleAndDay(await readOk({ interests: ["Health"], tasks: both })),
    ).toEqual([two, two]);

    // One of them has a date of a week later moved to the 15th.
    const moved = [...both, { ...stretch, day: "2027-01-15" }];
    const three = ["Stretch", "2027-01-15"];
    expect(
      titleAndDay(await readOk({ interests: ["Health"], tasks: moved })),
    ).toEqual([two, two, three, three, three]);
  });

  it("E3.13: as many days with one entry as with two -> the smaller count is the usual one, so no entry of a fuller day is hidden", async () => {
    const reading = await readOk({
      interests: ["Health"],
      tasks: [
        ...series(stretch, FIVE_FRIDAYS.slice(0, 4)),
        ...series(stretch, FIVE_FRIDAYS.slice(2, 4)),
      ],
    });

    expect(titleAndDay(reading).map(([, day]) => day)).toEqual([
      "2027-01-01",
      "2027-01-15",
      "2027-01-15",
      "2027-01-22",
      "2027-01-22",
    ]);
  });

  it("E3.14: Pay the rent, monthly on the 1st, its date on 2027-01-01 moved to 2027-01-04 -> two rows: 2027-01-04 and 2027-02-01", async () => {
    const reading = await readOk({
      tasks: series(
        { title: "Pay the rent", repeat: MONTHLY },
        ["2027-02-01", "2027-03-01"],
        ["2027-01-04"],
      ),
    });

    expect(titleAndDay(reading)).toEqual([
      ["Pay the rent", "2027-01-04"],
      ["Pay the rent", "2027-02-01"],
    ]);
  });

  it("E3.15: Clean the windows, every 2 weeks on Monday, its date on 2027-01-18 moved to Mon 2027-01-25 -> one row, on 2027-01-04; the moved date stays hidden", async () => {
    const reading = await readOk({
      tasks: series(
        {
          title: "Clean the windows",
          repeat: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO",
        },
        ["2027-01-04", "2027-02-01", "2027-02-15"],
        ["2027-01-25"],
      ),
    });

    expect(titleAndDay(reading)).toEqual([["Clean the windows", "2027-01-04"]]);
  });

  it("E3.16: Read the paper, every week without a day, its date on Thu 2027-01-07 moved to Sat 2027-01-09 -> one row, at its earliest date", async () => {
    const reading = await readOk({
      tasks: series(
        { title: "Read the paper", repeat: "FREQ=WEEKLY" },
        ["2026-12-31", "2027-01-14", "2027-01-21"],
        ["2027-01-09"],
      ),
    });

    expect(titleAndDay(reading)).toEqual([["Read the paper", "2026-12-31"]]);
  });

  it("E3.16: a rule this extension does not know, also with two on one day -> one row, at the earliest date", async () => {
    for (const twice of ["2026-12-31", "2027-01-14"]) {
      const reading = await readOk({
        tasks: series(
          { title: "Read the paper", repeat: "FREQ=YEARLY" },
          ["2026-12-31", "2027-01-14", "2027-01-21"],
          [twice],
        ),
      });

      expect(titleAndDay(reading), twice).toEqual([
        ["Read the paper", "2026-12-31"],
      ]);
    }
  });

  it("E3.17: Read the meters, monthly on the 31st, on 2027-01-31 and 2027-02-28 -> one row, on 2027-01-31", async () => {
    const reading = await readOk({
      tasks: series(
        { title: "Read the meters", repeat: "FREQ=MONTHLY;BYMONTHDAY=31" },
        ["2027-01-31", "2027-02-28"],
      ),
    });

    expect(titleAndDay(reading)).toEqual([["Read the meters", "2027-01-31"]]);
  });

  /** Whether a day counts as one of the rule's own, for each rule R3 can judge and the days around its edges. */
  const fits: [string, string, "yes" | "no" | "the rule names no day"][] = [
    ["FREQ=WEEKLY;BYDAY=MO", "2027-01-04", "yes"],
    ["FREQ=WEEKLY;BYDAY=MO", "2027-01-05", "no"],
    ["FREQ=WEEKLY;BYDAY=SU", "2027-01-03", "yes"],
    ["FREQ=WEEKLY;BYDAY=SA,SU", "2027-01-04", "no"],
    ["FREQ=MONTHLY;BYDAY=1SU", "2027-01-03", "yes"],
    ["FREQ=MONTHLY;BYDAY=1SU", "2027-01-10", "no"],
    ["FREQ=MONTHLY;BYDAY=2TH", "2027-01-14", "yes"],
    ["FREQ=MONTHLY;BYDAY=2TH", "2027-01-07", "no"],
    ["FREQ=MONTHLY;BYDAY=-1SA", "2027-01-30", "yes"],
    ["FREQ=MONTHLY;BYDAY=-1SA", "2027-01-23", "no"],
    ["FREQ=MONTHLY;BYDAY=-1SU", "2027-01-24", "no"],
    ["FREQ=MONTHLY;BYDAY=-1MO", "2027-01-25", "yes"],
    ["FREQ=MONTHLY;BYMONTHDAY=1,15", "2027-01-15", "yes"],
    ["FREQ=MONTHLY;BYMONTHDAY=1,15", "2027-01-16", "no"],
    ["FREQ=MONTHLY;BYMONTHDAY=-1", "2027-02-28", "yes"],
    ["FREQ=MONTHLY;BYMONTHDAY=-1", "2027-01-30", "no"],
    ["FREQ=MONTHLY;BYMONTHDAY=29", "2027-02-28", "yes"],
    ["FREQ=MONTHLY;BYMONTHDAY=29", "2028-02-28", "no"],
    ["FREQ=MONTHLY;BYMONTHDAY=30", "2027-01-31", "no"],
    ["FREQ=MONTHLY;BYMONTHDAY=31", "2027-04-30", "yes"],
    ["FREQ=MONTHLY;BYMONTHDAY=28", "2027-02-27", "no"],
    ["FREQ=DAILY", "2027-01-04", "the rule names no day"],
    ["FREQ=WEEKLY", "2027-01-04", "the rule names no day"],
    ["FREQ=MONTHLY;INTERVAL=3", "2027-01-04", "the rule names no day"],
  ];
  it.each(fits)("E3.10, E3.14, E3.17: %s on %s -> %s", (rule, day, answer) => {
    const schedule = parseSchedule(rule);

    expect(schedule && fitsSchedule(day, schedule)).toBe(answer);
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

  it("E5.1: 101 calls succeed and the search for q times out -> the result is that failure, with no tasks in it", async () => {
    const ivy = fakeIvy({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });
    const { hold, release: giveUp } = holdBack();
    ivy.on("task search q", { hold, timeOut: true });

    const reading = readAgenda(connect(ivy));
    await until(() => ivy.ended() === READING - 1);
    giveUp();

    expect(await reading).toEqual(timedOut);
  });

  it("E5.1: the search for q fails while calls are waiting -> no new call starts after it", async () => {
    const ivy = fakeIvy({});
    const { reached, releaseQ, releaseOthers } = holdQToX(ivy, {
      timeOut: true,
    });
    const reading = readAgenda(connect(ivy));
    await reached;

    releaseQ();
    expect(await reading).toEqual(timedOut);
    releaseOthers();
    await settle();

    expect(ivy.ended()).toBe(ivy.calls.length);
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
    ["status, no appRunning", "status", (d) => delete d.appRunning],
    ["status, appRunning is text", "status", (d) => (d.appRunning = "false")],
    ["status, no dayState", "status", (d) => delete d.dayState],
    ["status, new dayState", "status", (d) => (d.dayState = "paused")],
    ["status, dayState in a list", "status", (d) => (d.dayState = ["going"])],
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

  it("E5.3: a word that was not checked -> does not compile as a DayState", () => {
    // @ts-expect-error only isDayState makes one
    const forged: DayState = "going";

    expect(forged).toBe("going");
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

  it("E5.7: a note that only one of the 102 replies carries, whichever it is -> it comes with the list", async () => {
    const note = {
      code: "calendar-not-authorized",
      message: "Calendar events are left out.",
    };
    const { calls } = await readOk({});
    expect(calls).toHaveLength(READING);

    for (const command of calls) {
      const reading = await readOk({}, { [command]: { notes: [note] } });

      expect(reading.notes, command).toEqual([note]);
    }
  });
});

describe("R5: Ivy's own remarks", () => {
  const calendar = {
    code: "calendar-not-authorized",
    message: "Calendar events are left out.",
  };

  it("E5.6: a note calendar-not-authorized comes with the list -> one message with Ivy's words when the list first appears, and none after completing a task", async () => {
    const { control, screen, messages, ivy } = await firstScreen({
      notes: [
        { code: "overdue-days-pending", message: "Some days are pending." },
        calendar,
      ],
      tasks: [
        { title: "Call the plumber", day: "2026-12-29" },
        { title: "Buy stamps", day: "2026-12-30" },
      ],
    });
    const note = { kind: "note", title: "Calendar events are left out." };
    expect(messages).toEqual([note]);

    control.press(actionOn(screen(), "Call the plumber", "Complete"));
    await until(() => !screen().loading);

    expect(ivy.calls).toHaveLength(READING + 1 + READING);
    expect(messages.map((message) => message.title)).toEqual([
      note.title,
      "Completed: Call the plumber",
    ]);
  });

  it("E5.6: two such notes -> one message with both; the next opening shows it again, a failed reading shows none", async () => {
    const dataset: FakeDataset = {
      access: "off",
      notes: [calendar, { code: "made-up", message: "Two\nlines." }],
    };
    const { control, screen, messages } = await firstScreen(dataset);
    expect(messages).toEqual([]);

    dataset.access = "on";
    control.tryAgain();
    await until(() => !screen().loading);
    const both = {
      kind: "note",
      title: "Calendar events are left out. Two lines.",
    };
    expect(messages).toEqual([both]);

    control.stop();
    control.start();
    await until(() => !screen().loading);
    expect(messages).toEqual([both, both]);
  });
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
      tasks: [LAST_DAY, "2027-03-02"].flatMap((day) =>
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

    const looks = ({ id, title, keywords, marks }: AgendaRow) => ({
      ...{ id, title, keywords, marks },
    });
    expect(looks(lookOnlyRow)).toEqual(looks(otherRow));
    expect(lookOnlyRow.actions).not.toEqual(otherRow.actions);
  });
});

describe("R9: the repeat rule in words", () => {
  /** What the list says for each rule: one task per rule, read and drawn like any other. */
  async function inWords(
    rules: string[],
    field: "repeat" | "repeatAfter" = "repeat",
  ): Promise<Record<string, string | undefined>> {
    const { screen } = await firstScreen({
      tasks: rules.map((rule, index) => ({
        title: `Rule ${index}`,
        day: "2026-12-29",
        [field]: rule,
      })),
    });
    const rows = rowsIn(screen());
    expect(rows).toHaveLength(rules.length);
    return Object.fromEntries(
      rows.map(({ marks }, index) => [
        rules[index],
        marks.map((mark) =>
          mark.kind === "repeat" ? mark.text : mark.kind,
        )[0],
      ]),
    );
  }

  it("E9.1: weekly and daily rules -> Every weekday, Every Friday, Every Monday, Wednesday, Every day", async () => {
    const rules = {
      [WEEKDAYS]: "Every weekday",
      [FRIDAYS]: "Every Friday",
      "FREQ=WEEKLY;BYDAY=MO,WE": "Every Monday, Wednesday",
      "FREQ=WEEKLY;BYDAY=SU,TU,TH,SA":
        "Every Tuesday, Thursday, Saturday, Sunday",
      "FREQ=DAILY": "Every day",
    };

    expect(await inWords(Object.keys(rules))).toEqual(rules);
  });

  it("E9.2: monthly rules -> Monthly on the 1st, on the last Saturday, on the first Sunday", async () => {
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

    expect(await inWords(Object.keys(rules))).toEqual(rules);
  });

  it("E9.3: rules with an interval -> Every 2 weeks on Monday, Every 3 months on the first Sunday", async () => {
    const rules = {
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO": "Every 2 weeks on Monday",
      "FREQ=MONTHLY;INTERVAL=3;BYDAY=1SU": "Every 3 months on the first Sunday",
      "FREQ=DAILY;INTERVAL=10": "Every 10 days",
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR":
        "Every 2 weeks on Monday, Tuesday, Wednesday, Thursday, Friday",
      "FREQ=WEEKLY;INTERVAL=1;BYDAY=FR": "Every Friday",
    };

    expect(await inWords(Object.keys(rules))).toEqual(rules);
  });

  it("E9.4: repeatAfter 3w -> 3 weeks after completion", async () => {
    const rules = {
      "3w": "3 weeks after completion",
      "1w": "1 week after completion",
      "10d": "10 days after completion",
    };

    expect(await inWords(Object.keys(rules), "repeatAfter")).toEqual(rules);
  });

  it("E9.5: a rule this extension does not know -> Repeats, never the raw rule", async () => {
    const unknown = [
      "",
      "every Friday",
      "FREQ=YEARLY",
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
      "FREQ=WEEKLY;BYMONTHDAY=1",
      "FREQ=WEEKLY;INTERVAL=0",
      "FREQ=WEEKLY;BYDAY=1FR",
      "FREQ=WEEKLY;BYDAY=FR,XX",
      "FREQ=MONTHLY;BYDAY=SU",
      "FREQ=MONTHLY;BYDAY=6SU",
      "FREQ=MONTHLY;BYDAY=1SU,XX",
      "FREQ=MONTHLY;BYDAY=1SU;BYMONTHDAY=1",
      "FREQ=MONTHLY;BYMONTHDAY=0",
      "FREQ=MONTHLY;BYMONTHDAY=32",
      "FREQ=MONTHLY;BYMONTHDAY=-2",
      "FREQ=MONTHLY;BYMONTHDAY=1e1",
    ];
    const repeats = (rules: string[]) =>
      Object.fromEntries(rules.map((rule) => [rule, "Repeats"]));
    expect(await inWords(unknown)).toEqual(repeats(unknown));

    const unknownAfter = ["", "w", "3", "0w", "3y", "3 w", "-1w", "3w2d"];
    expect(await inWords(unknownAfter, "repeatAfter")).toEqual(
      repeats(unknownAfter),
    );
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

  it("E9.6: FREQ=WEEKLY;BYDAY=FR;UNTIL=20270226 -> Every Friday; the end date is not shown", async () => {
    const rules = { "FREQ=WEEKLY;BYDAY=FR;UNTIL=20270226": "Every Friday" };

    expect(await inWords(Object.keys(rules))).toEqual(rules);
  });

  it("E9.7: the other rules Ivy's help allows -> Every 2 days, Every week, Every 2 weeks, Every month, Every 3 months, Monthly on the 2nd, 11th, 23rd", async () => {
    const rules = {
      "FREQ=DAILY;INTERVAL=2": "Every 2 days",
      "FREQ=WEEKLY": "Every week",
      "FREQ=WEEKLY;INTERVAL=2": "Every 2 weeks",
      "FREQ=MONTHLY": "Every month",
      "FREQ=MONTHLY;INTERVAL=3": "Every 3 months",
      "FREQ=MONTHLY;BYMONTHDAY=2,11,23": "Monthly on the 2nd, 11th, 23rd",
    };

    expect(await inWords(Object.keys(rules))).toEqual(rules);
    expect(await inWords(["1m"], "repeatAfter")).toEqual({
      "1m": "1 month after completion",
    });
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
    // Nor anything else of our own while Ivy runs: agenda.tsx draws an empty screen beside rows only with a notice.
    expect(screen()).toMatchObject({ kind: "list", notice: undefined });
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
    ivy.on(`day show ${LAST_DAY}`, { hold });
    const { screen, screens } = openAgenda(ivy);

    await until(() => ivy.ended() === READING - 1);
    await settle();
    expect(screen()).toMatchObject({ kind: "reading", loading: true });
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
    expect(screens.at(-1)).toMatchObject({ kind: "reading", loading: true });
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

    await settle();
    ivy.on("task search q", {});
    const before = ivy.calls.length;
    control.tryAgain();
    control.tryAgain();
    await until(() => !screen().loading);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(ivy.calls.length - before).toBe(READING);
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

    expect(second.screens[0]).toMatchObject({ kind: "reading", loading: true });
    await until(() => !second.screen().loading);
    expect(second.screen().kind).toBe("empty");
    expect(ivy.calls).toHaveLength(2 * READING);
  });

  it("E11.5: closed before its reading ends, Call the plumber moved to Ideas, opened again at once -> a reading of its own, and the task is never shown", async () => {
    const task: FakeTask = { ...plumber };
    const ivy = fakeIvy({ tasks: [task] });
    const { hold, release } = holdBack();
    // Its answer is taken before the move: it still lists the task on today.
    ivy.on("day show 2026-12-29", { hold });
    const first = openAgenda(ivy);
    await until(() => ivy.calls.includes("day show 2026-12-29"));
    first.control.stop();
    delete task.day;
    ivy.on("day show 2026-12-29", {});

    const second = openAgenda(ivy);
    release();
    await until(() => !second.screen().loading);
    await settle();

    expect([...new Set(second.screens.map((each) => each.kind))]).toEqual([
      "reading",
      "empty",
    ]);
  });

  it("E11.5: the same Agenda is closed and started again -> the old list is gone at once", async () => {
    const { control, screen } = await firstScreen({ tasks: [plumber] });
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);

    control.stop();
    control.start();

    expect(screen().kind).toBe("reading");
  });

  it("E11.7: something is typed while the first reading runs -> Reading Ivy…; agenda.tsx draws it as the empty screen, so Raycast has no No Results to show", async () => {
    const { screens } = await firstScreen({ tasks: [plumber] });

    expect(screens[0]).toEqual({
      kind: "reading",
      loading: true,
      title: "Reading Ivy…",
    });
    expect(await projectFile("src/agenda.tsx")).toMatch(
      /case "reading":\s+return <List\.EmptyView [^>]*title=\{screen\.title\}/,
    );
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

/** Midnight on this Mac, as the date picker returns it. */
const picked = (year: number, month: number, date: number) =>
  new Date(year, month - 1, date);

describe("R12: the actions and their keys", () => {
  const ALL = [
    "Open in Ivy",
    "Complete",
    "Complete on…",
    "Move to a Day",
    "Move to Tomorrow",
    "Move to Ideas",
  ];
  const without = (title: string) => ALL.filter((each) => each !== title);

  async function actionsOf(task: FakeTask, dayState = "planning") {
    const { screen } = await firstScreen({ dayState, tasks: [task] });
    return rowsIn(screen())[0].actions;
  }
  const titlesOf = async (...given: Parameters<typeof actionsOf>) =>
    (await actionsOf(...given)).map((action) => action.title);
  const passport = { title: "Renew the passport", day: "2027-05-14" };
  const plumber = { title: "Call the plumber", day: "2026-12-29" };

  it("E12.1: a row on 2027-05-14 -> the six actions in their order, with their keys", async () => {
    const actions = await actionsOf(passport);

    // Return and Command+Return come from the first two places.
    expect(actions.map(({ title, shortcut }) => [title, shortcut])).toEqual([
      ["Open in Ivy", undefined],
      ["Complete", undefined],
      ["Complete on…", { modifiers: ["cmd", "shift"], key: "return" }],
      ["Move to a Day", { modifiers: ["cmd"], key: "s" }],
      ["Move to Tomorrow", { modifiers: ["cmd"], key: "t" }],
      ["Move to Ideas", { modifiers: ["cmd"], key: "i" }],
    ]);
  });

  it("E12.1: agenda.tsx -> draws a row's actions in that order with their title and key, and hands each press on", async () => {
    const command = await projectFile("src/agenda.tsx");

    expect(command).toMatch(
      /actions=\{\s+<ActionPanel>\s+\{row\.actions\.map\(\(action\) => drawAction\(action, press\)\)\}\s+<\/ActionPanel>\s+\}/,
    );
    expect(command).toMatch(
      /<Action\.PickDate\s+key=\{name\}\s+title=\{title\}\s+icon=\{icon\}\s+shortcut=\{shortcut\}\s+type=\{Action\.PickDate\.Type\.Date\}\s+min=\{action\.min\}\s+max=\{action\.max\}\s+onChange=\{\(date\) => press\(action, date\)\}\s+\/>/,
    );
    expect(command).toMatch(
      /<Action\s+key=\{name\}\s+title=\{title\}\s+icon=\{icon\}\s+shortcut=\{shortcut\}\s+onAction=\{\(\) => press\(action\)\}\s+\/>/,
    );
  });

  it("E12.2: a row on tomorrow -> the same without Move to Tomorrow", async () => {
    expect(await titlesOf({ title: "Buy stamps", day: "2026-12-30" })).toEqual(
      without("Move to Tomorrow"),
    );
  });

  it("E12.3: a look-only row -> Open in Ivy only", async () => {
    expect(
      await titlesOf({
        title: "Stretch",
        day: "2027-01-01",
        repeat: FRIDAYS,
        calculated: true,
      }),
    ).toEqual(["Open in Ivy"]);
  });

  it("E12.4: Call the plumber, on today, and today is planning -> all six", async () => {
    expect(await titlesOf(plumber, "planning")).toEqual(ALL);
  });

  it("E12.5: Call the plumber, on today, and today is going -> no Complete on…", async () => {
    expect(await titlesOf(plumber, "going")).toEqual(without("Complete on…"));
  });

  it("E12.6: today is going, or done, a row on 2027-05-14 -> all six", async () => {
    expect(await titlesOf(passport, "going")).toEqual(ALL);
    expect(await titlesOf(passport, "done")).toEqual(ALL);
  });
});

describe("R13: Open in Ivy", () => {
  const LINK = `open deeplink://action/${PLUMBER_ID} with Ivy`;
  const open = (task: FakeTask) => firstScreen({ tasks: [task] });
  const plumber = { title: "Call the plumber", day: "2026-12-29" };

  it("E13.1, E13.2: Return on a task -> its own link goes to Ivy by name, then Raycast closes; no message and no call to Ivy's command line", async () => {
    const { control, screen, raycast, messages, ivy } = await open(plumber);

    control.press(actionOn(screen(), "Call the plumber", "Open in Ivy"));
    await settle();

    expect(raycast).toEqual([LINK, "close the window"]);
    expect(messages).toEqual([]);
    expect(ivy.calls).toHaveLength(READING);
  });

  it("E13.3: Return on a look-only row -> the same link is sent", async () => {
    const { control, screen, raycast } = await open({
      title: "Stretch",
      day: "2027-01-01",
      repeat: FRIDAYS,
      calculated: true,
    });

    control.press(actionOn(screen(), "Stretch", "Open in Ivy"));
    await settle();

    expect(raycast).toEqual([LINK, "close the window"]);
  });

  it("E13.4: Raycast is opened again after Return -> its main screen, whatever its own setting says; opening the Agenda reads everything again", async () => {
    // Raycast's part: agenda.tsx closes the window in the one way that ends the command at once.
    expect(await projectFile("src/agenda.tsx")).toMatch(
      /closeWindow: \(\) =>\s+closeMainWindow\(\{ popToRootType: PopToRootType\.Immediate \}\)/,
    );

    const task: FakeTask = { ...plumber };
    const { control, screen, ivy } = await open(task);
    control.press(actionOn(screen(), "Call the plumber", "Open in Ivy"));
    await settle();
    control.stop();
    task.title = "Call the electrician";
    const second = openAgenda(ivy);
    await until(() => !second.screen().loading);

    expect(titlesIn(second.screen())).toEqual(["Call the electrician"]);
    expect(ivy.calls).toHaveLength(2 * READING);
  });

  it("E13.5: Ivy cannot be opened -> Ivy could not be opened.; the window and the list stay, and the next action works", async () => {
    const ivy = fakeIvy({ tasks: [plumber] });
    const { control, screen, raycast, messages } = openAgenda(ivy, noSuchApp);
    await until(() => !screen().loading);

    control.press(actionOn(screen(), "Call the plumber", "Open in Ivy"));
    await settle();

    expect(raycast).toEqual([LINK]);
    expect(messages).toEqual([
      { kind: "failure", title: "Ivy could not be opened." },
    ]);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);

    control.press(actionOn(screen(), "Call the plumber", "Complete"));
    await until(() => !screen().loading);
    expect(changesIn(ivy)).toHaveLength(1);
  });
});

/** One open list with the task of most examples, and the one far away. */
async function openTwo(more: FakeDataset = {}) {
  const plumber: FakeTask = { title: "Call the plumber", day: "2026-12-29" };
  const passport: FakeTask = {
    title: "Renew the passport",
    day: "2027-05-14",
  };
  const agenda = await firstScreen({ tasks: [plumber, passport], ...more });
  /** Presses the action on the row and waits until the list has been read again. */
  const press = async (row: string, action: string, date?: Date | null) => {
    agenda.control.press(actionOn(agenda.screen(), row, action), date);
    await until(() => !agenda.screen().loading);
    await settle();
  };
  const said = () => agenda.messages.map((message) => message.title);
  return { ...agenda, plumber, passport, press, said };
}
const PASSPORT_ID = "b0000000-0000-4000-8000-000000000002";

describe("R14: Complete", () => {
  it("E14.1: Call the plumber, on today -> task complete without --on; completed, on 2026-12-29", async () => {
    const { press, ivy, plumber, passport } = await openTwo();

    await press("Call the plumber", "Complete");

    expect(changesIn(ivy)).toEqual([`task complete ${PLUMBER_ID}`]);
    expect(plumber).toMatchObject({ state: "completed", day: "2026-12-29" });
    expect(passport.state).toBeUndefined();
  });

  it("E14.2: Renew the passport, on 2027-05-14 -> task complete without --on; completed, still on that day, and in the journal on 2026-12-29 at the time it was done", async () => {
    const { press, ivy, plumber, passport } = await openTwo();

    await press("Renew the passport", "Complete");

    expect(changesIn(ivy)).toEqual([`task complete ${PASSPORT_ID}`]);
    expect(passport).toMatchObject({ state: "completed", day: "2027-05-14" });
    expect(passport.doneAt).toMatch(/^2026-12-29T(?!12:00)/);
    expect(plumber.state).toBeUndefined();
  });

  it("E14.3: today is still planning, or going -> the same", async () => {
    for (const dayState of ["planning", "going"]) {
      const { press, ivy, plumber, said } = await openTwo({ dayState });

      await press("Call the plumber", "Complete");

      expect(changesIn(ivy), dayState).toEqual([`task complete ${PLUMBER_ID}`]);
      expect(plumber.state, dayState).toBe("completed");
      expect(said(), dayState).toEqual(["Completed: Call the plumber"]);
    }
  });
});

describe("R15: Complete on…", () => {
  it.each([
    ["E15.1: Renew the passport, pick today", 2026, 12, 29, "2026-12-29"],
    ["E15.4: Renew the passport, pick 28 Dec", 2026, 12, 28, "2026-12-28"],
  ] as const)(
    "%s -> task complete with --on that day; completed, still on 2027-05-14, and in the journal on the day picked at 12:00",
    async (_, year, month, date, day) => {
      const { press, ivy, passport, screen } = await openTwo();

      await press(
        "Renew the passport",
        "Complete on…",
        picked(year, month, date),
      );

      expect(changesIn(ivy)).toEqual([
        `task complete --on=${day} ${PASSPORT_ID}`,
      ]);
      expect(passport).toMatchObject({ state: "completed", day: "2027-05-14" });
      expect(passport.doneAt).toContain(`${day}T12:00`);
      expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    },
  );

  it("E15.2: the picker -> offers no day after Ivy's today, also when the Mac is a day ahead", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 1, 0) });
    const { screen } = await openTwo();

    const action = actionOn(screen(), "Renew the passport", "Complete on…");

    expect(action).toMatchObject({
      kind: "pick",
      max: picked(2026, 12, 29),
    });
    expect(action).not.toHaveProperty("min");
  });

  it("E15.3: the day is begun while the picker is open, so Ivy refuses the day picked with day-going -> Ivy's own message, and the task is unchanged", async () => {
    const dataset: FakeDataset = {
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    };
    const { control, screen, messages, ivy } = await firstScreen(dataset);
    const action = actionOn(screen(), "Call the plumber", "Complete on…");
    dataset.dayState = "going";

    // Once before the list knows, and once when the action has gone from the row already.
    for (const time of [1, 2]) {
      control.press(action, picked(2026, 12, 28));
      await until(() => !screen().loading);

      expect(changesIn(ivy)).toHaveLength(time);
      expect(messages).toHaveLength(time);
      expect(messages.at(-1)).toEqual({
        kind: "failure",
        title: "Its day is going.",
      });
      expect(titlesIn(screen())).toEqual(["Call the plumber"]);
      expect(rowsIn(screen())[0].actions.map(({ name }) => name)).not.toContain(
        "completeOn",
      );
    }
    expect(dataset.tasks?.[0].state).toBeUndefined();
  });
});

describe("R16: moving", () => {
  it("E16.1: Move to a Day, pick 14 May 2027 -> task move with --to=2027-05-14; the picker offers no day before Ivy's today", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 30, 1, 0) });
    const { press, screen, ivy, plumber } = await openTwo();
    const action = actionOn(screen(), "Call the plumber", "Move to a Day");
    expect(action).toMatchObject({ kind: "pick", min: picked(2026, 12, 29) });
    expect(action).not.toHaveProperty("max");

    await press("Call the plumber", "Move to a Day", picked(2027, 5, 14));

    expect(changesIn(ivy)).toEqual([`task move --to=2027-05-14 ${PLUMBER_ID}`]);
    expect(plumber.day).toBe("2027-05-14");
  });

  it("E16.2: Move to Tomorrow, today 2026-12-29 -> task move with --to=2026-12-30", async () => {
    const { press, ivy, passport } = await openTwo();

    await press("Renew the passport", "Move to Tomorrow");

    expect(changesIn(ivy)).toEqual([
      `task move --to=2026-12-30 ${PASSPORT_ID}`,
    ]);
    expect(passport.day).toBe("2026-12-30");
  });

  it("E16.6: Ivy's day turns to 30 Dec after the list was read, then Move to Tomorrow -> the task is on 2026-12-30, the day the message names", async () => {
    const passport: FakeTask = {
      title: "Renew the passport",
      day: "2027-05-14",
    };
    const dataset: FakeDataset = { tasks: [passport] };
    const { control, screen, messages, ivy } = await firstScreen(dataset);
    dataset.today = "2026-12-30";

    control.press(actionOn(screen(), "Renew the passport", "Move to Tomorrow"));
    await until(() => !screen().loading);

    expect(passport.day).toBe("2026-12-30");
    expect(messages.map((message) => message.title)).toEqual([
      "Moved to Wed 30 Dec: Renew the passport",
    ]);
    expect(changesIn(ivy)).toEqual([`task move --to=2026-12-30 ${PLUMBER_ID}`]);
    expect(sectionsIn(screen()).map(({ heading }) => heading)).toEqual([
      "Today · Wed 30 Dec",
    ]);
  });

  it("E16.3: Move to Ideas -> task move with --to=ideas", async () => {
    const { press, ivy, passport } = await openTwo();

    await press("Renew the passport", "Move to Ideas");

    expect(changesIn(ivy)).toEqual([`task move --to=ideas ${PASSPORT_ID}`]);
    expect(passport.day).toBeUndefined();
  });

  it.each([
    ["Europe/Berlin", -120],
    ["America/Los_Angeles", 420],
  ])(
    "E16.4: the Mac is in %s and the picker returns midnight on 14 May -> 2027-05-14",
    (zone, offset) => {
      vi.stubEnv("TZ", zone);
      const midnight = new Date(2027, 4, 14);
      // Otherwise the time zone was not changed, and this would show nothing.
      expect(midnight.getTimezoneOffset()).toBe(offset);

      expect(dayPicked(midnight)).toBe("2027-05-14");
      expect(localMidnight("2027-05-14")).toEqual(midnight);
    },
  );

  it("E16.4: a day that was not picked -> does not compile as a PickedDay", () => {
    // @ts-expect-error only isPickedDay makes one
    const forged: PickedDay = "2027-05-14";

    expect(forged).toBe("2027-05-14");
  });

  it.each([
    ["no date", null],
    ["a date that is none", new Date(NaN)],
    ["a year Ivy has no way to write", new Date(12027, 4, 14)],
  ])("E16.5: the picker gives %s -> no call is made", async (_, date) => {
    for (const title of ["Move to a Day", "Complete on…"]) {
      const { control, screen, ivy, messages } = await openTwo();

      control.press(actionOn(screen(), "Call the plumber", title), date);
      await settle();

      expect(ivy.calls).toHaveLength(READING);
      expect(messages).toEqual([]);
      expect(screen().loading).toBe(false);
    }
  });
});

describe("R17: after an action", () => {
  const COMPLETE = `task complete ${PLUMBER_ID}`;

  it("E17.1, E17.9: Complete on Call the plumber -> Completed: Call the plumber; the old rows stay with the loading bar while the list is read again, then the row is gone", async () => {
    const { press, screens, messages, ivy } = await openTwo();
    const before = screens.length;

    await press("Call the plumber", "Complete");

    expect(messages).toEqual([
      { kind: "success", title: "Completed: Call the plumber" },
    ]);
    expect(ivy.calls.slice(READING)).toHaveLength(1 + READING);
    expect(ivy.calls[READING]).toBe(COMPLETE);
    expect(
      screens.slice(before).map((each) => [each.loading, titlesIn(each)]),
    ).toEqual([
      [true, ["Call the plumber", "Renew the passport"]],
      [false, ["Renew the passport"]],
    ]);
  });

  it("E17.1: a reading is already running, and has today's old answer -> it is dropped, and the row is gone after a new one", async () => {
    holdClock();
    const { control, screen, screens, ivy, passport } = await openTwo();
    await settle();
    passport.time = "14:00";
    const { hold, release } = holdBack();
    ivy.on(`day show ${LAST_DAY}`, { hold });
    await pass(3000);
    expect(ivy.calls).toHaveLength(READING + 2 + READING);
    expect(screen().loading).toBe(true);
    const before = screens.length;

    control.press(actionOn(screen(), "Call the plumber", "Complete"));
    await until(() => changesIn(ivy).length === 1);
    ivy.on(`day show ${LAST_DAY}`, {});
    release();
    await until(() => !screen().loading);

    expect(ivy.calls.slice(ivy.calls.indexOf(COMPLETE) + 1)).toHaveLength(
      READING,
    );
    expect(titlesIn(screen())).toEqual(["Renew the passport"]);
    expect(screens.slice(before).filter((each) => !each.loading)).toHaveLength(
      1,
    );
  });

  it("E17.2: Move to a Day, 14 May 2027 -> Moved to Fri 14 May 2027: Call the plumber; the row is in that section", async () => {
    const { press, screen, said } = await openTwo();

    await press("Call the plumber", "Move to a Day", picked(2027, 5, 14));

    expect(said()).toEqual(["Moved to Fri 14 May 2027: Call the plumber"]);
    expect(
      sectionsIn(screen()).map(({ heading, rows }) => [heading, rows.length]),
    ).toEqual([["Fri 14 May 2027", 2]]);
  });

  it("E17.3: Move to Ideas -> Moved to Ideas: Call the plumber; the row is gone", async () => {
    const { press, screen, said } = await openTwo();

    await press("Call the plumber", "Move to Ideas");

    expect(said()).toEqual(["Moved to Ideas: Call the plumber"]);
    expect(titlesIn(screen())).toEqual(["Renew the passport"]);
  });

  it("E17.4: completing today's Water the plants, every weekday -> after reading again its row is on tomorrow", async () => {
    const plants = (day: string): FakeTask => ({
      title: "Water the plants",
      repeat: WEEKDAYS,
      day,
      calculated: day !== "2026-12-29",
    });
    const { press, screen } = await openTwo({
      tasks: ["2026-12-29", "2026-12-30", "2026-12-31"].map(plants),
    });
    const headings = () => sectionsIn(screen()).map(({ heading }) => heading);
    expect(headings()).toEqual(["Today · Tue 29 Dec"]);

    await press("Water the plants", "Complete");

    expect(headings()).toEqual(["Tomorrow · Wed 30 Dec"]);
  });

  it("E17.5: the task was deleted in Ivy meanwhile -> Ivy's own message, and the list is read again", async () => {
    const tasks: FakeTask[] = [
      { title: "Call the plumber", day: "2026-12-29" },
      { title: "Buy stamps", day: "2026-12-30" },
    ];
    const { press, screen, messages, ivy } = await openTwo({ tasks });
    tasks.shift();

    await press("Call the plumber", "Complete");

    expect(messages).toEqual([{ kind: "failure", title: "Nothing matches." }]);
    expect(ivy.calls).toHaveLength(READING + 1 + READING);
    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
  });

  it("E17.5: Ivy says no in several lines -> the first is the message, the others behind it on one line", async () => {
    const { press, messages, ivy } = await openTwo();
    ivy.on(COMPLETE, {
      refuse: { code: "made-up", message: "Not now.\nBecause.\n  Try later." },
    });

    await press("Call the plumber", "Complete");

    expect(messages).toEqual([
      { kind: "failure", title: "Not now.", detail: "Because. Try later." },
    ]);
  });

  it("E17.6: Ivy never answers a change -> Not confirmed. The list shows what Ivy has now., once the list has been read again and not before", async () => {
    const { control, screen, messages, ivy } = await openTwo();
    // Ivy made the change all the same; only its answer never came.
    ivy.on(COMPLETE, { timeOut: true });
    const { hold, release } = holdBack();
    ivy.on(`day show ${LAST_DAY}`, { hold });

    control.press(actionOn(screen(), "Call the plumber", "Complete"));
    await settle();
    expect(ivy.calls).toHaveLength(READING + 1 + READING);
    expect(messages).toEqual([]);
    release();
    await until(() => !screen().loading);
    await settle();

    expect(messages).toEqual([
      {
        kind: "failure",
        title: "Not confirmed. The list shows what Ivy has now.",
      },
    ]);
    expect(titlesIn(screen())).toEqual(["Renew the passport"]);
    expect(changesIn(ivy)).toHaveLength(1);
  });

  it.each([
    ["Move to a Day", "2027-05-15", "2027-05-15"],
    ["Move to Tomorrow", "2026-12-30", "2026-12-30"],
    ["Move to Ideas", "ideas", undefined],
  ])(
    "E17.6: Ivy never answers %s -> it gets the 15 seconds of a change, then Not confirmed, and the list is read again",
    async (title, to, day) => {
      holdClock();
      const { control, screen, said, ivy, passport } = await openTwo();
      await settle();
      ivy.on(`task move --to=${to} ${PASSPORT_ID}`, holdBack());

      control.press(
        actionOn(screen(), "Renew the passport", title),
        picked(2027, 5, 15),
      );
      // Beyond the 10 seconds a reading call has.
      await pass(14_999);
      expect(ivy.calls).toHaveLength(READING + 1);
      expect(said()).toEqual([]);
      await pass(1);

      expect(said()).toEqual([
        "Not confirmed. The list shows what Ivy has now.",
      ]);
      expect(ivy.calls).toHaveLength(READING + 1 + READING);
      expect(screen().loading).toBe(false);
      expect(passport.day).toBe(day);
    },
  );

  it.each([
    ["Complete", COMPLETE],
    ["Move to Ideas", `task move --to=ideas ${PLUMBER_ID}`],
  ])(
    "E17.6: Ivy never answers %s and has not made the change -> the same message, and the row is still there",
    async (title, command) => {
      const { press, screen, messages, ivy, plumber } = await openTwo();
      // Refused, so nothing changes, and the time runs out before the refusal arrives.
      ivy.on(command, {
        refuse: { code: "made-up", message: "Never seen." },
        timeOut: true,
      });

      await press("Call the plumber", title);

      expect(messages).toEqual([
        {
          kind: "failure",
          title: "Not confirmed. The list shows what Ivy has now.",
        },
      ]);
      expect(titlesIn(screen())).toEqual([
        "Call the plumber",
        "Renew the passport",
      ]);
      expect(plumber).toMatchObject({ day: "2026-12-29" });
      expect(plumber.state).toBeUndefined();
      expect(changesIn(ivy)).toEqual([command]);
    },
  );

  it("E17.6: Ivy never answers a change, and reading again fails too -> the failure screen, and no word about a list", async () => {
    const { press, screen, messages, ivy } = await openTwo();
    ivy.on(COMPLETE, { timeOut: true });
    ivy.on("status", { timeOut: true });

    await press("Call the plumber", "Complete");

    expect(screen().kind).toBe("failed");
    expect(messages).toEqual([]);
  });

  it("E17.7: the change is saved but sync is pending -> Completed (this Mac only): Call the plumber, and the same for a move", async () => {
    const { press, said, ivy } = await openTwo();
    ivy.on(COMPLETE, { sync: "pending" });
    ivy.on(`task move --to=ideas ${PASSPORT_ID}`, { sync: "pending" });

    await press("Call the plumber", "Complete");
    await press("Renew the passport", "Move to Ideas");

    expect(said()).toEqual([
      "Completed (this Mac only): Call the plumber",
      "Moved to Ideas (this Mac only): Renew the passport",
    ]);
  });

  it("E17.8: a second action before the list has been read again -> ignored, while the change runs and while the list is read; the next one after that works", async () => {
    const { control, screen, raycast, ivy, press, plumber, passport } =
      await openTwo();
    const write = holdBack();
    const reading = holdBack();
    ivy.on(COMPLETE, { hold: write.hold });
    ivy.on(`day show ${LAST_DAY}`, { hold: reading.hold });
    const pressAll = () => {
      control.press(actionOn(screen(), "Call the plumber", "Complete"));
      control.press(actionOn(screen(), "Renew the passport", "Complete"));
      control.press(actionOn(screen(), "Renew the passport", "Open in Ivy"));
      control.press(
        actionOn(screen(), "Renew the passport", "Move to a Day"),
        picked(2027, 5, 15),
      );
    };

    // All in one go, before anything could answer.
    pressAll();
    await settle();
    pressAll();
    write.release();
    await settle();
    expect(ivy.calls).toHaveLength(READING + 1 + READING);
    pressAll();
    reading.release();
    await until(() => !screen().loading);
    await settle();

    expect(changesIn(ivy)).toEqual([COMPLETE]);
    expect(raycast).toEqual([]);
    expect(plumber.state).toBe("completed");
    expect(passport.state).toBeUndefined();

    await press("Renew the passport", "Complete");
    expect(passport.state).toBe("completed");
  });

  it("E17.10: the action worked but reading again fails -> its message, then the failure screen instead of the old rows; once Ivy answers, actions work again", async () => {
    const { control, press, screen, said, ivy } = await openTwo();
    ivy.on("task search q", { timeOut: true });

    await press("Call the plumber", "Complete");

    expect(said()).toEqual(["Completed: Call the plumber"]);
    expect(screen()).toMatchObject({
      kind: "failed",
      title: "Ivy did not answer in time.",
    });

    ivy.on("task search q", {});
    control.tryAgain();
    await until(() => !screen().loading);
    await press("Renew the passport", "Complete");
    expect(said()).toHaveLength(2);
  });

  it("E17.11: Move to Tomorrow on Call the plumber, today 2026-12-29 -> Moved to Wed 30 Dec: Call the plumber", async () => {
    const { press, said } = await openTwo();

    await press("Call the plumber", "Move to Tomorrow");

    expect(said()).toEqual(["Moved to Wed 30 Dec: Call the plumber"]);
  });

  it("E17.12: Complete on…, 28 Dec picked, on Renew the passport -> Completed on Mon 28 Dec: Renew the passport", async () => {
    const { press, said } = await openTwo();

    await press("Renew the passport", "Complete on…", picked(2026, 12, 28));

    expect(said()).toEqual(["Completed on Mon 28 Dec: Renew the passport"]);
  });

  it("E17.1, E17.5, E5.6: agenda.tsx -> shows each message with its detail, a failure as one", async () => {
    expect(await projectFile("src/agenda.tsx")).toMatch(
      /kind === "failure" \? Toast\.Style\.Failure : Toast\.Style\.Success;\s+void showToast\(\{ style, title, message: detail \}\)/,
    );
  });
});

describe("R19: saying what can be missing", () => {
  // Line breaks in the README are only layout.
  const readme = async () =>
    (await projectFile("README.md")).replace(/\s+/g, " ");
  const REPEATING =
    /repeating tasks more than two months away can be missing,? or show a later date than their next one/i;
  const NO_LETTER =
    /no interest, more than two months away, can be missing when no word in its title starts with a Latin letter or a digit/i;

  async function command() {
    const manifest = JSON.parse(await projectFile("package.json"));
    return manifest.commands.find(
      (each: { name: string }) => each.name === "agenda",
    );
  }

  it("E19.1: a repeating task more than 62 days away whose date is not stored -> not in the list; README and description say so, the list does not", async () => {
    const { screen } = await firstScreen({
      tasks: [
        { title: "Call the plumber", day: "2026-12-29" },
        {
          title: "Pay the rent",
          day: "2027-03-02",
          repeat: MONTHLY,
          calculated: true,
        },
      ],
    });

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(JSON.stringify(screen())).not.toMatch(/missing/i);
    expect(await readme()).toMatch(REPEATING);
    expect((await command()).mode).toBe("view");
    expect((await command()).description).toMatch(REPEATING);
  });

  it("E19.2: ✈️, no interest, on 2031-03-01 -> not in the list; README and description say so", async () => {
    const { screen } = await firstScreen({
      tasks: [{ title: "✈️", day: "2031-03-01" }],
    });

    expect(screen().kind).toBe("empty");
    expect(await readme()).toMatch(NO_LETTER);
    expect((await command()).description).toContain(
      "more than two months away",
    );
    expect((await command()).description).toContain(
      "A task that far away with no interest can be missing when no word in its title starts with a Latin letter or a digit.",
    );
  });

  it("E19.3: Change the filter, every 3 months, calculated for 2027-03-05 and stored for 2027-06-05 -> one row on the later date; README and description say so", async () => {
    const filter = {
      title: "Change the filter",
      repeat: "FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=5",
    };
    const { screen } = await firstScreen({
      tasks: [
        { ...filter, day: "2027-03-05", calculated: true },
        { ...filter, day: "2027-06-05" },
      ],
    });

    expect(sectionsIn(screen()).map(({ heading }) => heading)).toEqual([
      "Sat 5 Jun 2027",
    ]);
    expect(rowsIn(screen())).toHaveLength(1);
    expect(await readme()).toMatch(REPEATING);
    expect((await command()).description).toMatch(REPEATING);
  });
});

describe("R20: an open list keeps up with Ivy", () => {
  const CHANGES = "changes --since=token-1";
  /** What one check asks when nothing changed. */
  const CHECK = ["status", CHANGES];
  const checksIn = (ivy: FakeIvy) =>
    ivy.calls.filter((call) => call.startsWith("changes --since"));

  /** An open list with the clock in our hands. */
  async function openList(behaviours: Record<string, FakeBehaviour> = {}) {
    holdClock();
    const plumber: FakeTask = {
      title: "Call the plumber",
      day: "2026-12-29",
    };
    const dataset: FakeDataset = {
      tasks: [plumber, { title: "Buy stamps", day: "2026-12-30" }],
    };
    const agenda = await firstScreen(dataset, behaviours);
    await settle();
    return { ...agenda, dataset, plumber };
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
    expect(checksIn(ivy)).toEqual([CHANGES, "changes --since=token-2"]);
  });

  it("E20.2: nothing changed in Ivy -> two small calls every 3 seconds, no new reading, and the list does not move", async () => {
    const { control, screens, ivy } = await openList();
    const before = control.state();
    const shown = screens.length;

    await pass(2999);
    expect(ivy.calls).toHaveLength(READING);
    await pass(1);
    expect(ivy.calls.slice(READING)).toEqual(CHECK);
    await pass(3000);
    await pass(3000);

    expect(ivy.calls.slice(READING)).toEqual([...CHECK, ...CHECK, ...CHECK]);
    expect(control.state()).toBe(before);
    expect(screens).toHaveLength(shown);
  });

  it("E20.1: nothing was planned, then Buy stamps is, in Ivy -> its row appears", async () => {
    holdClock();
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
    await settle();
    expect(ivy.calls).toHaveLength(READING);

    await pass(3000);

    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
    expect(checksIn(ivy)).toHaveLength(1);
  });

  it("E20.4: the check fails because Command-Line Access was turned off -> that failure instead of the rows", async () => {
    const { screen, ivy, dataset } = await openList();

    dataset.access = "off";
    await pass(3000);

    expect(screen()).toMatchObject({
      kind: "failed",
      title: "Turn on Command-Line Access in Ivy › Settings › General",
    });
    // The check's, and that of the reading after it.
    expect(ivy.calls.slice(READING)).toEqual(["status", "status"]);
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
    "E20.4: the check's reply to changes %s -> everything is read again, and the list stays when that works",
    async (_, behaviour) => {
      const { screen, ivy } = await openList({ [CHANGES]: behaviour });

      await pass(3000);

      expect(ivy.calls).toHaveLength(READING + 2 + READING);
      expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
    },
  );

  it.each([
    ["times out", { timeOut: true }],
    ["has no today", { edit: (data) => delete data.today }],
    ["has no dayState", { edit: (data) => delete data.dayState }],
    ["has a new dayState", { edit: (data) => (data.dayState = "paused") }],
  ] as [string, FakeBehaviour][])(
    "E20.4: the check's reply to status %s, once -> everything is read again, and the list stays",
    async (_, behaviour) => {
      const { screen, ivy } = await openList();
      ivy.on("status", { ...behaviour, after: () => ivy.on("status", {}) });

      await pass(3000);

      expect(ivy.calls).toHaveLength(READING + 1 + READING);
      expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
    },
  );

  it("E20.5: a reading is running, the first one or a later one -> no check until it is done", async () => {
    holdClock();
    const plumber: FakeTask = { title: "Call the plumber", day: "2026-12-29" };
    const ivy = fakeIvy({ tasks: [plumber] });
    const first = holdBack();
    ivy.on(`day show ${LAST_DAY}`, { hold: first.hold });
    openAgenda(ivy);
    await settle();

    // Below 10 seconds: there the call would run out of time.
    await pass(9000);
    expect(ivy.calls).toHaveLength(READING);

    const second = holdBack();
    first.release();
    await settle();
    ivy.on(`day show ${LAST_DAY}`, { hold: second.hold });
    plumber.time = "14:00";
    await pass(3000);
    expect(ivy.calls).toHaveLength(READING + 2 + READING);
    await pass(9000);
    expect(ivy.calls).toHaveLength(READING + 2 + READING);

    second.release();
    await settle();
    await pass(3000);
    expect(checksIn(ivy)).toHaveLength(2);
  });

  it("E20.5: a check is running -> no second one and no reading beside it", async () => {
    const { hold, release } = holdBack();
    const { ivy } = await openList({ [CHANGES]: { hold } });

    await pass(3000);
    await pass(9000);

    expect(ivy.calls.slice(READING)).toEqual(CHECK);
    release();
  });

  it("E20.5: an action is running -> no check until it and the reading after it are done", async () => {
    const { control, screen, ivy } = await openList();
    const write = holdBack();
    const reading = holdBack();
    ivy.on(`task complete ${PLUMBER_ID}`, { hold: write.hold });
    ivy.on(`day show ${LAST_DAY}`, { hold: reading.hold });

    control.press(actionOn(screen(), "Call the plumber", "Complete"));
    // Below 15 seconds: there the change would run out of time.
    await pass(14_000);
    expect(ivy.calls).toHaveLength(READING + 1);
    write.release();
    await settle();
    await pass(9000);
    expect(ivy.calls).toHaveLength(READING + 1 + READING);
    expect(checksIn(ivy)).toEqual([]);
    reading.release();
    await settle();

    await pass(3000);
    expect(ivy.calls.slice(-2)).toEqual(["status", "changes --since=token-2"]);
  });

  /** An open list, and the date picker of Move to a Day open for Call the plumber. */
  async function openPicker() {
    const agenda = await openList();
    const action = actionOn(
      agenda.screen(),
      "Call the plumber",
      "Move to a Day",
    );
    const pick = () => agenda.control.press(action, new Date(2027, 4, 14));
    return { ...agenda, pick };
  }

  it("E20.6: the date picker is open for Call the plumber, which is moved in Ivy meanwhile, and a day is picked once the list has been read again -> nothing is changed, and Changed in Ivy meanwhile: Call the plumber", async () => {
    // Moved to another day, and to Ideas.
    for (const day of ["2026-12-31", undefined]) {
      const { screen, messages, ivy, plumber, pick } = await openPicker();
      plumber.day = day;
      await pass(3000);
      const before = ivy.calls.length;

      pick();
      await settle();

      expect(messages).toEqual([
        {
          kind: "failure",
          title: "Changed in Ivy meanwhile: Call the plumber",
        },
      ]);
      expect(ivy.calls).toHaveLength(before);
      expect(plumber.day).toBe(day);
      expect(screen().loading).toBe(false);
    }
  });

  it("E20.16: the same, but the day is picked before the list has been read again -> the day picked wins over the change in Ivy", async () => {
    const { messages, ivy, plumber, pick } = await openPicker();
    plumber.day = "2026-12-31";
    await pass(2999);
    expect(ivy.calls).toHaveLength(READING);

    pick();
    await settle();

    expect(plumber.day).toBe("2027-05-14");
    expect(messages.map((message) => message.title)).toEqual([
      "Moved to Fri 14 May 2027: Call the plumber",
    ]);
  });

  it("E20.6: another task is changed in Ivy while the picker is open -> the day picked counts, for the task it was opened for", async () => {
    const { messages, ivy, dataset, plumber, pick } = await openPicker();
    // The rows move: another task takes the first place.
    dataset.tasks?.unshift({
      title: "Feed the cat",
      day: "2026-12-29",
      id: "d0000000-0000-4000-8000-000000000009",
    });
    await pass(3000);

    pick();
    await settle();

    expect(changesIn(ivy)).toEqual([`task move --to=2027-05-14 ${PLUMBER_ID}`]);
    expect(plumber.day).toBe("2027-05-14");
    expect(messages.map((message) => message.title)).toEqual([
      "Moved to Fri 14 May 2027: Call the plumber",
    ]);
  });

  it("E20.6: reading Ivy has failed behind the open picker, then a day is picked -> nothing is changed, and a message says so and why", async () => {
    const { messages, ivy, dataset, plumber, pick } = await openPicker();
    dataset.access = "off";
    await pass(3000);

    pick();
    await settle();

    expect(changesIn(ivy)).toEqual([]);
    expect(plumber.day).toBe("2026-12-29");
    expect(messages).toEqual([
      {
        kind: "failure",
        title: "Not changed: Call the plumber",
        detail: "Turn on Command-Line Access in Ivy › Settings › General",
      },
    ]);
  });

  it("E20.7: Ivy changes while the list is still being read -> the next check finds it", async () => {
    holdClock();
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
    await pass(60_000);

    expect(ivy.calls).toHaveLength(READING);
  });

  it("E20.8: it is closed in the middle of a check that finds a change -> no reading starts, and nothing is shown", async () => {
    const { hold, release } = holdBack();
    const { control, screens, ivy, plumber } = await openList({
      [CHANGES]: { hold },
    });
    delete plumber.day;
    await pass(3000);
    const shown = screens.length;

    control.stop();
    release();
    await settle();
    await pass(60_000);

    expect(ivy.calls.slice(READING)).toEqual(CHECK);
    expect(screens).toHaveLength(shown);
  });

  it.each([
    ["works", {}],
    ["fails", { timeOut: true }],
  ] as [string, FakeBehaviour][])(
    "E20.8: it is closed in the middle of a reading that then %s -> nothing is shown and no check follows",
    async (_, behaviour) => {
      holdClock();
      const ivy = fakeIvy({});
      const { hold, release } = holdBack();
      ivy.on(`day show ${LAST_DAY}`, { ...behaviour, hold });
      const { control, screens } = openAgenda(ivy);
      await settle();
      const shown = screens.length;

      control.stop();
      release();
      await settle();
      await pass(60_000);

      expect(ivy.calls).toHaveLength(READING);
      expect(screens).toHaveLength(shown);
      expect(control.state()).toEqual({ kind: "loading" });
    },
  );

  it("E20.8: it is closed while calls of its reading are waiting -> none of them starts", async () => {
    const ivy = fakeIvy({});
    const { reached, releaseQ, releaseOthers } = holdQToX(ivy);
    const { control } = openAgenda(ivy);
    await reached;

    control.stop();
    releaseQ();
    releaseOthers();
    await settle();

    expect(ivy.calls.at(-1)).toBe("task search x");
  });

  it("E20.8: it is closed the moment the list appears -> no check follows", async () => {
    holdClock();
    const ivy = fakeIvy({});
    const { control, screen } = openAgenda(ivy);
    control.subscribe(() => {
      if (control.state().kind === "list") control.stop();
    });
    await settle();
    expect(screen().kind).toBe("empty");

    await pass(60_000);

    expect(ivy.calls).toHaveLength(READING);
  });

  it("E20.8: it is closed in the middle of a change -> the change is made, but no message, no reading and no further action", async () => {
    const { control, screen, screens, messages, ivy, plumber } =
      await openList();
    const { hold, release } = holdBack();
    ivy.on(`task complete ${PLUMBER_ID}`, { hold });
    const complete = actionOn(screen(), "Call the plumber", "Complete");
    control.press(complete);
    await settle();
    const shown = screens.length;

    control.stop();
    release();
    await settle();
    control.press(complete);
    await pass(60_000);

    expect(plumber.state).toBe("completed");
    expect(ivy.calls).toHaveLength(READING + 1);
    expect(messages).toEqual([]);
    expect(screens).toHaveLength(shown);
  });

  it("E20.8: it is closed while a change still waits for its turn -> the change never starts", async () => {
    const { control, screen, ivy, plumber } = await openList();
    plumber.time = "14:00";
    const { reached, releaseQ, releaseOthers } = holdQToX(ivy);
    await vi.advanceTimersByTimeAsync(3000);
    await reached;
    control.press(actionOn(screen(), "Call the plumber", "Complete"));

    control.stop();
    releaseQ();
    releaseOthers();
    await settle();

    expect(changesIn(ivy)).toEqual([]);
    expect(plumber.state).toBeUndefined();
  });

  it.each([
    ["opens", async () => {}],
    ["cannot be opened", noSuchApp],
  ])(
    "E20.8: it is closed while Ivy is being opened, and Ivy %s -> no window is closed any more, and no message",
    async (_, outcome) => {
      const { hold, release } = holdBack();
      const ivy = fakeIvy({
        tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
      });
      const { control, screen, raycast, messages } = openAgenda(
        ivy,
        async () => {
          await hold;
          await outcome();
        },
      );
      await until(() => !screen().loading);
      control.press(actionOn(screen(), "Call the plumber", "Open in Ivy"));
      await settle();

      control.stop();
      release();
      await settle();

      expect(raycast).toEqual([
        `open deeplink://action/${PLUMBER_ID} with Ivy`,
      ]);
      expect(messages).toEqual([]);
    },
  );

  it("E20.8: Try Again after closing -> no reading", async () => {
    holdClock();
    const { control, screens, ivy } = await firstScreen({ access: "off" });
    const shown = screens.length;

    control.stop();
    control.tryAgain();
    await pass(60_000);

    expect(ivy.calls).toEqual(["status"]);
    expect(screens).toHaveLength(shown);
  });

  it("E20.2: started, stopped and started again at once, as React does in development -> one reading to the end and one check every 3 seconds", async () => {
    holdClock();
    const ivy = fakeIvy({});
    const { control, screen } = openAgenda(ivy);
    control.stop();
    control.start();
    await settle();
    expect(screen().kind).toBe("empty");
    // The first start got as far as `status`.
    expect(ivy.calls).toHaveLength(1 + READING);

    await pass(3000);

    expect(ivy.calls.slice(1 + READING)).toEqual(CHECK);
  });

  const headingsIn = (screen: AgendaScreen) =>
    sectionsIn(screen).map((section) => section.heading);

  it("E20.9: Ivy's day turns from 29 to 30 Dec while the list is open, and nothing else changes -> at most 5 seconds later the list starts with Today · Wed 30 Dec", async () => {
    const { screen, ivy, dataset } = await openList();
    expect(headingsIn(screen())).toEqual([
      "Today · Tue 29 Dec",
      "Tomorrow · Wed 30 Dec",
    ]);

    dataset.today = "2026-12-30";
    await pass(5000);

    expect(headingsIn(screen())).toEqual(["Today · Wed 30 Dec"]);
    expect(titlesIn(screen())).toEqual(["Buy stamps"]);
    // The token alone would not have shown it.
    await pass(3000);
    expect(ivy.calls.slice(-2)).toEqual(CHECK);
  });

  it("E20.9: Ivy's day turns between status and changes of the first reading -> the first check finds it", async () => {
    holdClock();
    const dataset: FakeDataset = {
      tasks: [
        { title: "Call the plumber", day: "2026-12-29" },
        { title: "Buy stamps", day: "2026-12-30" },
      ],
    };
    const { screen } = await firstScreen(dataset, {
      status: { after: () => (dataset.today = "2026-12-30") },
    });
    expect(headingsIn(screen())[0]).toBe("Today · Tue 29 Dec");

    await pass(3000);

    expect(headingsIn(screen())).toEqual(["Today · Wed 30 Dec"]);
  });

  it("E20.10: one call of an automatic reading fails -> the failure, and 3 seconds later the list is back without a key press", async () => {
    const { screen, screens, ivy, plumber } = await openList();
    const before = screens.length;
    plumber.time = "14:00";
    ivy.on("task search q", { timeOut: true });

    await pass(3000);
    expect(screen()).toMatchObject({
      kind: "failed",
      title: "Ivy did not answer in time.",
    });

    ivy.on("task search q", {});
    await pass(2999);
    expect(screen().kind).toBe("failed");
    await pass(1);

    expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
    expect(screens.slice(before).map((each) => each.kind)).toEqual([
      "list",
      "failed",
      "list",
    ]);
  });

  it("E20.10: the first reading after opening fails -> the list comes by itself once Ivy answers", async () => {
    holdClock();
    const dataset: FakeDataset = {
      access: "off",
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    };
    const { screen } = await firstScreen(dataset);
    expect(screen().kind).toBe("failed");

    dataset.access = "on";
    await pass(3000);

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
  });

  const WAITS = [3, 6, 12, 24, 48, 60, 60, 60];

  it("E20.11: Ivy keeps failing -> 3, 6, 12, 24, 48, then always 60 seconds from try to try, with the failure on screen all the time; a try that works brings the 3 seconds back", async () => {
    holdClock();
    const dataset: FakeDataset = {
      access: "off",
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    };
    const { screen, screens, ivy } = await firstScreen(dataset);
    const failure = screen();
    const before = screens.length;
    for (const seconds of WAITS) {
      const tries = ivy.calls.length;
      await pass(seconds * 1000 - 1);
      expect(ivy.calls.length - tries, `before ${seconds} s`).toBe(0);
      await pass(1);
      expect(ivy.calls.length - tries, `after ${seconds} s`).toBe(1);
    }
    for (const each of screens.slice(before)) expect(each).toEqual(failure);

    dataset.access = "on";
    await pass(60_000);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    const listed = ivy.calls.length;
    await pass(3000);
    expect(ivy.calls.slice(listed)).toEqual(CHECK);

    dataset.access = "off";
    await pass(3000);
    const failed = ivy.calls.length;
    await pass(3000);
    expect(ivy.calls.slice(failed)).toEqual(["status"]);
  });

  it("E20.12: Try Again while the next try is a minute away -> a new reading at once, and the waiting one is not made as well", async () => {
    holdClock();
    const dataset: FakeDataset = {
      access: "off",
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    };
    const { control, screen, ivy } = await firstScreen(dataset);
    for (const seconds of WAITS) await pass(seconds * 1000);
    const before = ivy.calls.length;

    dataset.access = "on";
    control.tryAgain();
    expect(screen().kind).toBe("reading");
    await settle();

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(ivy.calls.length - before).toBe(READING);

    // Over the minute the waiting one had left, there are the usual checks and nothing else.
    const listed = ivy.calls.length;
    for (let check = 0; check < 20; check += 1) await pass(3000);
    expect(ivy.calls.length - listed).toBe(20 * CHECK.length);
  });

  it("E20.12: Try Again while a try by itself is running -> a new reading at once, and the old one no longer counts", async () => {
    holdClock();
    const { control, screen, ivy } = await firstScreen(
      { tasks: [{ title: "Call the plumber", day: "2026-12-29" }] },
      { status: { timeOut: true } },
    );
    const { hold, release } = holdBack();
    ivy.on("status", { hold, timeOut: true });
    await pass(3000);
    expect(screen().kind).toBe("failed");
    expect(ivy.calls).toEqual(["status", "status"]);

    ivy.on("status", {});
    control.tryAgain();
    await settle();
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    release();
    await settle();

    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    expect(ivy.calls).toHaveLength(2 + READING);
  });

  it("E20.13: only the check keeps failing -> the list stays and the waits grow; a check that is answered brings the 3 seconds back", async () => {
    const { screen, ivy } = await openList({ [CHANGES]: { timeOut: true } });
    // The first check, 3 seconds after a reading that worked. The waits after failures begin with it.
    await pass(3000);
    expect(checksIn(ivy)).toHaveLength(1);

    for (const seconds of WAITS) {
      const checks = checksIn(ivy).length;
      await pass(seconds * 1000 - 1);
      expect(checksIn(ivy).length - checks, `before ${seconds} s`).toBe(0);
      await pass(1);
      expect(checksIn(ivy).length - checks, `after ${seconds} s`).toBe(1);
      expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
    }

    ivy.on(CHANGES, {});
    await pass(60_000);
    const answered = ivy.calls.length;
    await pass(3000);
    expect(ivy.calls.slice(answered)).toEqual(CHECK);
  });

  /** An open list whose checks have failed for about two minutes, while the readings after them worked. */
  async function afterFailedChecks() {
    const agenda = await openList({ [CHANGES]: { timeOut: true } });
    for (const seconds of [3, 3, 6, 12, 24, 48]) await pass(seconds * 1000);
    expect(checksIn(agenda.ivy)).toHaveLength(6);
    expect(agenda.screen().kind).toBe("list");
    return agenda;
  }

  it("E20.14: the check failed for two minutes, then works and finds a change, and the reading after it fails once -> the next try 3 seconds later", async () => {
    const { screen, ivy, plumber } = await afterFailedChecks();
    ivy.on(CHANGES, {});
    plumber.time = "14:00";
    ivy.on("task search q", { timeOut: true });
    await pass(60_000);
    expect(screen().kind).toBe("failed");
    ivy.on("task search q", {});

    await pass(2999);
    expect(screen().kind).toBe("failed");
    await pass(1);

    expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
  });

  it("E20.14: the check failed for two minutes, then Ivy fails altogether -> 3 and 6 seconds between the first tries", async () => {
    const { screen, ivy, dataset } = await afterFailedChecks();
    dataset.access = "off";
    await pass(60_000);
    expect(screen().kind).toBe("failed");

    for (const seconds of [3, 6]) {
      const tries = ivy.calls.length;
      await pass(seconds * 1000 - 1);
      expect(ivy.calls.length - tries, `before ${seconds} s`).toBe(0);
      await pass(1);
      expect(ivy.calls.length - tries, `after ${seconds} s`).toBe(1);
    }
  });
});

describe("R20: Begin Day", () => {
  it("E20.15: Begin Day is pressed in Ivy while the list is open, and the token stays the same -> at most 5 seconds later Call the plumber, on today, has no Complete on… any more", async () => {
    holdClock();
    const dataset: FakeDataset = {
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    };
    const { screen, ivy } = await firstScreen(dataset);
    const titles = () =>
      rowsIn(screen())[0].actions.map((action) => action.title);
    expect(titles()).toContain("Complete on…");

    dataset.dayState = "going";
    await pass(5000);

    expect(titles()).not.toContain("Complete on…");
    // The token alone would not have shown it, and one reading is enough.
    await pass(3000);
    expect(ivy.calls.slice(-2)).toEqual(["status", "changes --since=token-1"]);
    expect(ivy.calls).toHaveLength(READING + 1 + READING + 2);
  });
});

describe("R21: Ivy isn't running", () => {
  const plumber = { title: "Call the plumber", day: "2026-12-29" };
  const ROW = {
    title: "Ivy isn't running",
    subtitle: "Changes from other devices may be missing",
    noResults: {
      title: "No Results",
      description:
        "Ivy isn't running\nChanges from other devices may be missing",
    },
  };
  const OPEN_IVY =
    /const openIvy = \(\s+<ActionPanel>\s+<Action\.Open\s+title="Open Ivy"\s+icon=\{Icon\.\w+\}\s+target=\{IVY_APP\}\s+\/>\s+<\/ActionPanel>\s+\);/;
  const noticeIn = (screen: AgendaScreen) =>
    "notice" in screen ? screen.notice : undefined;

  it("E21.1: Ivy isn't running, Call the plumber on today -> the row says so, above the sections, and the list is as ever", async () => {
    const { screen } = await firstScreen({
      appRunning: false,
      tasks: [plumber],
    });

    expect(noticeIn(screen())).toEqual(ROW);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
    // Drawn before the sections.
    expect(await projectFile("src/agenda.tsx")).toMatch(
      /case "list":\s+return \(\s+<>\s+\{screen\.notice && drawNotice\(screen\.notice\)\}\s+\{screen\.sections/,
    );
  });

  it("E21.2: Ivy is running -> no such row, with planned tasks or without", async () => {
    for (const tasks of [[plumber], []]) {
      const { screen } = await firstScreen({ appRunning: true, tasks });

      expect(noticeIn(screen())).toBeUndefined();
    }
  });

  it("E21.3: Ivy is quit while the list is open -> the row appears at most 5 seconds later", async () => {
    holdClock();
    const dataset: FakeDataset = { tasks: [plumber] };
    const { screen } = await firstScreen(dataset);
    expect(noticeIn(screen())).toBeUndefined();

    dataset.appRunning = false;
    await pass(5000);

    expect(noticeIn(screen())).toEqual(ROW);
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);
  });

  it("E21.4: Ivy is started while the list is open -> the row is gone at most 5 seconds later, and what iCloud brings after that is found by the usual checks", async () => {
    holdClock();
    const tasks: FakeTask[] = [plumber, { title: "Buy stamps" }];
    const dataset: FakeDataset = { appRunning: false, tasks };
    const { screen } = await firstScreen(dataset);
    expect(noticeIn(screen())).toEqual(ROW);

    dataset.appRunning = true;
    await pass(5000);
    expect(noticeIn(screen())).toBeUndefined();
    expect(titlesIn(screen())).toEqual(["Call the plumber"]);

    tasks[1].day = "2026-12-30";
    await pass(5000);
    expect(titlesIn(screen())).toEqual(["Call the plumber", "Buy stamps"]);
  });

  it("E21.5: Ivy isn't running and nothing is planned -> the heading Nothing planned with the row below it", async () => {
    const { screen } = await firstScreen({ appRunning: false });

    expect(screen()).toEqual({
      kind: "empty",
      loading: false,
      title: "Nothing planned",
      notice: { heading: "Nothing planned", ...ROW },
    });
    expect(await projectFile("src/agenda.tsx")).toMatch(
      /case "empty":\s+if \(screen\.notice\) return drawNotice\(screen\.notice\);/,
    );
  });

  it("E21.6: Ivy isn't running, and the first reading still runs or has failed -> the loading and the failure screen without the row", async () => {
    const { screen, screens } = await firstScreen(
      { appRunning: false, tasks: [plumber] },
      { "task search q": { timeOut: true } },
    );

    expect(screens[0].kind).toBe("reading");
    expect(screen().kind).toBe("failed");
    expect(JSON.stringify(screens)).not.toContain(ROW.title);
  });

  it("E21.7: Return on the row -> agenda.tsx opens Ivy itself with Raycast's own action, which closes the window; the app is the one all calls go to", async () => {
    const command = await projectFile("src/agenda.tsx");

    // The only action of the row, so Return runs it.
    expect(command).toMatch(OPEN_IVY);
    expect(command).toMatch(/<List\.Item\s[^>]*actions=\{openIvy\}/);
    expect(command).toMatch(/title=\{notice\.title\}/);
    expect(command).toMatch(/subtitle=\{notice\.subtitle\}/);
    expect(IVY_APP).toBe("/Applications/Ivy.app");
  });

  it("E21.8: whether Ivy runs or not -> the same calls in a reading and in a check, and none of them syncs", async () => {
    holdClock();
    const calls: string[][] = [];
    for (const appRunning of [true, false]) {
      const { control, ivy } = await firstScreen({
        appRunning,
        tasks: [plumber],
      });
      await pass(3000);
      control.stop();
      calls.push(ivy.calls);
    }

    expect(calls[0]).toHaveLength(READING + 2);
    expect(calls[1]).toEqual(calls[0]);
    expect(calls.flat().filter((call) => /sync/.test(call))).toEqual([]);
  });

  it.each([
    ["E21.9: Ivy isn't running, Call the plumber is planned", [plumber]],
    ["E21.10: Ivy isn't running, nothing is planned", []],
  ])(
    "%s, and what is typed matches nothing -> No Results with the warning below it, and Return opens Ivy",
    async (_, tasks) => {
      const { screen } = await firstScreen({ appRunning: false, tasks });

      expect(noticeIn(screen())?.noResults).toEqual(ROW.noResults);
      // Raycast draws an `EmptyView` beside rows only when none of them matches.
      const command = await projectFile("src/agenda.tsx");
      expect(command).toMatch(
        /<List\.EmptyView\s+icon=\{Icon\.\w+\}\s+title=\{notice\.noResults\.title\}\s+description=\{notice\.noResults\.description\}\s+actions=\{openIvy\}\s+\/>/,
      );
      expect(command).toMatch(OPEN_IVY);
    },
  );
});
