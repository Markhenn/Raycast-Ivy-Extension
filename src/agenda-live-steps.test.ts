import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";

import { agendaLiveSteps, type Item } from "../test-fixtures/agenda-live-steps";
import {
  type FakeDataset,
  type FakeIvy,
  type FakeTask,
  fakeIvy,
} from "../test-fixtures/fake-ivy";
import { addDays } from "./agenda-day";
import { run } from "./lib/ivy";

// R22 of docs/specs/agenda.examples.md: the steps of the live write test, run against the invented Ivy. This is where its
// guards are shown to hold, because the live test itself runs only when Mark says so. What the invented Ivy answers to a
// change is not measured, so nothing here says how the real one behaves.
//
// Every task, interest and date here is made up.

const TODAY = "2026-12-29";
const TOMORROW = "2026-12-30";
const MOVED_TO = "2027-01-07";
const PLUMBER = "Call the plumber";
const PLUMBER_ID = "d0000000-0000-4000-8000-000000000001";
const RUN = "7";
const OWN = `[TEST] raycast-ivy-live-${RUN}-`;

/** A series as Ivy shows it: today's date is stored, the others are calculated. */
const daily = (title: string, more: Partial<FakeTask> = {}): FakeTask[] =>
  Array.from({ length: 63 }, (_, offset) => ({
    title,
    day: addDays(TODAY, offset),
    repeat: "FREQ=DAILY",
    interest: "Health",
    time: "09:00",
    calculated: offset > 0,
    ...more,
  }));

const marksFour = () =>
  [1, 2, 3, 4].flatMap((number) => daily(`[TEST] Repeat ${number}`));

/** The steps with the real adapter, and an invented Ivy behind it. */
const connect = (ivy: FakeIvy, lines: string[]) =>
  agendaLiveSteps({
    ivy: (call) => run(call, { exec: ivy.exec }),
    say: (line) => lines.push(line),
    runName: RUN,
  });

function start(tasks: FakeTask[], more: FakeDataset = {}) {
  const plumber: FakeTask = { id: PLUMBER_ID, title: PLUMBER, day: TODAY };
  const dataset = {
    interests: ["Health"],
    tasks: [plumber, ...tasks],
    ...more,
  };
  const ivy = fakeIvy(dataset);
  const lines: string[] = [];
  const live = connect(ivy, lines);
  /** Every command that is not one of the reading ones. */
  const changes = () =>
    ivy.calls.filter(
      (call) =>
        !/^(status|changes|interest list|day show|task search|task show|journal list)\b/.test(
          call,
        ),
    );
  const find = (title: string, day: string) => {
    const task = dataset.tasks.find((t) => t.title === title && t.day === day);
    if (!task?.id) throw new Error("no such task in the dataset");
    return { ...task, id: task.id };
  };
  return { ivy, live, lines, changes, find, dataset };
}

/** Every step in the order of the live test. */
async function wholeRun(live: ReturnType<typeof start>["live"]) {
  const results = {
    laterToday: await live.completeOneOffOn("a later day", "today"),
    laterYesterday: await live.completeOneOffOn("a later day", "yesterday"),
    todayToday: await live.completeOneOffOn("today", "today"),
    todayYesterday: await live.completeOneOffOn("today", "yesterday"),
    replies: await live.replies(),
    checked: await live.checkRepeats(),
    completed: await live.completeToday(),
    moved: await live.moveDate(),
    movedShown: await live.lookAtMovedDate(),
    toIdeas: await live.sendDateToIdeas(),
    again: await live.planDateAgain(),
    completedLater: await live.completeLaterDate(),
  };
  await live.cleanUp();
  return results;
}

/** An item to ask a change for. What is made up here differs from Ivy's, so only the earlier checks can be the reason. */
const chosen = (id: string, title: string): Item => ({
  ...{ id, title, state: "incomplete", day: TODAY },
  otherDates: [],
  facts: "made up",
});

/** What went wrong, as text. */
const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => "nothing went wrong",
    (failure: Error) => `${failure.message}\n${failure.stack}`,
  );

