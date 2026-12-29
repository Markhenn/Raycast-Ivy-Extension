import { addDays, isDay } from "../src/agenda-day";
import { type AgendaRun, lastDayShown, readAgenda } from "../src/agenda-read";
import type { IvyCall } from "../src/lib/ivy";

/**
 * The steps of the live write test (`src/agenda.live.test.ts`), which changes tasks in the real Ivy. They get the way
 * to call Ivy passed in, so `src/agenda-live-steps.test.ts` runs the same steps against the invented Ivy.
 *
 * What keeps a real task safe (R22 of docs/specs/agenda.examples.md):
 * - `change` is the only way to complete, move or delete, and `add` the only way to add. Nothing else gets past `read`.
 * - `change` takes one complete id and the title it was read with, reads the task again, and refuses unless the title is
 *   still that one and starts with `[TEST]`.
 * - After a refusal, or a change whose outcome is unknown, nothing is changed any more, except to clean up.
 *
 * Nothing here prints or throws a title that does not start with `[TEST]`, nor anything Ivy wrote: its messages can
 * quote titles. Codes, field names, days, repeat rules and times of `[TEST]` tasks only.
 */

export const TEST_PREFIX = "[TEST]";
/** The one-off tasks. The two older write suites use the same words, so one search in Ivy finds them all. */
const OWN_PREFIX = `${TEST_PREFIX} raycast-ivy-live-`;
const REPEATS = [1, 2, 3, 4] as const;
type RepeatNumber = (typeof REPEATS)[number];
const repeatTitle = (number: RepeatNumber) => `${TEST_PREFIX} Repeat ${number}`;
const DAILY = "FREQ=DAILY";
/** Where a moved date goes: well inside the days that are compared, and the series has a date of its own there. */
const DAYS_TO_MOVE = 9;

const READS = [
  "status",
  "changes",
  "interest list",
  "day show",
  "task search",
  "task show",
];
/** All 36 characters. Ivy also accepts a part of an id, and a part can mean another task. */
const COMPLETE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a task was when it was read: whoever wants it changed has to say both. */
export interface Named {
  id: string;
  title: string;
}

export type Change =
  | { kind: "complete"; on?: "today" | "yesterday" }
  | { kind: "move"; to: string }
  | { kind: "delete" };

type Changed =
  | { accepted: true; data: unknown; fields: string[] }
  | { accepted: false; code: string };

/** One `[TEST]` item of a reply, with what the Agenda reads of it. */
interface Item extends Named {
  state: string;
  day?: string;
  repeat?: string;
  time?: string;
  interestId?: string;
  /** Everything but id and day, to tell whether a date is still what it was. */
  facts: string;
}

/** Every item with one title, by the way Ivy shows it. */
interface Snapshot {
  days: Map<string, Item[]>;
  search: Item[];
  index: Item[];
}

interface Series {
  title: string;
  today: string;
  before: Snapshot;
  dateOn: (day: string) => Item;
}

/** What Ivy shows of one item after it was moved. `undefined`: not there. */
export interface Shown {
  id: string;
  sameId: boolean;
  taskShow?: Item;
  dayShow?: Item;
  index?: Item;
  search?: Item;
  agenda: "own row" | "hidden behind its series" | "not there";
}

export interface OthersKept {
  /** Days on which another date of the series is not what it was. */
  changedDays: string[];
  /** The day the date left lists an open one again. */
  cameBack: boolean;
  /** The other dates are the same, but some have another id now. */
  newIds: boolean;
}

interface MovedDate {
  series: Series;
  original: Item;
  id: string;
  /** Without a day it is in Ideas. */
  day?: string;
}

type RecordLike = Record<string, unknown>;

function recordOf(value: unknown, what: string): RecordLike {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Ivy's reply has no readable ${what}`);
  }
  return value as RecordLike;
}

function listOf(value: unknown, what: string): RecordLike[] {
  if (!Array.isArray(value)) {
    throw new Error(`Ivy's reply has no readable ${what}`);
  }
  return value.map((each) => recordOf(each, what));
}

