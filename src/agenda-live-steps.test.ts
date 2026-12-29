import { describe, expect, it } from "vitest";

import { agendaLiveSteps } from "../test-fixtures/agenda-live-steps";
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
        !/^(status|changes|interest list|day show|task search|task show)\b/.test(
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
        start([]).live.change({ id: PLUMBER_ID, title: PLUMBER }, { kind }),
      ).rejects.toThrow("does not start with [TEST]");
    }
    await expect(
      live.change(
        { id: PLUMBER_ID, title: PLUMBER },
        { kind: "move", to: "ideas" },
      ),
    ).rejects.toThrow("does not start with [TEST]");
    expect(changes()).toEqual([]);
  });

  it("E22.2: asked to change `Ask about [TEST]` -> refused", async () => {
    const title = "Ask about [TEST]";
    const { live, changes, find } = start([{ title, day: TODAY }]);

    await expect(
      live.change(find(title, TODAY), { kind: "complete" }),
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
      '"[TEST] Repeat 2": 2026-12-29 has more than one open task',
    );
    await expect(live.moveDate()).rejects.toThrow("more than one open task");
    expect(changes()).toEqual([]);
  });

  it("E22.4: the second series starts after the days that are read -> stops before any change", async () => {
    const { live, changes } = start([
      ...marksFour(),
      { title: "[TEST] Repeat 2", day: "2027-06-01", repeat: "FREQ=DAILY" },
    ]);

    await expect(live.moveDate()).rejects.toThrow("another open task");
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
    await expect(none.live.moveDate()).rejects.toThrow("there is no such task");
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
      live.change({ id: id.slice(-8), title }, { kind: "complete" }),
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
      live.change({ id, title }, { kind: "complete" }),
    ).rejects.toThrow("another task");
    expect(changes()).toEqual([]);
  });

  it("E22.6: asked to delete `[TEST] Repeat 1` -> refused; a whole run deletes its own tasks and none of the four", async () => {
    const title = "[TEST] Repeat 1";
    const refused = start(marksFour());
    await expect(
      refused.live.change(refused.find(title, TODAY), { kind: "delete" }),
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
    await expect(live.lookAtMovedDate()).rejects.toThrow("no date was moved");
    await expect(live.sendDateToIdeas()).rejects.toThrow("any more");
    await expect(live.planDateAgain()).rejects.toThrow("no date was sent");
    expect(changes()).toHaveLength(before);
  });

  it("E22.7: a step is still running when the clean-up begins -> it changes nothing more, and its task is deleted", async () => {
    const { live, changes, dataset } = start([]);
    const running = failureOf(live.replies());

    await expect(live.completeToday()).rejects.toThrow("has not ended");
    await live.cleanUp();

    expect(await running).toContain("the clean-up has begun");
    expect(changes().some((c) => /^task (move|complete)/.test(c))).toBe(false);
    expect(dataset.tasks.some((t) => t.title.startsWith(OWN))).toBe(false);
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

  it.each([["day", "begin"], ["day", "done"], ["day", "skip"], ["sync"]])(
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

    const recorded = { answer: "recorded", dayState: "planning" };
    expect(results.laterToday).toMatchObject({ ...recorded, day: TODAY });
    expect(results.laterYesterday).toMatchObject({
      ...recorded,
      day: "2026-12-28",
    });
    expect(results.todayToday).toMatchObject(recorded);
    expect(results.todayYesterday).toMatchObject(recorded);
    expect(results.replies).toMatchObject({
      movedTo: "2027-01-01",
      state: "completed",
    });
    expect(results.replies.moveFields).toContain("moved[].id");
    const kept = { changedDays: [], cameBack: false, newIds: false };
    expect(results.completed).toMatchObject({ ...kept, state: "completed" });
    expect(results.moved).toMatchObject({ ...kept, day: MOVED_TO });
    expect(results.toIdeas).toMatchObject({ ...kept, day: undefined });
    expect(results.again).toMatchObject(kept);
    expect(results.completedLater).toMatchObject({
      ...kept,
      state: "completed",
      day: TODAY,
    });

    // The moved date kept rule and time here, so R3 takes it for a date of the series.
    expect(results.movedShown).toMatchObject({
      sameId: true,
      taskShow: { day: MOVED_TO, repeat: "FREQ=DAILY", time: "09:00" },
      dayShow: { day: MOVED_TO },
      index: { day: MOVED_TO },
      search: { day: MOVED_TO },
      agenda: "hidden behind its series",
    });
    // This one lost its time in Ideas, so it has a row of its own.
    expect(results.again.asIdea.agenda).toBe("not there");
    expect(results.again.asIdea.index?.day).toBeUndefined();
    expect(results.again.again).toMatchObject({
      taskShow: { day: MOVED_TO },
      agenda: "own row",
    });
    expect(results.again.again.taskShow?.time).toBeUndefined();
    expect(lines.filter((line) => line.startsWith("R15:"))).toHaveLength(4);
    expect(lines.join("\n")).not.toContain("CHANGED");
  });

  it("E22.10: an invented Ivy that changes another date too -> the result names that date", async () => {
    const { ivy, live, find, lines, dataset } = start(marksFour());
    const spoil = (title: string, command: string, change: Partial<FakeTask>) =>
      ivy.on(command, {
        after: () =>
          Object.assign(
            dataset.tasks.find(
              (t) => t.title === title && t.day === "2027-01-15",
            ) ?? {},
            change,
          ),
      });
    const [one, two, three, four] = [1, 2, 3, 4].map(
      (n) => `[TEST] Repeat ${n}`,
    );
    spoil(one, `task complete ${find(one, TODAY).id}`, { state: "completed" });
    spoil(two, `task move --to=${MOVED_TO} ${find(two, TOMORROW).id}`, {
      time: "10:00",
    });
    spoil(three, `task move --to=ideas ${find(three, TOMORROW).id}`, {
      repeat: undefined,
    });
    spoil(four, `task complete --on=today ${find(four, TOMORROW).id}`, {
      day: "2028-01-01",
    });

    for (const step of [
      live.completeToday,
      live.moveDate,
      live.sendDateToIdeas,
      live.completeLaterDate,
    ]) {
      expect((await step()).changedDays).toEqual(["2027-01-15"]);
      expect(lines.at(-1)).toContain("OTHER DATES CHANGED on 2027-01-15");
    }
  });

  it("E22.10: Ivy gives a moved date another id and puts a new one in its place -> both are said", async () => {
    const { ivy, live, find, dataset } = start(marksFour());
    const title = "[TEST] Repeat 2";
    const { id } = find(title, TOMORROW);
    ivy.on(`task move --to=${MOVED_TO} ${id}`, {
      after: () => {
        const date = dataset.tasks.find((t) => t.id === id);
        Object.assign(date ?? {}, { id: id.replace("b", "e") });
        dataset.tasks.push({ ...date, id, title, day: TOMORROW });
        dataset.tasks[dataset.tasks.length - 1].id = id.replace("b", "f");
      },
    });

    expect(await live.moveDate()).toMatchObject({
      changedDays: [],
      cameBack: true,
      day: MOVED_TO,
    });
    expect(await live.lookAtMovedDate()).toMatchObject({ sameId: false });
  });

  it("E22.10: today is going, and Ivy refuses --on for a task on today -> refused, with Ivy's code, the task unchanged", async () => {
    const { live, lines } = start([], { dayState: "going" });

    expect(await live.completeOneOffOn("today", "today")).toMatchObject({
      answer: "refused",
      code: "day-going",
      dayState: "going",
      state: "incomplete",
      day: TODAY,
    });
    expect(lines.at(-1)).toContain(
      'today is going (Ivy 2.1.1): refused with "day-going"',
    );
  });

  it("E22.10: Ivy accepts --on=yesterday but records another day -> neither recorded nor refused", async () => {
    const { ivy, live, dataset } = start([]);
    const id = "c0000000-0000-4000-8000-000000000002";
    ivy.on(`task complete --on=yesterday ${id}`, {
      after: () =>
        Object.assign(dataset.tasks.find((t) => t.id === id) ?? {}, {
          day: TODAY,
        }),
    });

    const { answer } = await live.completeOneOffOn("a later day", "yesterday");
    expect(answer).toBe("something else");
  });

  it("E22.11: a whole run beside `Call the plumber`, also one that fails -> its title is in no line and no message", async () => {
    const { live, lines } = start(marksFour());
    await wholeRun(live);

    const failing = start(marksFour());
    const messages = [
      await failureOf(
        failing.live.change(
          { id: PLUMBER_ID, title: "[TEST] Repeat 1" },
          { kind: "complete" },
        ),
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