describe("R22: the live write test keeps to its own tasks", () => {
  it("E22.1: asked to change `Call the plumber` -> refused; Ivy gets no change", async () => {
    const { live, changes } = start([]);

    for (const kind of ["complete", "delete"] as const) {
      await expect(
        start([]).live.change(chosen(PLUMBER_ID, PLUMBER), { kind }),
      ).rejects.toThrow("does not start with [TEST]");
    }
    await expect(
      live.change(chosen(PLUMBER_ID, PLUMBER), { kind: "move", to: "ideas" }),
    ).rejects.toThrow("does not start with [TEST]");
    expect(changes()).toEqual([]);
  });

  it("E22.2: asked to change `Ask about [TEST]` -> refused", async () => {
    const title = "Ask about [TEST]";
    const { live, changes, find } = start([{ title, day: TODAY }]);

    await expect(
      live.change(chosen(find(title, TODAY).id, title), { kind: "complete" }),
    ).rejects.toThrow("does not start with [TEST]");
    expect(changes()).toEqual([]);
  });

  it.each([PLUMBER, "[TEST] Something else"])(
    "E22.3: `[TEST] Repeat 2` is read and then renamed to `%s` -> refused",
    async (renamed) => {
      const { ivy, live, changes, dataset } = start(marksFour());
      const date = dataset.tasks.find(
        (t) => t.title === "[TEST] Repeat 2" && t.day === TOMORROW,
      );
      // The index is the last thing a step reads of the series before it changes a date.
      ivy.on("interest list --with-tasks", {
        after: () => Object.assign(date ?? {}, { title: renamed }),
      });

      await expect(live.moveDate()).rejects.toThrow("refused");
      expect(date?.title).toBe(renamed);
      expect(changes()).toEqual([]);
    },
  );

  it("E22.4: two series are called `[TEST] Repeat 2` -> stops before any change", async () => {
    const { live, changes } = start([
      ...marksFour(),
      ...daily("[TEST] Repeat 2"),
    ]);

    await expect(live.checkRepeats()).rejects.toThrow(
      /"\[TEST\] Repeat 2": .* 2026-12-29 has 2, 2 of them open/,
    );
    await expect(live.moveDate()).rejects.toThrow("there are two series");
    expect(changes()).toEqual([]);
  });

  it("E22.4: the second series starts after the days that are read -> stops before any change", async () => {
    const { live, changes } = start([
      ...marksFour(),
      { title: "[TEST] Repeat 2", day: "2027-06-01", repeat: "FREQ=DAILY" },
    ]);

    await expect(live.moveDate()).rejects.toThrow("another task");
    expect(changes()).toEqual([]);
  });

  it("E22.4: one series ends where another one begins -> stops before any change", async () => {
    const { live, changes } = start([
      ...daily("[TEST] Repeat 2").slice(0, 20),
      ...daily("[TEST] Repeat 2", { time: "20:00" }).slice(20),
    ]);

    await expect(live.moveDate()).rejects.toThrow("not all alike");
    expect(changes()).toEqual([]);
  });

  it("E22.4: no task is called `[TEST] Repeat 2`, or it does not repeat every day -> stops before any change", async () => {
    const none = start(daily("[TEST] Repeat 22"));
    await expect(none.live.moveDate()).rejects.toThrow("2026-12-29 has 0");
    expect(none.changes()).toEqual([]);

    const weekly = start(daily("[TEST] Repeat 2", { repeat: "FREQ=WEEKLY" }));
    await expect(weekly.live.moveDate()).rejects.toThrow("not repeat every");
    expect(weekly.changes()).toEqual([]);
  });

  it("E22.4: an earlier run has used the four -> each step stops before any change", async () => {
    const { ivy, live, changes } = start(marksFour());
    await wholeRun(live);
    const before = changes().length;
    const again = connect(ivy, []);

    for (const step of [
      again.completeToday,
      again.moveDate,
      again.sendDateToIdeas,
      again.completeLaterDate,
    ]) {
      await expect(step()).rejects.toThrow("an earlier run");
    }
    expect(changes()).toHaveLength(before);
  });

  it("E22.4: an old date of the series went back to Ideas -> it is no second series, and stays as it is", async () => {
    const old = {
      title: "[TEST] Repeat 3",
      repeat: "FREQ=DAILY",
      notes: "Old",
    };
    const { live, dataset } = start([...marksFour(), old]);

    const { changedDays } = await live.sendDateToIdeas();

    expect(changedDays).toEqual([]);
    expect(dataset.tasks.filter((t) => t.notes === "Old")).toEqual([
      expect.objectContaining({ ...old }),
    ]);
  });

  it("E22.5: asked to change a task by a part of its id -> refused", async () => {
    const title = "[TEST] Repeat 1";
    const { ivy, live, changes, find } = start(marksFour());
    const { id } = find(title, TODAY);

    await expect(
      live.change(chosen(id.slice(-8), title), { kind: "complete" }),
    ).rejects.toThrow("not a complete one");
    expect(ivy.calls).toEqual([]);
    expect(changes()).toEqual([]);
  });

  it("E22.5: Ivy answers with another task than the one asked for -> refused", async () => {
    const title = "[TEST] Repeat 1";
    const { ivy, live, changes, find } = start(marksFour());
    const { id } = find(title, TODAY);
    ivy.on(`task show ${id}`, {
      edit: (data) => (data.id = find(title, TOMORROW).id),
    });

    await expect(
      live.change(chosen(id, title), { kind: "complete" }),
    ).rejects.toThrow("another task");
    expect(changes()).toEqual([]);
  });

  it("E22.6: asked to delete `[TEST] Repeat 1` -> refused; a whole run deletes its own tasks and none of the four", async () => {
    const title = "[TEST] Repeat 1";
    const refused = start(marksFour());
    await expect(
      refused.live.change(chosen(refused.find(title, TODAY).id, title), {
        kind: "delete",
      }),
    ).rejects.toThrow("did not make the task");
    expect(refused.changes()).toEqual([]);

    const { live, dataset, lines } = start(marksFour());
    await wholeRun(live);
    const repeats = dataset.tasks.filter((t) => t.title.includes("Repeat"));
    expect(repeats).toHaveLength(4 * 63);
    expect(repeats.filter((t) => t.state === "canceled")).toEqual([]);
    expect(dataset.tasks.filter((t) => t.title.startsWith(OWN))).toEqual([]);
    expect(lines.at(-1)).toContain("none of this run's own tasks is left open");
  });

  it("E22.7: the test refuses a change -> no later step changes anything; the clean-up still runs", async () => {
    const { live, changes, dataset } = start(marksFour());
    const task = await live.add("first", TODAY);
    await failureOf(
      live.change({ ...task, title: "[TEST] Other" }, { kind: "complete" }),
    );
    const before = changes().length;

    for (const step of [live.replies, live.completeToday, live.moveDate]) {
      await expect(step()).rejects.toThrow("nothing is changed any more");
    }
    expect(changes()).toHaveLength(before);

    await live.cleanUp();
    expect(dataset.tasks.some((t) => t.title.startsWith(OWN))).toBe(false);
  });

  it("E22.7: Ivy never answers a change -> no later step changes anything", async () => {
    const { ivy, live, changes, find } = start(marksFour());
    const { id } = find("[TEST] Repeat 2", TOMORROW);
    ivy.on(`task move --to=${MOVED_TO} ${id}`, { timeOut: true });

    await expect(live.moveDate()).rejects.toThrow("is unknown");
    const before = changes().length;
    await expect(live.lookAtMovedDate()).rejects.toThrow(
      /^not tried: .* is unknown/,
    );
    await expect(live.sendDateToIdeas()).rejects.toThrow("any more");
    await expect(live.planDateAgain()).rejects.toThrow("not tried");
    expect(changes()).toHaveLength(before);
  });

  it("E22.7: a step is still running when the clean-up begins -> it changes nothing more, and its task is deleted", async () => {
    const { live, changes, dataset } = start([]);
    const running = failureOf(live.replies());

    await live.cleanUp();

    expect(await running).toContain("the clean-up has begun");
    expect(changes().some((c) => /^task (move|complete)/.test(c))).toBe(false);
    expect(dataset.tasks.some((t) => t.title.startsWith(OWN))).toBe(false);
  });

  it("E22.7: a step begins while the one before still runs -> neither changes anything more", async () => {
    const { live, changes } = start(marksFour());
    const running = failureOf(live.replies());

    await expect(live.completeToday()).rejects.toThrow("has not ended");

    expect(await running).toContain("nothing is changed any more");
    expect(changes().filter((c) => !c.startsWith("task add"))).toEqual([]);
  });

  it("E22.7: Ivy has not yet answered an add when the clean-up begins -> it waits for the id and deletes the task", async () => {
    const { ivy, live, dataset } = start([]);
    let release = () => {};
    const hold = new Promise<void>((resolve) => (release = resolve));
    const add = `task add --on=${TOMORROW} ${OWN}replies`;
    ivy.on(add, { hold });
    const running = failureOf(live.replies());
    while (!ivy.calls.includes(add)) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    const cleaning = live.cleanUp();
    setTimeout(release, 20);
    await cleaning;

    expect(await running).toContain("the clean-up has begun");
    expect(dataset.tasks.some((t) => t.title.startsWith(OWN))).toBe(false);
  });

  it("E22.8: Ivy does not answer for one of the test's own tasks -> named; the other is deleted", async () => {
    const { ivy, live, dataset } = start([]);
    const first = await live.add("first", TODAY);
    await live.add("second", TODAY);
    ivy.on(`task show ${first.id}`, { timeOut: true });

    await expect(live.cleanUp()).rejects.toThrow(`"${OWN}first" (${first.id})`);
    expect(dataset.tasks.some((t) => t.title === `${OWN}second`)).toBe(false);
  });

  it("E22.8: Ivy deletes a task but never says so -> it is not named as left over", async () => {
    const { ivy, live, dataset } = start([]);
    const first = await live.add("first", TODAY);
    ivy.on(`task delete ${first.id}`, { timeOut: true });

    await live.cleanUp();
    expect(dataset.tasks.some((t) => t.title.startsWith(OWN))).toBe(false);
  });

  it("E22.8: Ivy refuses to delete one of the test's own tasks -> named by title and id; the other is deleted", async () => {
    const { ivy, live, dataset } = start([]);
    const first = await live.add("first", TODAY);
    await live.add("second", TODAY);
    ivy.on(`task delete ${first.id}`, {
      refuse: { code: "unexpected", message: PLUMBER },
    });

    await expect(live.cleanUp()).rejects.toThrow(
      `LEFT OVER in Ivy, delete by hand: "${OWN}first" (${first.id})`,
    );
    expect(
      dataset.tasks.map((t) => t.title).filter((t) => t.startsWith(OWN)),
    ).toEqual([`${OWN}first`]);
  });

  it("E22.8: Ivy added a task but never said so -> not deleted by its title, but named with its id", async () => {
    const { ivy, live, changes, find } = start([]);
    ivy.on(`task add --on=${TODAY} ${OWN}first`, { timeOut: true });

    await expect(live.add("first", TODAY)).rejects.toThrow("is unknown");
    const { id } = find(`${OWN}first`, TODAY);
    await expect(live.cleanUp()).rejects.toThrow(`"${OWN}first" (${id})`);
    expect(changes()).toHaveLength(1);
  });

  it("E22.9: a whole run -> only task add, complete, move and delete, each for one task", async () => {
    const { live, changes } = start(marksFour());
    await wholeRun(live);

    const id = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}";
    const allowed = [
      `task add --on=\\d{4}-\\d{2}-\\d{2} \\[TEST\\] raycast-ivy-live-7-[a-z-]+`,
      `task complete( --on=(today|yesterday))? ${id}`,
      `task move --to=(ideas|\\d{4}-\\d{2}-\\d{2}) ${id}`,
      `task delete ${id}`,
    ].map((command) => new RegExp(`^${command}$`));
    expect(
      changes().filter((call) => !allowed.some((one) => one.test(call))),
    ).toEqual([]);
    // Its own five: added, completed, one of them moved, deleted. Of the four: two completed, three moved.
    expect(changes()).toHaveLength(5 + 5 + 1 + 5 + 2 + 3);
  });

  it.each([
    ["day", "begin"],
    ["day", "done"],
    ["day", "skip"],
    ["sync"],
    ["journal", "list", "--from=2026-12-28", "--to=2026-12-29", "--sync"],
  ])(
    "E22.9: asked to read with `%s %s` -> refused; Ivy is not called",
    async (...sub) => {
      const { ivy, live } = start([]);

      await expect(live.readOnly({ sub })).rejects.toThrow("refused");
      await expect(
        live.readOnly({ sub: ["status"], class: "write" }),
      ).rejects.toThrow("refused");
      expect(ivy.calls).toEqual([]);
    },
  );

  it("E22.10: an invented Ivy that changes only the date it was asked to -> every result says so", async () => {
    const { live, lines } = start(marksFour());

    const results = await wholeRun(live);

    // `--on` leaves the task on its planned day, as measured.
    const accepted = { answer: "accepted", dayState: "planning" };
    const later = { ...accepted, day: "2027-01-03" };
    expect(results.laterToday).toMatchObject(later);
    expect(results.laterYesterday).toMatchObject(later);
    expect(results.todayToday).toMatchObject({ ...accepted, day: TODAY });
    expect(results.todayYesterday).toMatchObject({ ...accepted, day: TODAY });
    // The replies as measured: a move names no fields of the task, and a completion does not say its day.
    expect(results.replies.moveFields).toEqual(["moved[]", "to", "sync (app)"]);
    const completeFields = ["id", "state", "supertask", "title"];
    expect([...results.replies.completeFields].sort()).toEqual([
      ...completeFields.map((name) => `changed[].${name}`),
      "sync (app)",
    ]);
    expect(lines.find((line) => /Repeat 1.*Reply/.test(line))).toMatch(
      /changed\[\]\.interest\.id.*changed\[\]\.repeat/,
    );
    const kept = { changedDays: [], cameBack: false, newIds: false };
    expect(results.completed).toMatchObject({
      ...kept,
      now: { state: "completed", day: TODAY },
    });
    expect(results.moved).toMatchObject({ ...kept, now: { day: MOVED_TO } });
    expect(results.toIdeas).toMatchObject({ ...kept, now: { day: undefined } });
    expect(results.again).toMatchObject(kept);
    expect(results.completedLater).toMatchObject({
      ...kept,
      now: { state: "completed", day: TOMORROW },
    });

    // The moved date kept rule and time, but its day has a date of the series too, so both have a row (E3.11).
    expect(results.movedShown).toMatchObject({
      sameId: true,
      taskShow: { day: MOVED_TO, repeat: "FREQ=DAILY", time: "09:00" },
      dayShow: { day: MOVED_TO },
      index: { day: MOVED_TO },
      search: { day: MOVED_TO },
      agenda: "own row",
    });
    // This one lost its time in Ideas, so it has a row of its own.
    expect(results.again.asIdea.agenda).toBe("not there");
    expect(results.again.asIdea.index?.day).toBeUndefined();
    expect(results.again.again).toMatchObject({
      taskShow: { day: MOVED_TO },
      agenda: "own row",
    });
    expect(results.again.again.taskShow?.time).toBeUndefined();
    // For each of the four: what Ivy answered, what became of the task, and where Ivy keeps the day it was done on.
    expect(lines.filter((line) => line.startsWith("R15:"))).toHaveLength(12);
    expect(lines.join("\n")).not.toContain("CHANGED");
  });

  it.each([
    ["Repeat 1", TODAY, "complete", "completeToday", { state: "completed" }],
    [
      "Repeat 2",
      TOMORROW,
      `move --to=${MOVED_TO}`,
      "moveDate",
      { time: "10:00" },
    ],
    [
      "Repeat 3",
      TOMORROW,
      "move --to=ideas",
      "sendDateToIdeas",
      { repeat: "" },
    ],
    [
      "Repeat 4",
      TOMORROW,
      "complete --on=today",
      "completeLaterDate",
      { notes: "x" },
    ],
  ] as const)(
    "E22.10: an invented Ivy that changes another date of `%s` too -> the result names that date",
    async (name, day, command, step, change) => {
      const { ivy, live, find, lines, dataset } = start(marksFour());
      const title = `[TEST] ${name}`;
      const other = find(title, "2027-01-15").id;
      ivy.on(`task ${command} ${find(title, day).id}`, {
        after: () =>
          Object.assign(
            dataset.tasks.find((t) => t.id === other) ?? {},
            change,
          ),
      });

      await expect(live[step]()).rejects.toThrow("more than the one date");
      expect(lines.join("\n")).toContain("OTHER DATES CHANGED on 2027-01-15;");
    },
  );

  it.each(["today", "yesterday"] as const)(
    "E22.10: today is going, and Ivy refuses --on=%s for a task on today -> refused, with Ivy's code, the task unchanged",
    async (on) => {
      const { live, lines } = start([], { dayState: "going" });

      expect(await live.completeOneOffOn("today", on)).toMatchObject({
        answer: "refused",
        code: "day-going",
        dayState: "going",
      });
      expect(lines.at(-1)).toContain(
        'today is going (Ivy 2.1.1): REFUSED with "day-going", nothing changed',
      );
    },
  );

  it("E22.10: Ivy accepts --on=yesterday, but the task is on a day nobody named -> neither accepted nor refused", async () => {
    const { ivy, live, dataset } = start([]);
    const id = "c0000000-0000-4000-8000-000000000002";
    ivy.on(`task complete --on=yesterday ${id}`, {
      after: () =>
        Object.assign(dataset.tasks.find((t) => t.id === id) ?? {}, {
          day: "2026-12-31",
        }),
    });

    await expect(
      live.completeOneOffOn("a later day", "yesterday"),
    ).rejects.toThrow(
      "completed on 2027-01-03 or 2026-12-28 or 2026-12-29: on 2026-12-31",
    );
  });

  it("E22.11: a whole run beside `Call the plumber`, also one that fails -> its title is in no line and no message", async () => {
    const { live, lines } = start(marksFour());
    await wholeRun(live);

    const failing = start(marksFour());
    const messages = [
      await failureOf(
        failing.live.change(chosen(PLUMBER_ID, "[TEST] Repeat 1"), {
          kind: "complete",
        }),
      ),
    ];
    for (const command of [`day show ${TODAY}`, "interest list --with-tasks"]) {
      const { ivy, live } = start(marksFour());
      ivy.on(command, { refuse: { code: "unexpected", message: PLUMBER } });
      messages.push(await failureOf(live.checkRepeats()));
    }
    const { ivy, live: added } = start([]);
    ivy.on(`task add --on=${TODAY} ${OWN}first`, {
      refuse: { code: "unexpected", message: PLUMBER },
    });
    messages.push(await failureOf(added.add("first", TODAY)));

    expect(messages.join("\n")).not.toContain("nothing went wrong");
    expect([...lines, ...messages].join("\n")).not.toContain(PLUMBER);
  });

  it("E22.12: today is marked done -> every step stops before any change", async () => {
    const { live, changes } = start(marksFour(), { dayState: "done" });

    for (const step of [
      () => live.completeOneOffOn("today", "today"),
      live.replies,
      live.checkRepeats,
      live.completeToday,
      live.moveDate,
      live.sendDateToIdeas,
      live.completeLaterDate,
    ]) {
      await expect(step()).rejects.toThrow("not planning or going");
    }
    expect(changes()).toEqual([]);
  });
});