const textOf = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/** `day` is for `day show`, whose items carry none of their own. */
function itemOf(value: RecordLike, day?: string): Item {
  const id = textOf(value.id);
  const state = textOf(value.state);
  if (id === undefined || !COMPLETE_ID.test(id) || state === undefined) {
    throw new Error("Ivy's reply has a task without a readable id or state");
  }
  const { repeat, repeatAfter, time, supertask, notes } = value;
  const interestId =
    value.interest === undefined
      ? undefined
      : textOf(recordOf(value.interest, "interest").id);
  return {
    id,
    title: String(value.title),
    state,
    day: day ?? textOf(value.day),
    repeat: textOf(repeat),
    time: textOf(time),
    interestId,
    facts: JSON.stringify([
      ...[state, repeat ?? null, repeatAfter ?? null, time ?? null],
      ...[interestId ?? null, supertask ?? null, notes ?? null],
    ]),
  };
}

const isOpen = (item: Item) => item.state === "incomplete";

/** The names of a reply's fields, e.g. `moved[].id`. Never a value, and no key that could be one. */
function fieldsOf(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) {
    const inner = value.flatMap((each) => fieldsOf(each, `${path}[]`));
    return [...new Set(inner.length > 0 ? inner : [`${path}[]`])];
  }
  if (typeof value !== "object" || value === null) return [path];
  return Object.entries(value).flatMap(([key, inner]) => {
    const name = /^[A-Za-z]{1,30}$/.test(key) ? key : "(unnamed)";
    return fieldsOf(inner, path === "" ? name : `${path}.${name}`);
  });
}

function inWords(item?: Item): string {
  if (!item) return "not there";
  return [
    item.day ? `on ${item.day}` : "without a day",
    item.state,
    item.repeat ? `repeats ${item.repeat}` : "no repeat rule",
    item.time ? `at ${item.time}` : "no time",
  ].join(", ");
}

const wordsFor = (shown: Shown) =>
  [
    `id ${shown.sameId ? "the same as before" : "a new one"}`,
    `task show: ${inWords(shown.taskShow)}`,
    `day show: ${inWords(shown.dayShow)}`,
    `index: ${inWords(shown.index)}`,
    `search: ${inWords(shown.search)}`,
    `Agenda: ${shown.agenda}`,
  ].join("; ");

function othersInWords(others: OthersKept): string {
  const { changedDays, cameBack, newIds } = others;
  return [
    changedDays.length === 0
      ? "all other dates stayed as they were"
      : `OTHER DATES CHANGED on ${changedDays.join(", ")}`,
    ...(newIds ? ["some of them have another id now"] : []),
    ...(cameBack ? ["the day it left has an open one again"] : []),
  ].join("; ");
}

export interface LiveOptions {
  ivy: AgendaRun;
  /** Prints one line. */
  say: (line: string) => void;
  /** Tells this run's own tasks from those of any other. */
  runName: string;
}

