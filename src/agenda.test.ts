import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type FakeBehaviour,
  type FakeDataset,
  type FakeIvy,
  fakeIvy,
} from "../test-fixtures/fake-ivy";
import {
  type AgendaReading,
  type AgendaRun,
  type PlannedTask,
  readAgenda,
} from "./agenda-read";
import { run } from "./lib/ivy";

// Spec: docs/specs/agenda.examples.md. Every test name starts with its example ID and copies its expected values from
// there. The tests go through `readAgenda` and the real adapter; only the process behind it is invented.
//
// Every task, interest and date here is made up.

/** The real adapter with an invented Ivy behind it. Make it once per test: a queue belongs to one `run`. */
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

afterEach(() => {
  vi.useRealTimers();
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

  it("E2.8: reading runs at most 8 calls at a time", async () => {
    const ivy = fakeIvy({});

    await readAgenda(connect(ivy));

    expect(ivy.calls).toHaveLength(47);
    expect(ivy.mostAtOnce()).toBe(8);
  });

  it("E2.8: Try Again while 7 calls of the failed reading still run -> still at most 8 at a time", async () => {
    const ivy = fakeIvy({
      tasks: [{ title: "Call the plumber", day: "2026-12-29" }],
    });
    const agendaRun = connect(ivy);
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    ivy.on("task search q", { timeOut: true });
    for (const character of "rstuvwx") {
      ivy.on(`task search ${character}`, { hold });
    }
    const first = await readAgenda(agendaRun);
    expect(first.kind).toBe("unreadable");
    expect(ivy.calls.length - ivy.ended()).toBe(7);

    ivy.on("task search q", {});
    const second = readAgenda(agendaRun);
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
    let giveUp = () => {};
    const hold = new Promise<void>((resolve) => (giveUp = resolve));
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
    ["status, unknown dayState", "status", (d) => (d.dayState = "paused")],
    ["changes, no token", "changes", (d) => delete d.token],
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
    ["day, no id", "day show 2027-01-01", (d) => delete d.items[0].id],
    ["day, no title", "day show 2027-01-01", (d) => delete d.items[0].title],
    ["day, no state", "day show 2027-01-01", (d) => delete d.items[0].state],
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
});