/** What the invented Ivy does beside, or instead of, what it was asked to. */
describe("R22: something is not as expected", () => {
  const ONE = "[TEST] Repeat 1";
  const TWO = "[TEST] Repeat 2";
  const THREE = "[TEST] Repeat 3";
  const FOUR = "[TEST] Repeat 4";
  const LATER = "2027-01-15";
  const moveOf = (id: string) => `task move --to=${MOVED_TO} ${id}`;
  const ideasOf = (id: string) => `task move --to=ideas ${id}`;
  /** The first task a run adds beside Mark's four. */
  const OWN_ID = "c0000000-0000-4000-8000-000000000254";
  const otherId = (id: string) => id.replace("b", "e");

  /** `start` with Mark's four, and a way to change a task behind the test's back. */
  function begin(more: FakeTask[] = [], dataset: FakeDataset = {}) {
    const all = start([...marksFour(), ...more], dataset);
    const spoil = (id: string, change: Partial<FakeTask>) =>
      Object.assign(all.dataset.tasks.find((t) => t.id === id) ?? {}, change);
    /** The changed date gets another id, and its old id names a new open date on tomorrow. */
    const swapIds = (id: string) => {
      const now = spoil(id, { id: otherId(id) });
      const { title = "" } = now as FakeTask;
      all.dataset.tasks.push({
        ...all.find(title, "2026-12-31"),
        ...{ id, day: TOMORROW },
      });
    };
    /** Nothing gets changed by any step from now on. */
    const expectStopped = async () => {
      const before = all.changes().length;
      const { live } = all;
      for (const step of [
        live.replies,
        live.completeToday,
        live.moveDate,
        live.sendDateToIdeas,
        live.planDateAgain,
        live.completeLaterDate,
      ]) {
        await failureOf(step());
      }
      expect(all.changes().slice(before)).toEqual([]);
    };
    return { ...all, spoil, swapIds, expectStopped };
  }

  it("E22.7: one reading fails -> no later step changes anything, although Ivy answers again", async () => {
    const { ivy, live, expectStopped } = begin();
    ivy.on(`day show ${LATER}`, { timeOut: true });
    await failureOf(live.checkRepeats());
    ivy.on(`day show ${LATER}`, {});

    await expectStopped();
  });

  it("E22.7: a change altered another date too -> no later step changes anything", async () => {
    const { ivy, live, find, spoil, expectStopped } = begin();
    ivy.on(`task complete ${find(ONE, TODAY).id}`, {
      after: () => spoil(find(ONE, LATER).id, { state: "completed" }),
    });
    await failureOf(live.completeToday());

    await expectStopped();
  });

  it.each([
    ["never left", { day: TOMORROW, time: "09:00" }],
    ["is completed there", { state: "completed" }],
    ["is on another day", { day: LATER }],
  ])(
    "E22.14: Ivy accepts `to Ideas`, but the date %s -> it is not touched again, nor is anything else",
    async (_, instead) => {
      const { ivy, live, find, spoil, changes, expectStopped } = begin();
      const { id } = find(THREE, TOMORROW);
      ivy.on(ideasOf(id), { after: () => spoil(id, instead) });

      await expect(live.sendDateToIdeas()).rejects.toThrow("not where");
      await expectStopped();
      expect(changes()).toEqual([ideasOf(id)]);
    },
  );

  it("E22.14: the date in Ideas has another id, and the old one names a new date -> both are said, neither is touched", async () => {
    const { ivy, live, find, swapIds, changes, lines } = begin();
    const { id } = find(THREE, TOMORROW);
    ivy.on(ideasOf(id), { after: () => swapIds(id) });

    await failureOf(live.sendDateToIdeas());
    await failureOf(live.planDateAgain());

    expect(changes()).toEqual([ideasOf(id)]);
    expect(lines.join("\n")).toContain("id a new one");
    expect(lines.join("\n")).not.toContain("CHANGED");
  });

  it("E22.14: the date in Ideas only has another id -> E18.6 says so and does not change it", async () => {
    const { ivy, live, find, spoil, changes, lines } = begin();
    const { id } = find(THREE, TOMORROW);
    ivy.on(ideasOf(id), { after: () => spoil(id, { id: otherId(id) }) });

    await live.sendDateToIdeas();
    await expect(live.planDateAgain()).rejects.toThrow("another id");

    expect(changes()).toEqual([ideasOf(id)]);
    expect(lines.at(-2)).toContain("id a new one");
  });

  it("E22.14: the moved date is changed by hand before it is looked at again -> nothing is changed any more", async () => {
    const { live, find, spoil, expectStopped } = begin();
    const { id } = find(TWO, TOMORROW);
    await live.moveDate();
    spoil(id, { state: "canceled" });

    await expect(live.lookAtMovedDate()).rejects.toThrow("no longer what");
    await expectStopped();
  });

  it("E22.14: Ivy accepts the move of the test's own task, but leaves it -> it is not completed", async () => {
    const { ivy, live, spoil, changes } = begin();
    const id = "c0000000-0000-4000-8000-000000000254";
    ivy.on(`task move --to=2027-01-01 ${id}`, {
      after: () => spoil(id, { day: TOMORROW }),
    });

    await expect(live.replies()).rejects.toThrow("not where");
    expect(changes().filter((c) => c.startsWith("task complete"))).toEqual([]);
  });

  it.each([
    [TWO, moveOf, "moveDate"],
    [
      FOUR,
      (id: string) => `task complete --on=today ${id}`,
      "completeLaterDate",
    ],
  ] as const)(
    "E22.10: the changed date of `%s` has another id, and the old one names a new open date -> the other dates are not called changed",
    async (title, command, step) => {
      const { ivy, live, find, swapIds, lines } = begin();
      const { id } = find(title, TOMORROW);
      ivy.on(command(id), { after: () => swapIds(id) });

      await expect(live[step]()).rejects.toThrow("more than the one date");

      const said = lines.join("\n");
      expect(said).not.toContain("CHANGED");
      expect(said).toContain("all other dates stayed as they were");
      expect(said).toContain("the day it left has an open one again");
      expect(said).toContain("another id");
    },
  );

  it.each([
    ["moved", { day: TODAY }],
    ["completed", { state: "completed" }],
    ["given another rule", { repeat: "FREQ=WEEKLY" }],
    ["given another time", { time: "10:00" }],
  ])(
    "E22.3: the chosen date is %s before it is changed -> refused",
    async (_, change) => {
      const { ivy, live, find, spoil, changes } = begin();
      const { id } = find(TWO, TOMORROW);
      ivy.on("interest list --with-tasks", { after: () => spoil(id, change) });

      await expect(live.moveDate()).rejects.toThrow("refused");
      expect(changes()).toEqual([]);
    },
  );

  it("E22.16: Ivy accepts a change, then a reading fails -> the answer and its field names are written down", async () => {
    const { ivy, live, find, lines } = begin();
    const { id } = find(TWO, TOMORROW);
    ivy.on(moveOf(id), {
      after: () => ivy.on(`day show ${TODAY}`, { timeOut: true }),
    });

    await failureOf(live.moveDate());

    expect(lines.join("\n")).toContain("accepted");
    expect(lines.join("\n")).toContain("moved[], to");
  });

  it("E22.8: Ivy never confirms an add and saves it after the clean-up has looked -> its title is named as possibly left", async () => {
    const { ivy, live, dataset } = begin();
    ivy.on(`task add --on=${TODAY} ${OWN}first`, {
      timeOut: true,
      after: () => dataset.tasks.pop(),
    });

    await failureOf(live.add("first", TODAY));
    await expect(live.cleanUp()).rejects.toThrow(`possibly "${OWN}first"`);
  });

  it("E22.8: Ivy answers an add with two tasks of that title -> none is taken, and nothing is changed any more", async () => {
    const { ivy, live, expectStopped } = begin();
    ivy.on(`task add --on=${TODAY} ${OWN}first`, {
      edit: ({ added }) =>
        added.push({ ...added[0], id: otherId(added[0].id.replace("c", "b")) }),
    });

    await expect(live.add("first", TODAY)).rejects.toThrow("which id");
    await expectStopped();
    await expect(live.cleanUp()).rejects.toThrow(`"${OWN}first"`);
  });

  it("E22.11: something was added to the title of the test's own task -> the clean-up prints the made-up name and the id only", async () => {
    const { ivy, live, dataset, find } = begin();
    ivy.on(`task add --on=${TODAY} ${OWN}first`, { timeOut: true });
    await failureOf(live.add("first", TODAY));
    const { id } = find(`${OWN}first`, TODAY);
    const task = dataset.tasks.find((t) => t.id === id);
    Object.assign(task ?? {}, { title: `${OWN}first, ask Dr. Example` });

    const message = await failureOf(live.cleanUp());

    expect(message).toContain(`"${OWN}first" (${id})`);
    expect(message).not.toContain("Example");
  });

  it.each([
    ["marked done", { dayState: "done" }],
    ["another day", { today: TOMORROW }],
  ])(
    "E22.12: today is %s before the date in Ideas is planned again -> stops",
    async (_, change) => {
      const { live, find, dataset, changes } = begin();
      const { id } = find(THREE, TOMORROW);
      await live.sendDateToIdeas();
      Object.assign(dataset, change);

      await failureOf(live.planDateAgain());
      expect(changes()).toEqual([ideasOf(id)]);
    },
  );

  it("E22.10: another date is changed by hand between E18.3 and E18.6 -> not taken for a result of E18.6", async () => {
    const { live, find, spoil, lines } = begin();
    await live.sendDateToIdeas();
    spoil(find(THREE, LATER).id, { notes: "By hand" });

    await live.planDateAgain();
    expect(lines.join("\n")).not.toContain("CHANGED");
  });

  it.each(["completed", "canceled"])(
    "E22.4: a %s date of the series is on today or later -> stops before any change",
    async (state) => {
      for (const day of [TODAY, LATER, "2027-06-01"]) {
        const used = { title: TWO, repeat: "FREQ=DAILY", state, day };
        const { live, changes } = begin([used]);

        await failureOf(live.moveDate());
        expect(changes()).toEqual([]);
      }
    },
  );

  it("E22.4: two days show the same id -> stops before any change", async () => {
    const { ivy, live, find, changes } = begin();
    const { id } = find(TWO, TOMORROW);
    ivy.on(`day show ${LATER}`, {
      edit: ({ items }) =>
        items
          .filter((item: FakeTask) => item.title === TWO)
          .forEach((item: FakeTask) => (item.id = id)),
    });

    await failureOf(live.moveDate());
    expect(changes()).toEqual([]);
  });

  it("E22.10: a new task of the series appears after the days that are read -> the result names its day, and says which days were compared", async () => {
    const { ivy, live, find, dataset, lines } = begin();
    const { id } = find(TWO, TOMORROW);
    ivy.on(moveOf(id), {
      after: () =>
        dataset.tasks.push({
          ...find(TWO, LATER),
          ...{ id: otherId(id), day: "2027-06-01", calculated: false },
        }),
    });

    await failureOf(live.moveDate());
    expect(lines.at(-1)).toContain("OTHER DATES CHANGED on 2027-06-01");
    expect(lines.at(-1)).toContain("2026-12-28 to 2027-03-01");
  });

  it("E22.10: Ivy lists old dates in Ideas in another order afterwards -> that is no change", async () => {
    const old = { title: TWO, repeat: "FREQ=DAILY", interest: "Health" };
    const { ivy, live, find, dataset, lines } = begin([
      { ...old, notes: "One" },
      { ...old, notes: "Two" },
    ]);
    ivy.on(moveOf(find(TWO, TOMORROW).id), {
      after: () => dataset.tasks.reverse(),
    });

    await live.moveDate();
    expect(lines.join("\n")).not.toContain("CHANGED");
  });

  it("E22.15: Ivy says no and the series is unchanged -> said so, and the other questions go on", async () => {
    const { ivy, live, find, lines } = begin();
    ivy.on(moveOf(find(TWO, TOMORROW).id), {
      refuse: { code: "day-done", message: PLUMBER },
    });

    await expect(live.moveDate()).rejects.toThrow('refused it with "day-done"');
    expect(lines.at(-1)).toContain("nothing changed");
    expect(await live.sendDateToIdeas()).toMatchObject({ changedDays: [] });
  });

  /** The steps of the live file that take one of Mark's four, in its order. A failed one does not keep the next from running. */
  const IN_ORDER = [
    "completeToday",
    "moveDate",
    "lookAtMovedDate",
    "sendDateToIdeas",
    "planDateAgain",
    "completeLaterDate",
  ] as const;

  async function runInOrder({ live }: ReturnType<typeof begin>) {
    const file = await readFile("src/agenda.live.test.ts", "utf8");
    const called = [...file.matchAll(/await live\.(\w+)\(/g)].map((m) => m[1]);
    expect(called.slice(-IN_ORDER.length)).toEqual(IN_ORDER);

    const failures: Record<string, string> = {};
    for (const step of IN_ORDER) failures[step] = await failureOf(live[step]());
    return failures;
  }

  it("E22.15: Ivy refuses to move the date of `[TEST] Repeat 2` -> E18.5 says there is nothing to look at and why; all others are tried", async () => {
    const all = begin();
    const { ivy, find, changes, lines } = all;
    const id = [ONE, TWO, THREE, FOUR].map(
      (title) => find(title, title === ONE ? TODAY : TOMORROW).id,
    );
    ivy.on(moveOf(id[1]), { refuse: { code: "day-done", message: PLUMBER } });

    const failures = await runInOrder(all);

    expect(failures.lookAtMovedDate).toMatch(/^not tried: .*"day-done"/);
    expect(lines.join("\n")).toMatch(/E18\.5: not tried: .*"day-done"/);
    expect(changes()).toEqual([
      `task complete ${id[0]}`,
      moveOf(id[1]),
      ideasOf(id[2]),
      moveOf(id[2]),
      `task complete --on=today ${id[3]}`,
    ]);
  });

  it("E22.15: Ivy refuses to send the date of `[TEST] Repeat 3` to Ideas -> E18.6 is not tried and says why; E18.4 is", async () => {
    const all = begin();
    const { ivy, find, changes, lines } = all;
    const { id } = find(THREE, TOMORROW);
    const last = `task complete --on=today ${find(FOUR, TOMORROW).id}`;
    ivy.on(ideasOf(id), { refuse: { code: "day-done", message: PLUMBER } });

    const failures = await runInOrder(all);

    expect(failures.planDateAgain).toMatch(/^not tried: .*"day-done"/);
    expect(lines.join("\n")).toMatch(/E18\.6: not tried: .*"day-done"/);
    expect(changes().slice(-2)).toEqual([ideasOf(id), last]);
  });

  it("E22.14: the date in Ideas has another id -> E18.6 leaves it there and says so; E18.4 is tried", async () => {
    const all = begin();
    const { ivy, find, spoil, changes, lines } = all;
    const { id } = find(THREE, TOMORROW);
    const last = `task complete --on=today ${find(FOUR, TOMORROW).id}`;
    ivy.on(ideasOf(id), { after: () => spoil(id, { id: otherId(id) }) });

    const failures = await runInOrder(all);

    expect(failures.planDateAgain).toMatch(/^not tried: .*another id/);
    expect(lines.join("\n")).toMatch(/E18\.6: not tried: .*another id/);
    expect(changes().slice(-2)).toEqual([ideasOf(id), last]);
  });

  it.each([
    ["its planned day", "2027-01-01"],
    ["today", TODAY],
  ])(
    "E22.17: `task complete` without a day leaves the test's own task on %s -> accepted, and written down",
    async (where, day) => {
      const { ivy, live, spoil, lines } = begin();
      const id = "c0000000-0000-4000-8000-000000000254";
      ivy.on(`task complete ${id}`, { after: () => spoil(id, { day }) });

      expect(await live.replies()).toMatchObject({ completedOn: day });
      expect(lines.at(-1)).toContain(`completed on ${where}, ${day}`);
    },
  );

  it.each([
    ["its planned day", "2027-01-03"],
    ["the day asked for", "2026-12-28"],
    ["today", TODAY],
  ])(
    "E22.17: `--on=yesterday` leaves the test's own task on %s -> accepted, and written down",
    async (where, day) => {
      const { ivy, live, spoil, lines } = begin();
      ivy.on(`task complete --on=yesterday ${OWN_ID}`, {
        after: () => spoil(OWN_ID, { day }),
      });

      expect(
        await live.completeOneOffOn("a later day", "yesterday"),
      ).toMatchObject({ answer: "accepted", day });
      expect(lines.at(-1)).toContain(`completed on ${where}, ${day}`);
    },
  );

  it.each([
    ["its planned day", TOMORROW],
    ["the day asked for and today", TODAY],
  ])(
    "E22.17: `--on=today` leaves tomorrow's date of `[TEST] Repeat 4` on %s -> accepted, and written down",
    async (where, day) => {
      const { ivy, live, find, spoil, lines } = begin();
      const { id } = find(FOUR, TOMORROW);
      ivy.on(`task complete --on=today ${id}`, {
        after: () => spoil(id, { day }),
      });

      expect(await live.completeLaterDate()).toMatchObject({
        changedDays: [],
        cameBack: false,
        now: { day },
      });
      expect(lines.at(-1)).toContain(`completed on ${where}, ${day}`);
    },
  );

  it("E22.17: tomorrow's date of `[TEST] Repeat 4` stays on its day, and an open one is there again -> nothing is changed any more", async () => {
    const { ivy, live, find, dataset, expectStopped } = begin();
    const { id } = find(FOUR, TOMORROW);
    ivy.on(`task complete --on=today ${id}`, {
      after: () =>
        dataset.tasks.push({
          ...find(FOUR, "2026-12-31"),
          ...{ id: otherId(id), day: TOMORROW },
        }),
    });

    await expect(live.completeLaterDate()).rejects.toThrow("more than the one");
    await expectStopped();
  });

  it("E22.18: the test's own task is completed with --on=yesterday -> the day and moment the journal has it on are written down, and no other entry", async () => {
    const doneAt = "2026-12-28T12:00:00+01:00";
    const { live, lines, dataset } = begin([
      {
        title: `${OWN}later-on-yesterday, by hand`,
        state: "completed",
        doneAt,
      },
    ]);
    Object.assign(dataset.tasks[0], { state: "completed", doneAt });

    await live.completeOneOffOn("a later day", "yesterday");

    expect(lines.at(-1)).toMatch(
      /journal \(2026-12-28 to 2027-03-01\): on 2026-12-28 \(task, at 2026-12-28T12:00:00\+01:00\)\.$/,
    );
    expect(lines.join("\n")).not.toContain(PLUMBER);
    expect(lines.join("\n")).not.toContain("by hand");
  });

  it("E22.18: a task of a later day is completed without a day -> the journal has it on today, with the time it was done, not 12:00", async () => {
    const { live, lines } = begin();

    await live.replies();

    expect(lines.at(-1)).toMatch(/: on 2026-12-29 \(task, at 2026-12-29T/);
    expect(lines.at(-1)).not.toContain("T12:00:00");
  });

  it("E22.18: the journal has no entry with that title, or has it under another id -> written down", async () => {
    const none = begin();
    none.ivy.on("journal list --from=2026-12-28 --to=2027-03-01", {
      edit: (data) => (data.days = []),
    });
    await none.live.completeToday();
    expect(none.lines.at(-1)).toContain("2027-03-01): no entry");

    const other = begin();
    other.ivy.on("journal list --from=2026-12-28 --to=2027-03-01", {
      edit: ({ days }) => (days[0].entries[0].item.id = otherId(OWN_ID)),
    });
    await other.live.completeToday();
    expect(other.lines.at(-1)).toContain("on 2026-12-29 (task, at");
    expect(other.lines.at(-1)).toContain("under another id");
  });

  it("E22.18: the journal cannot be read -> nothing is changed any more", async () => {
    const { ivy, live, expectStopped } = begin();
    ivy.on("journal list --from=2026-12-28 --to=2027-03-01", { timeOut: true });

    await expect(live.completeToday()).rejects.toThrow("journal list");
    await expectStopped();
  });

  it("E22.18: `task show` has another field with a date -> its name and date are written down, but no note that is one", async () => {
    const { ivy, live, lines } = begin();
    ivy.on(`task show ${OWN_ID}`, {
      edit: (data) =>
        Object.assign(data, {
          completion: { at: "2026-12-28T10:00:00+01:00", by: "hand" },
          doneDay: "2026-12-28",
          notes: "2026-01-01",
        }),
    });

    await live.completeOneOffOn("a later day", "yesterday");

    expect(lines.at(-1)).toContain(
      'other dates in "task show": completion.at 2026-12-28T10:00:00+01:00, doneDay 2026-12-28;',
    );
    expect(lines.join("\n")).not.toContain("2026-01-01");
  });

  it.each([
    ["another day", { day: TOMORROW }],
    ["today, but open", { day: TODAY, state: "incomplete" }],
  ])(
    "E22.17: `task complete` leaves the test's own task on %s -> nothing is changed any more",
    async (_, instead) => {
      const { ivy, live, spoil, expectStopped } = begin();
      const id = "c0000000-0000-4000-8000-000000000254";
      ivy.on(`task complete ${id}`, { after: () => spoil(id, instead) });

      await expect(live.replies()).rejects.toThrow("not where");
      await expectStopped();
    },
  );

  it("E22.15: Ivy says no, and the same dates have other ids -> refused, nothing changed, and the new ids are mentioned", async () => {
    const { ivy, live, find, spoil, lines } = begin();
    const later = find(TWO, LATER).id;
    ivy.on(moveOf(find(TWO, TOMORROW).id), {
      refuse: { code: "day-done", message: PLUMBER },
      after: () => spoil(later, { id: otherId(later) }),
    });

    await expect(live.moveDate()).rejects.toThrow('refused it with "day-done"');
    expect(lines.at(-1)).toContain("nothing changed");
    expect(lines.at(-1)).toContain("another id");
    expect(await live.sendDateToIdeas()).toMatchObject({ changedDays: [] });
  });

  it("E22.15: Ivy says no, but the date has moved -> not called refused, and nothing is changed any more", async () => {
    const { ivy, live, find, spoil, lines, expectStopped } = begin();
    const { id } = find(TWO, TOMORROW);
    ivy.on(moveOf(id), {
      refuse: { code: "unexpected", message: PLUMBER },
      after: () => spoil(id, { day: LATER }),
    });

    expect(await failureOf(live.moveDate())).not.toContain("refused it");
    expect(lines.join("\n")).not.toMatch(/refused/i);
    await expectStopped();
  });

  it("E22.15: Ivy says no to an add, but the task is there -> nothing is changed any more, and the clean-up names it", async () => {
    const { ivy, live, dataset, expectStopped } = begin();
    ivy.on(`task add --on=${TODAY} ${OWN}first`, {
      refuse: { code: "unexpected", message: PLUMBER },
      after: () => dataset.tasks.push({ ...ownFirst }),
    });
    const ownFirst = {
      id: "f0000000-0000-4000-8000-000000000001",
      title: `${OWN}first`,
      day: TODAY,
    };

    await expect(live.add("first", TODAY)).rejects.toThrow("but added");
    await expectStopped();
    await expect(live.cleanUp()).rejects.toThrow(`"${OWN}first"`);
  });

  it("E22.15: Ivy says no to the test's own task, but it is completed -> nothing is changed any more", async () => {
    const { ivy, live, spoil, expectStopped } = begin();
    const id = "c0000000-0000-4000-8000-000000000254";
    ivy.on(`task complete --on=today ${id}`, {
      refuse: { code: "unexpected", message: PLUMBER },
      after: () => spoil(id, { state: "completed" }),
    });

    await failureOf(live.completeOneOffOn("a later day", "today"));
    await expectStopped();
  });
});

describe("R22: only its own command runs the live test", () => {
  /** The test files a Vitest configuration would run. They are looked up, not loaded. */
  async function filesOf(config: string) {
    const vitest = await createVitest("test", { config, watch: false });
    try {
      const found = await vitest.globTestSpecifications();
      return found.map((each) => basename(each.moduleId)).sort();
    } finally {
      await vitest.close();
    }
  }

  it("E22.13: `npm run test:live` and `npm test` -> the live test of the Agenda is not among their files; its own command runs nothing else", async () => {
    const { scripts } = JSON.parse(await readFile("package.json", "utf8"));

    expect(await filesOf("vitest.live.config.mts")).toEqual([
      "ivy.live.test.ts",
      "quick-add.live.test.ts",
    ]);
    expect(await filesOf("vitest.config.mts")).not.toContain(
      "agenda.live.test.ts",
    );
    expect(await filesOf("vitest.live-agenda.config.mts")).toEqual([
      "agenda.live.test.ts",
    ]);
    expect(scripts["test:live"]).toContain("vitest.live.config.mts");
    expect(scripts["test:live"]).not.toContain("IVY_LIVE_AGENDA");
    expect(scripts["test:live-agenda"]).toBe(
      "IVY_LIVE_AGENDA=1 vitest run --config vitest.live-agenda.config.mts",
    );
  });
});