export function agendaLiveSteps({ ivy, say, runName }: LiveOptions) {
  const ownPrefix = `${OWN_PREFIX}${runName}-`;
  /** What this run has added and not yet deleted: id to title. */
  const made = new Map<string, string>();
  /** Why nothing may be changed any more. */
  let stopped: string | undefined;
  let running: Promise<unknown> | undefined;
  let moved: MovedDate | undefined;
  let inIdeas: MovedDate | undefined;

  // ---- calling Ivy ----

  /** Only what cannot change anything gets through here. */
  const readOnly: AgendaRun = async (call) => {
    if (!READS.includes(call.sub.join(" ")) || call.class === "write") {
      throw new Error("refused: this is not one of the reading commands");
    }
    return ivy({ ...call, class: "read" });
  };

  async function read(call: IvyCall): Promise<RecordLike> {
    const result = await readOnly(call);
    if (result.kind === "ok") return recordOf(result.data, "data");
    const why = result.kind === "error" ? result.code : result.kind;
    throw new Error(`Ivy did not answer "${call.sub.join(" ")}": ${why}`);
  }

  /** The item with this id, or `undefined` when Ivy does not know it. */
  async function show(id: string): Promise<Item | undefined> {
    const result = await readOnly({ sub: ["task", "show"], positional: [id] });
    if (result.kind === "error" && result.code === "item-not-found") {
      return undefined;
    }
    if (result.kind !== "ok") {
      throw new Error(`Ivy did not answer "task show": ${result.kind}`);
    }
    return itemOf(recordOf(result.data, "task"));
  }

  async function write(sub: string[], positional: string): Promise<Changed> {
    const result = await ivy({ sub, positional: [positional], class: "write" });
    if (result.kind === "ok") {
      return {
        accepted: true,
        data: result.data,
        fields: [
          ...fieldsOf(result.data),
          ...(result.sync ? [`sync (${result.sync})`] : []),
        ],
      };
    }
    if (result.kind === "error") return { accepted: false, code: result.code };
    stopped ??= `the outcome of "${sub.slice(0, 2).join(" ")}" is unknown (${result.kind})`;
    throw new Error(`stopped: ${stopped}`);
  }

  function refuse(why: string): never {
    stopped ??= `the test refused a change: ${why}`;
    throw new Error(`refused: ${why}`);
  }

  /**
   * The only way to change a task that exists. Between its own reading and the change lie some hundredths of a second;
   * Ivy has no way to do both in one.
   */
  async function change(task: Named, what: Change): Promise<Changed> {
    if (stopped && what.kind !== "delete") {
      throw new Error(`nothing is changed any more: ${stopped}`);
    }
    if (!COMPLETE_ID.test(task.id)) refuse("the id is not a complete one");
    const now = await show(task.id);
    if (!now) return refuse("Ivy does not know the task (any more)");
    if (now.id !== task.id) refuse("Ivy answered with another task");
    if (!now.title.startsWith(TEST_PREFIX)) {
      refuse(`the title of the task does not start with ${TEST_PREFIX}`);
    }
    if (now.title !== task.title) refuse("the task was renamed meanwhile");
    switch (what.kind) {
      case "complete": {
        const on = what.on ? [`--on=${what.on}`] : [];
        return write(["task", "complete", ...on], task.id);
      }
      case "move":
        if (what.to !== "ideas" && !isDay(what.to)) refuse("not a day");
        return write(["task", "move", `--to=${what.to}`], task.id);
      case "delete":
        if (made.get(task.id) !== task.title) {
          refuse("this run did not make the task, so it does not delete it");
        }
        return write(["task", "delete"], task.id);
    }
  }

  /** Adds a one-off task with no interest. */
  async function add(name: string, day: string): Promise<Item> {
    if (stopped) throw new Error(`nothing is changed any more: ${stopped}`);
    const title = `${ownPrefix}${name}`;
    const added = await write(["task", "add", `--on=${day}`], title);
    if (!added.accepted) {
      throw new Error(`Ivy refused to add "${title}": ${added.code}`);
    }
    // The reply of `task add` is not measured, so the task is looked for in every list of it.
    const lists = Object.values(recordOf(added.data, "data")).filter((value) =>
      Array.isArray(value),
    );
    const item = (lists.flat() as RecordLike[]).find(
      (each) => each?.title === title && COMPLETE_ID.test(String(each.id)),
    );
    if (!item) {
      stopped ??= `Ivy did not say which id "${title}" got`;
      throw new Error(`stopped: ${stopped}`);
    }
    made.set(String(item.id), title);
    const now = await show(String(item.id));
    if (now?.title !== title || now.day !== day || !isOpen(now)) {
      throw new Error(`"${title}" is not in Ivy the way it was added`);
    }
    return now;
  }

  // ---- looking ----

  async function todayInIvy() {
    const { today, dayState, version } = await read({ sub: ["status"] });
    if (!isDay(today)) throw new Error("Ivy did not say which day is today");
    if (dayState !== "planning" && dayState !== "going") {
      throw new Error(
        "stopped before any change: today is not planning or going in Ivy, so it takes no tasks. Run this on a day that is not done.",
      );
    }
    return { today, dayState, version: textOf(version) ?? "Ivy" };
  }

  async function itemsOn(day: string, title: string): Promise<Item[]> {
    const data = await read({ sub: ["day", "show"], positional: [day] });
    if (data.day !== day) throw new Error("Ivy answered with another day");
    return listOf(data.items, "items")
      .filter((each) => each.title === title)
      .map((each) => itemOf(each, day));
  }

  async function searchFor(title: string): Promise<Item[]> {
    const data = await read({ sub: ["task", "search"], positional: [title] });
    return listOf(data.results, "results")
      .filter((each) => each.title === title)
      .map((each) => itemOf(each));
  }

  /** Everything with this exact title: the days the Agenda reads, at most 8 at a time, then search and index. */
  async function look(title: string, today: string): Promise<Snapshot> {
    const wanted: string[] = [];
    for (let day = today; day <= lastDayShown(today); day = addDays(day, 1)) {
      wanted.push(day);
    }
    const days = new Map<string, Item[]>();
    for (let from = 0; from < wanted.length; from += 8) {
      const part = wanted.slice(from, from + 8);
      const found = await Promise.all(part.map((day) => itemsOn(day, title)));
      part.forEach((day, at) => days.set(day, found[at]));
    }
    const search = await searchFor(title);
    const { interests } = await read({
      sub: ["interest", "list"],
      options: { withTasks: true },
    });
    const index = listOf(interests, "interests")
      .flatMap((each) => [
        ...listOf(each.tasks, "tasks"),
        ...listOf(each.ideas, "ideas"),
      ])
      .filter((each) => each.title === title)
      .map((each) => itemOf(each));
    return { days, search, index };
  }

  /**
   * One of Mark's four, only when every day has exactly one open date with that title and all of them are alike.
   * Anything else means a second series, or one an earlier run has used. An old date that went back to Ideas or stayed
   * on an ended day is no series and is left alone.
   */
  async function takeSeries(number: RepeatNumber): Promise<Series> {
    const title = repeatTitle(number);
    const stop = (why: string): never => {
      throw new Error(`stopped before changing "${title}": ${why}`);
    };
    const { today } = await todayInIvy();
    const before = await look(title, today);
    const open = [...before.days].map(
      ([day, items]) => [day, items.filter(isOpen)] as const,
    );
    if (open.every(([, items]) => items.length === 0)) {
      stop(
        "there is no such task on any day. Make it in Ivy, repeating every day from today.",
      );
    }
    const twice = open.find(([, items]) => items.length > 1);
    if (twice) {
      stop(
        `${twice[0]} has more than one open task with this title. Either there are two series, or an earlier run moved a date there.`,
      );
    }
    const none = open.find(([, items]) => items.length === 0);
    if (none) {
      stop(
        `${none[0]} has no open date of it. It does not repeat every day from today, or an earlier run has used it.`,
      );
    }
    const dates = open.map(([, items]) => items[0]);
    if (dates.some((date) => date.repeat !== DAILY)) {
      stop("it does not repeat every day.");
    }
    if (new Set(dates.map((date) => date.facts)).size > 1) {
      stop("its dates are not all alike, so they may belong to two series.");
    }
    const last = lastDayShown(today);
    const { search, index } = before;
    if ([...search, ...index].some((i) => isOpen(i) && (i.day ?? "") > last)) {
      stop(`there is another open task with this title after ${last}.`);
    }
    return {
      title,
      today,
      before,
      dateOn: (day) => dates[open.findIndex(([each]) => each === day)],
    };
  }

  function compare(
    { before }: Series,
    after: Snapshot,
    changedIds: string[],
    left: string,
  ): OthersKept {
    const changedDays: string[] = [];
    let cameBack = false;
    let newIds = false;
    const others = (items: Item[] = []) =>
      items.filter((item) => !changedIds.includes(item.id));
    for (const [day, items] of before.days) {
      const was = others(items);
      const is = others(after.days.get(day));
      const facts = (list: Item[]) => list.map((item) => item.facts).join();
      const ids = (list: Item[]) => list.map((item) => item.id).join();
      // The day the date left is told apart: an open one there again is a new date, not a changed one.
      if (day === left && was.length === 0) cameBack = is.some(isOpen);
      else if (facts(was) !== facts(is)) changedDays.push(day);
      else if (ids(was) !== ids(is)) newIds = true;
    }
    return { changedDays, cameBack, newIds };
  }

  /** The date that was changed, also when Ivy gave it another id: then the one new item where it had to go. */
  async function findAgain(
    { before }: Series,
    after: Snapshot,
    id: string,
    day?: string,
  ): Promise<string> {
    if (await show(id)) return id;
    const known = new Set(
      [...before.days.values(), before.search, before.index]
        .flat()
        .map((item) => item.id),
    );
    const there = [...after.days.values(), after.search, after.index]
      .flat()
      .filter((item) => item.day === day && !known.has(item.id));
    const ids = [...new Set(there.map((item) => item.id))];
    if (ids.length !== 1) {
      throw new Error(
        "stopped: Ivy no longer knows the date by its id, and which one it is now can't be told",
      );
    }
    return ids[0];
  }

  async function lookAt(date: MovedDate, after: Snapshot): Promise<Shown> {
    const withId = (items: Item[] = []) =>
      items.find((item) => item.id === date.id);
    const reading = await readAgenda(readOnly);
    if (reading.kind !== "ok") {
      throw new Error(`the Agenda could not be read: ${reading.kind}`);
    }
    const rows = reading.tasks.filter((t) => t.title === date.series.title);
    const listed = withId([...after.days.values()].flat());
    return {
      id: date.id,
      sameId: date.id === date.original.id,
      taskShow: await show(date.id),
      dayShow: listed,
      index: withId(after.index),
      search: withId(after.search),
      agenda: rows.some((row) => row.id === date.id)
        ? "own row"
        : listed && isOpen(listed)
          ? "hidden behind its series"
          : "not there",
    };
  }

  // ---- the steps ----

  /** One step at a time: one that ran into its time limit may still be running. */
  function step<Given extends unknown[], Result>(
    work: (...given: Given) => Promise<Result>,
  ) {
    return async (...given: Given): Promise<Result> => {
      if (running) throw new Error("the step before this one has not ended");
      const mine = work(...given);
      running = mine;
      try {
        return await mine;
      } finally {
        running = undefined;
      }
    };
  }

  function accepted(what: string, result: Changed) {
    if (result.accepted) return result;
    say(`${what}: Ivy REFUSED it with "${result.code}".`);
    throw new Error(`${what}: Ivy refused it with "${result.code}"`);
  }

  /** R15: a one-off task, completed with `--on`. */
  const completeOneOffOn = step(
    async (where: "a later day" | "today", on: "today" | "yesterday") => {
      const { today, dayState, version } = await todayInIvy();
      const start = where === "today" ? today : addDays(today, 5);
      const asked = on === "today" ? today : addDays(today, -1);
      const name = `${where === "today" ? "today" : "later"}-on-${on}`;
      const task = await add(name, start);
      const result = await change(task, { kind: "complete", on });
      const now = await show(task.id);
      const listedOn: string[] = [];
      for (const day of new Set([asked, today, start])) {
        if ((await itemsOn(day, task.title)).length > 0) listedOn.push(day);
      }
      const recorded =
        result.accepted && now?.state === "completed" && now.day === asked;
      const unchanged =
        !result.accepted && now?.facts === task.facts && now.day === start;
      const answer = recorded
        ? ("recorded" as const)
        : unchanged
          ? ("refused" as const)
          : ("something else" as const);
      const code = result.accepted ? undefined : result.code;
      say(
        `R15: a task on ${where}, "task complete --on=${on}", today is ${dayState} (${version}): ${answer}${code ? ` with "${code}"` : ""}. The task is now ${inWords(now)}; listed on ${listedOn.join(" and ") || "none of the days looked at"}.${result.accepted ? ` Reply: ${result.fields.join(", ")}.` : ""}`,
      );
      return { answer, code, dayState, state: now?.state, day: now?.day };
    },
  );

  /** R17: what the replies carry. */
  const replies = step(async () => {
    const { today } = await todayInIvy();
    const task = await add("replies", addDays(today, 1));
    const to = addDays(today, 3);
    const move = accepted(
      'R17: "task move"',
      await change(task, { kind: "move", to }),
    );
    say(`R17: the reply to "task move" carries: ${move.fields.join(", ")}.`);
    const afterMove = await show(task.id);
    const complete = accepted(
      'R17: "task complete"',
      await change(task, { kind: "complete" }),
    );
    say(
      `R17: the reply to "task complete" carries: ${complete.fields.join(", ")}.`,
    );
    const afterComplete = await show(task.id);
    return {
      moveFields: move.fields,
      completeFields: complete.fields,
      movedTo: afterMove?.day,
      wanted: to,
      state: afterComplete?.state,
    };
  });

  /** Whether all four are there as they have to be. Changes nothing. */
  const checkRepeats = step(async () => {
    for (const number of REPEATS) {
      const { title, today, dateOn } = await takeSeries(number);
      const { interestId, time } = dateOn(today);
      say(
        `Ready: "${title}", every day, ${interestId ? "with an interest" : "WITHOUT an interest, so the index can't show it"}, ${time ? `at ${time}` : "WITHOUT a time, so whether a date keeps its time stays open"}.`,
      );
    }
  });

  /** R18: completes one date of a series. */
  async function completeDate(
    number: RepeatNumber,
    offset: 0 | 1,
    on?: "today",
  ) {
    const series = await takeSeries(number);
    const day = addDays(series.today, offset);
    const date = series.dateOn(day);
    const what = `R18: "${series.title}", ${offset === 0 ? "today's" : "tomorrow's"} date completed${on ? " as today" : ""}`;
    const result = accepted(what, await change(date, { kind: "complete", on }));
    const after = await look(series.title, series.today);
    const id = await findAgain(series, after, date.id, series.today);
    const now = await show(id);
    const others = compare(series, after, [date.id, id], day);
    say(
      `${what}: ${othersInWords(others)}. The date is now ${inWords(now)}. Reply: ${result.fields.join(", ")}.`,
    );
    return { ...others, today: series.today, state: now?.state, day: now?.day };
  }
  const completeToday = step(() => completeDate(1, 0));
  const completeLaterDate = step(() => completeDate(4, 1, "today"));

  /** R18: takes tomorrow's date of a series somewhere else. */
  async function takeAway(number: RepeatNumber, to: "ideas" | "another day") {
    const series = await takeSeries(number);
    const left = addDays(series.today, 1);
    const original = series.dateOn(left);
    const day =
      to === "ideas" ? undefined : addDays(series.today, DAYS_TO_MOVE);
    const what = `R18: "${series.title}", tomorrow's date moved to ${day ?? "Ideas"}`;
    const result = accepted(
      what,
      await change(original, { kind: "move", to: day ?? "ideas" }),
    );
    const after = await look(series.title, series.today);
    const id = await findAgain(series, after, original.id, day);
    const others = compare(series, after, [original.id, id], left);
    const now = await show(id);
    say(
      `${what}: ${othersInWords(others)}. The date is now ${inWords(now)}. Reply: ${result.fields.join(", ")}.`,
    );
    const date: MovedDate = { series, original, id, day };
    return { date, result: { ...others, day: now?.day, wanted: day } };
  }
  const moveDate = step(async () => {
    const { date, result } = await takeAway(2, "another day");
    moved = date;
    return result;
  });
  const sendDateToIdeas = step(async () => {
    const { date, result } = await takeAway(3, "ideas");
    inIdeas = date;
    return result;
  });

  /** R3: how Ivy and the Agenda show the date `moveDate` has moved. Changes nothing. */
  const lookAtMovedDate = step(async () => {
    if (!moved) {
      throw new Error("no date was moved in this run, so there is none to see");
    }
    const { title, today } = moved.series;
    const shown = await lookAt(moved, await look(title, today));
    say(
      `R3: the moved date of "${title}" (before: ${inWords(moved.original)}): ${wordsFor(shown)}.`,
    );
    return shown;
  });

  /** R3: the same for the date `sendDateToIdeas` has sent away, there and after it is planned again. */
  const planDateAgain = step(async () => {
    if (!inIdeas) {
      throw new Error("no date was sent to Ideas in this run");
    }
    const { series, original } = inIdeas;
    const { title, today } = series;
    const asIdea = await lookAt(inIdeas, await look(title, today));
    say(
      `R3: the date of "${title}" in Ideas (before: ${inWords(original)}): ${wordsFor(asIdea)}.`,
    );
    const day = addDays(today, DAYS_TO_MOVE);
    const what = `R3: "${title}", the date planned again on ${day}`;
    const from = inIdeas.id;
    accepted(
      what,
      await change({ id: from, title }, { kind: "move", to: day }),
    );
    const after = await look(title, today);
    const id = await findAgain(series, after, from, day);
    const again = await lookAt({ ...inIdeas, id, day }, after);
    const others = compare(
      series,
      after,
      [original.id, from, id],
      addDays(today, 1),
    );
    say(
      `${what}: ${wordsFor(again)}. In the series: ${othersInWords(others)}.`,
    );
    return { asIdea, again, wanted: day, ...others };
  });

  /**
   * Deletes what this run made, one by one, and says what is left. It never deletes by title: a task whose adding was
   * not confirmed is only named.
   */
  async function cleanUp(): Promise<void> {
    stopped ??= "the clean-up has begun";
    await running?.catch(() => undefined);
    const left: string[] = [];
    const inHistory: string[] = [];
    const name = (task: Named) => `"${task.title}" (${task.id})`;
    for (const [id, title] of [...made]) {
      const task = { id, title };
      try {
        // Whatever comes of the deletion, what Ivy shows afterwards decides: it may have deleted without answering.
        if (await show(id)) {
          await change(task, { kind: "delete" }).catch(() => undefined);
        }
        const now = await show(id);
        if (now && isOpen(now)) left.push(name(task));
        else {
          made.delete(id);
          if (now) inHistory.push(`${name(task)}, ${now.state}`);
        }
      } catch {
        left.push(name(task));
      }
    }
    try {
      const data = await read({
        sub: ["task", "search"],
        positional: [ownPrefix],
      });
      for (const each of listOf(data.results, "results")) {
        if (!String(each.title).startsWith(ownPrefix)) continue;
        const item = itemOf(each);
        const known = [...left, ...inHistory].some((l) => l.includes(item.id));
        if (!known && isOpen(item)) left.push(name(item));
        else if (!known) inHistory.push(`${name(item)}, ${item.state}`);
      }
    } catch {
      left.push(`whatever a search in Ivy for "${ownPrefix}" finds`);
    }
    if (inHistory.length > 0) {
      say(`Clean-up: stays in Ivy's history: ${inHistory.join("; ")}.`);
    }
    if (left.length > 0) {
      throw new Error(`LEFT OVER in Ivy, delete by hand: ${left.join("; ")}`);
    }
    say(
      `Clean-up: none of this run's own tasks is left open. Mark's "${repeatTitle(1)}" to "4" are not touched by it.`,
    );
  }

  return {
    readOnly,
    add,
    change,
    completeOneOffOn,
    replies,
    checkRepeats,
    completeToday,
    moveDate,
    lookAtMovedDate,
    sendDateToIdeas,
    planDateAgain,
    completeLaterDate,
    cleanUp,
  };
}
