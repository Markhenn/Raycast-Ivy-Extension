import { addDays, isDay } from "../src/agenda-day";
import { type AgendaRun, lastDayShown, readAgenda } from "../src/agenda-read";
import type { IvyCall } from "../src/lib/ivy";

/**
 * The steps of the live write test (`src/agenda.live.test.ts`), which changes tasks in the real Ivy. They get the way
 * to call Ivy passed in, so `src/agenda-live-steps.test.ts` runs the same steps against the invented Ivy.
 *
 * What keeps a real task safe (R22 of docs/specs/agenda.examples.md):
 * - `change` is the only way to complete, move or delete, and `add` the only way to add. Nothing else gets past `read`.
 * - `change` takes one item as it was read, reads it again, and refuses unless it is still the same, on the same day, and
 *   its title starts with `[TEST]`.
 * - One rule for everything else: when anything is not as expected, nothing is changed any more, except to clean up. `step`
 *   sees to that. The two exceptions are `IvySaidNo`, Ivy refused and
 *   nothing has changed, and `NotTried`, a step had nothing to work with.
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
  "journal list",
];
/** The two days `journal list` is asked for. The adapter has no option for them, so they come with the command. */
const JOURNAL_DAYS =
  /^(journal list) --from=\d{4}-\d{2}-\d{2} --to=\d{4}-\d{2}-\d{2}$/;
/** A day, or a moment as the journal writes it. */
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
/** All 36 characters. Ivy also accepts a part of an id, and a part can mean another task. */
const COMPLETE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Change =
  | { kind: "complete"; on?: "today" | "yesterday" }
  | { kind: "move"; to: string }
  | { kind: "delete" };

type Changed =
  | { accepted: true; data: unknown; fields: string[] }
  | { accepted: false; code: string };

/** One `[TEST]` item of a reply, with what the Agenda reads of it. */
export interface Item {
  id: string;
  title: string;
  state: string;
  day?: string;
  repeat?: string;
  time?: string;
  interestId?: string;
  /** Every other field with a date in it, by name, e.g. `doneDay 2026-12-28`. */
  otherDates: string[];
  /** Everything but id and day: state, rule, time and the rest, to tell whether a date is still what it was. */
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
  /** One for each day the Agenda reads, from today on. */
  dates: Item[];
}

/** Where a change has to leave an item: on one of these days, or, when there are none, in Ideas. */
interface Goal {
  days: string[];
  state: "incomplete" | "completed";
}

/** What Ivy shows of one item after it was moved. `undefined`: not there. */
export interface Shown {
  sameId: boolean;
  taskShow?: Item;
  dayShow?: Item;
  index?: Item;
  search?: Item;
  agenda: "own row" | "hidden behind its series" | "not there";
}

export interface OthersKept {
  /** Days, or `Ideas`, where another item with the title is not what it was. */
  changedDays: string[];
  /** The day the date left lists an open one again. */
  cameBack: boolean;
  /** The other dates are the same, but some have another id now. */
  newIds: boolean;
}

/** A date of a series that was changed: as it was, and as Ivy shows it now. */
interface ChangedDate {
  series: Series;
  original: Item;
  now: Item;
}

/** Ivy refused a change, and everything is as it was before. The other steps go on. */
class IvySaidNo extends Error {
  constructor(
    what: string,
    readonly code: string,
  ) {
    super(`${what}: Ivy refused it with "${code}", and nothing changed`);
  }
}

/** The step needs what an earlier one did not deliver. It has changed nothing, and the other steps go on. */
class NotTried extends Error {}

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

/** Every value in a reply with the names that lead to it, e.g. `moved[].id`. No key that could itself be a value. */
function leavesOf(value: unknown, path = ""): [string, unknown][] {
  if (Array.isArray(value)) {
    const inner = value.flatMap((each) => leavesOf(each, `${path}[]`));
    return inner.length > 0 ? inner : [[`${path}[]`, undefined]];
  }
  if (typeof value !== "object" || value === null) return [[path, value]];
  return Object.entries(value).flatMap(([key, inner]) => {
    const name = /^[A-Za-z]{1,30}$/.test(key) ? key : "(unnamed)";
    return leavesOf(inner, path === "" ? name : `${path}.${name}`);
  });
}

/** The names only, never a value. */
const fieldsOf = (value: unknown) => [
  ...new Set(leavesOf(value).map(([name]) => name)),
];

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
    // Title and notes are Mark's words, also when they are a date.
    otherDates: leavesOf({ ...value, day: "", title: "", notes: "" })
      .filter(([, inner]) => DATE.test(String(inner)))
      .map(([name, inner]) => `${name} ${inner}`),
    facts: JSON.stringify([
      ...[state, repeat ?? null, repeatAfter ?? null, time ?? null],
      ...[interestId ?? null, supertask ?? null, notes ?? null],
    ]),
  };
}

const isOpen = (item: Item) => item.state === "incomplete";
const placeOf = (item: Item) => item.day ?? "Ideas";

/** Every item of a snapshot once. One that `day show`, search and index show differently stays in as several. */
function entriesOf({ days, search, index }: Snapshot): Item[] {
  const all = [...days.values(), search, index].flat();
  const key = (item: Item) => [item.id, placeOf(item), item.facts].join();
  return [...new Map(all.map((item) => [key(item), item])).values()];
}

/**
 * The days a completed task may be on. Ivy left the first one on its planned day although `--on` named another (measured
 * 2026-12-29), so which one it is, is an answer and not an error.
 */
const daysToComplete = (
  { on }: Extract<Change, { kind: "complete" }>,
  { day }: Item,
  today: string,
) => ({
  "its planned day": day,
  ...(on && {
    "the day asked for": on === "today" ? today : addDays(today, -1),
  }),
  today,
});

function goalOf(how: Change, original: Item, today: string): Goal {
  if (how.kind === "complete") {
    const days = Object.values(daysToComplete(how, original, today));
    return {
      days: [...new Set(days)].filter((day) => day !== undefined),
      state: "completed",
    };
  }
  const days = how.kind === "move" && how.to !== "ideas" ? [how.to] : [];
  return { days, state: "incomplete" };
}

/** What is different apart from the one item that was `original` before and is `now` after. Order does not count. */
function compare(
  before: Snapshot,
  after: Snapshot,
  original?: Item,
  now?: Item,
): OthersKept {
  const without = (snapshot: Snapshot, out?: Item) =>
    entriesOf(snapshot).filter(
      (item) =>
        !(item.id === out?.id && item.day === out.day) ||
        item.state !== out.state,
    );
  const was = without(before, original);
  const is = without(after, now);
  const result: OthersKept = {
    changedDays: [],
    cameBack: false,
    newIds: false,
  };
  for (const place of new Set([...was, ...is].map(placeOf))) {
    const at = (items: Item[]) => items.filter((i) => placeOf(i) === place);
    const same = (field: "facts" | "id") => {
      const sorted = (items: Item[]) =>
        at(items)
          .map((i) => i[field])
          .sort();
      return sorted(was).join() === sorted(is).join();
    };
    const left = original !== undefined && place === placeOf(original);
    if (same("facts")) result.newIds ||= !same("id");
    // The day the date left is told apart: an open one there again is a new date, not a changed one.
    else if (left && at(was).length === 0 && at(is).every(isOpen)) {
      result.cameBack = true;
    } else result.changedDays.push(place);
  }
  result.changedDays.sort();
  return result;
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

function othersInWords(others: OthersKept, { days }: Snapshot): string {
  const { changedDays, cameBack, newIds } = others;
  const read = [...days.keys()];
  return [
    changedDays.length === 0
      ? "all other dates stayed as they were"
      : `OTHER DATES CHANGED on ${changedDays.join(", ")}`,
    ...(newIds ? ["some of them have another id now"] : []),
    ...(cameBack ? ["the day it left has an open one again"] : []),
    `compared: every day from ${read[0]} to ${read.at(-1)}, beyond them and in Ideas only what search and index show`,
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
  /** Titles Ivy was asked to add and has not given an id for. */
  const unconfirmed = new Set<string>();
  /** Why nothing may be changed any more. */
  let stopped: string | undefined;
  let running: Promise<unknown> | undefined;
  const changedDates = new Map<RepeatNumber, ChangedDate>();
  /** What Ivy said when it refused to change a date. */
  const refusals = new Map<RepeatNumber, string>();

  // ---- calling Ivy ----

  /** Only what cannot change anything gets through here. */
  const readOnly: AgendaRun = async (call) => {
    const command = call.sub.join(" ").replace(JOURNAL_DAYS, "$1");
    if (!READS.includes(command) || call.class === "write") {
      throw new Error("refused: this is not one of the reading commands");
    }
    return ivy({ ...call, class: "read" });
  };

  async function read(call: IvyCall): Promise<RecordLike> {
    const result = await readOnly(call);
    if (result.kind === "ok") return recordOf(result.data, "data");
    const why = result.kind === "error" ? result.code : result.kind;
    const command = call.sub.slice(0, 2).join(" ");
    throw new Error(`Ivy did not answer "${command}": ${why}`);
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
    throw new Error(
      `the outcome of "${sub.slice(0, 2).join(" ")}" is unknown (${result.kind})`,
    );
  }

  function refuse(why: string): never {
    throw new Error(`refused: ${why}`);
  }

  /**
   * The only way to change a task that exists. Between its own reading and the change lie some hundredths of a second;
   * Ivy has no way to do both in one.
   */
  async function change(task: Item, what: Change): Promise<Changed> {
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
    // To delete, `made` is enough: the test has changed the task itself since it added it.
    const same = now.day === task.day && now.facts === task.facts;
    if (!same && what.kind !== "delete") {
      refuse("its day, state, rule or time is not what it was when chosen");
    }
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
    unconfirmed.add(title);
    const added = await write(["task", "add", `--on=${day}`], title);
    if (!added.accepted) {
      if ((await searchFor(title)).length > 0) {
        throw new Error(`Ivy answered "${added.code}", but added "${title}"`);
      }
      unconfirmed.delete(title);
      throw new IvySaidNo(`"task add" of "${title}"`, added.code);
    }
    // The reply of `task add` is not measured, so the task is looked for in every list of it.
    const lists = Object.values(recordOf(added.data, "data")).filter((value) =>
      Array.isArray(value),
    );
    const ids = (lists.flat() as RecordLike[])
      .filter((each) => each?.title === title)
      .map((each) => String(each.id));
    const [id] = ids;
    if (new Set(ids).size !== 1 || !COMPLETE_ID.test(id)) {
      throw new Error(`Ivy did not say clearly which id "${title}" got`);
    }
    made.set(id, title);
    unconfirmed.delete(title);
    const now = await show(id);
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

  /** Everything with this exact title: yesterday and the days the Agenda reads, 8 at a time, then search and index. */
  async function look(title: string, today: string): Promise<Snapshot> {
    const wanted: string[] = [];
    const last = lastDayShown(today);
    for (let day = addDays(today, -1); day <= last; day = addDays(day, 1)) {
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
   * One of Mark's four, only when every day from today on has exactly one date with that title, open, and all of them
   * are alike. Anything else means a second series, or one an earlier run has used. An old date that went back to Ideas
   * or stayed on an ended day is no series and is left alone.
   */
  async function takeSeries(number: RepeatNumber): Promise<Series> {
    const title = repeatTitle(number);
    const stop = (why: string): never => {
      throw new Error(`stopped before changing "${title}": ${why}`);
    };
    const { today } = await todayInIvy();
    const before = await look(title, today);
    // "Ideas" sorts after every day, so what is in Ideas counts here too.
    const all = entriesOf(before).filter((item) => placeOf(item) >= today);
    const last = lastDayShown(today);
    const dates: Item[] = [];
    for (let day = today; day <= last; day = addDays(day, 1)) {
      const here = all.filter((item) => item.day === day);
      if (here.length !== 1 || !isOpen(here[0])) {
        stop(
          `it needs exactly one open date on every day from today, and nothing else. ${day} has ${here.length}, ${here.filter(isOpen).length} of them open. It is missing, there are two series, or an earlier run has used it.`,
        );
      }
      dates.push(here[0]);
    }
    if (all.some((item) => item.day !== undefined && item.day > last)) {
      stop(`there is another task with this title after ${last}.`);
    }
    if (new Set(all.map((item) => item.id)).size < all.length) {
      stop("Ivy shows one id in two places.");
    }
    if (dates.some((date) => date.repeat !== DAILY)) {
      stop("it does not repeat every day.");
    }
    if (new Set(dates.map((date) => date.facts)).size > 1) {
      stop("its dates are not all alike, so they may belong to two series.");
    }
    return { title, today, before, dates };
  }

  /**
   * The item a change was made to, only where and in the state the change should have put it. Under its old id, or, when
   * that one is not there, as the one item there that was nowhere before.
   */
  async function landed(
    before: Snapshot,
    after: Snapshot,
    original: Item,
    goal: Goal,
  ): Promise<Item> {
    const isThere = (item?: Item) =>
      item?.state === goal.state &&
      (item.day ? goal.days.includes(item.day) : goal.days.length === 0);
    const known = new Set(entriesOf(before).map((item) => item.id));
    const there = entriesOf(after).filter(isThere);
    const fresh = there.filter((item) => !known.has(item.id));
    const found =
      there.find((item) => item.id === original.id) ??
      (fresh.length === 1 ? fresh[0] : undefined);
    const now = await show(found?.id ?? original.id);
    if (!found || !now || !isThere(now)) {
      throw new Error(
        `it is not where it should be, ${goal.state} ${goal.days.length > 0 ? `on ${goal.days.join(" or ")}` : "in Ideas"}: ${inWords(now)}`,
      );
    }
    return now;
  }

  /**
   * Makes one change, writes down Ivy's answer before anything else can fail, reads everything with that title again and
   * says what became of it. Throws unless the item is where it should be and nothing else has changed.
   */
  async function carryOut(
    what: string,
    { title, today, before }: Omit<Series, "dates">,
    original: Item,
    how: Change,
    changed: (now: Item) => void = () => undefined,
  ) {
    const goal = goalOf(how, original, today);
    if ((await todayInIvy()).today !== today) {
      throw new Error(`${what}: Ivy's day has turned meanwhile`);
    }
    const answer = await change(original, how);
    say(
      `${what}: ${answer.accepted ? `Ivy accepted it. Reply: ${answer.fields.join(", ")}` : `Ivy answered "${answer.code}"`}.`,
    );
    const after = await look(title, today);
    if (!answer.accepted) {
      const { changedDays, newIds } = compare(before, after);
      if (changedDays.length > 0) {
        throw new Error(`${what}: "${answer.code}", yet something has changed`);
      }
      say(
        `${what}: REFUSED with "${answer.code}", nothing changed${newIds ? ", but some dates have another id now" : ""}.`,
      );
      throw new IvySaidNo(what, answer.code);
    }
    const now = await landed(before, after, original, goal).catch((failure) => {
      say(`${what}: ${failure.message}.`);
      throw failure;
    });
    changed(now);
    const others = compare(before, after, original, now);
    say(
      `${what}: now ${inWords(now)}${now.id === original.id ? "" : ", under another id"}; ${othersInWords(others, after)}.`,
    );
    if (how.kind === "complete") {
      const named = Object.entries(daysToComplete(how, original, today))
        .filter(([, day]) => day === now.day)
        .map(([name]) => name);
      say(
        `${what}: completed on ${named.join(" and ")}, ${now.day}; other dates in "task show": ${now.otherDates.join(", ") || "none"}; ${await journalOf(now, today)}.`,
      );
    }
    if (others.changedDays.length > 0 || others.cameBack) {
      throw new Error(`${what}: it changed more than the one date`);
    }
    return { ...others, now, after, fields: answer.fields };
  }

  /**
   * Where the journal has a completed task. It lists what was done, whatever its title, so everything but the entries with
   * this exact title is dropped here.
   */
  async function journalOf({ id, title }: Item, today: string) {
    const [from, to] = [addDays(today, -1), lastDayShown(today)];
    const { days } = await read({
      sub: ["journal", "list", `--from=${from}`, `--to=${to}`],
    });
    const found = listOf(days, "days").flatMap(({ day, entries }) =>
      listOf(entries, "entries").flatMap(({ at, kind, item }) => {
        const task = item === undefined ? {} : recordOf(item, "item");
        if (task.title !== title) return [];
        const what = kind === "task" || kind === "session" ? kind : "other";
        const when = DATE.test(String(at)) ? at : "an unreadable time";
        const other = task.id === id ? "" : ", under another id";
        return [
          `on ${isDay(day) ? day : "an unreadable day"} (${what}, at ${when}${other})`,
        ];
      }),
    );
    return `journal (${from} to ${to}): ${found.join(", ") || "no entry"}`;
  }

  async function lookAt(
    { series, original, now }: ChangedDate,
    after: Snapshot,
  ): Promise<Shown> {
    const withId = (items: Item[]) => items.find((item) => item.id === now.id);
    const reading = await readAgenda(readOnly);
    if (reading.kind !== "ok") {
      throw new Error(`the Agenda could not be read: ${reading.kind}`);
    }
    const taskShow = await show(now.id);
    if (taskShow?.day !== now.day || taskShow?.facts !== now.facts) {
      throw new Error("the date is no longer what this run made of it");
    }
    const rows = reading.tasks.filter((task) => task.title === series.title);
    const listed = withId([...after.days.values()].flat());
    return {
      sameId: now.id === original.id,
      taskShow,
      dayShow: listed,
      index: withId(after.index),
      search: withId(after.search),
      agenda: rows.some((row) => row.id === now.id)
        ? "own row"
        : listed && isOpen(listed)
          ? "hidden behind its series"
          : "not there",
    };
  }

  // ---- the steps ----

  /**
   * The one rule: whatever goes wrong in a step, nothing is changed any more, unless Ivy just said no or there was
   * nothing to work with. And one step at a time: one that ran into its time limit may still be running.
   */
  function step<Given extends unknown[], Result>(
    work: (...given: Given) => Promise<Result>,
  ) {
    return async (...given: Given): Promise<Result> => {
      try {
        if (running) throw new Error("the step before this one has not ended");
        const mine = work(...given);
        running = mine.finally(() => (running = undefined));
        return (await running) as Result;
      } catch (failure) {
        if (!(failure instanceof IvySaidNo || failure instanceof NotTried)) {
          stopped ??= (failure as Error).message;
        }
        throw failure;
      }
    };
  }

  /** R15: a one-off task, completed with `--on`. */
  const completeOneOffOn = step(
    async (where: "a later day" | "today", on: "today" | "yesterday") => {
      const { today, dayState, version } = await todayInIvy();
      const start = where === "today" ? today : addDays(today, 5);
      const name = `${where === "today" ? "today" : "later"}-on-${on}`;
      const task = await add(name, start);
      const before = await look(task.title, today);
      const what = `R15: a task on ${where}, "task complete --on=${on}", today is ${dayState} (${version})`;
      try {
        const { now } = await carryOut(
          what,
          { title: task.title, today, before },
          task,
          { kind: "complete", on },
        );
        return { answer: "accepted" as const, dayState, day: now.day };
      } catch (failure) {
        if (!(failure instanceof IvySaidNo)) throw failure;
        return { answer: "refused" as const, dayState, code: failure.code };
      }
    },
  );

  /** R17: what the replies carry. */
  const replies = step(async () => {
    const { today } = await todayInIvy();
    const task = await add("replies", addDays(today, 1));
    const { title } = task;
    const day = addDays(today, 3);
    const move = await carryOut(
      'R17: "task move"',
      { title, today, before: await look(title, today) },
      task,
      { kind: "move", to: day },
    );
    const complete = await carryOut(
      'R17: "task complete"',
      { title, today, before: move.after },
      move.now,
      { kind: "complete" },
    );
    return {
      moveFields: move.fields,
      completeFields: complete.fields,
      completedOn: complete.now.day,
    };
  });

  /** Whether all four are there as they have to be. Changes nothing. */
  const checkRepeats = step(async () => {
    for (const number of REPEATS) {
      const { title, dates } = await takeSeries(number);
      const { interestId, time } = dates[0];
      say(
        `Ready: "${title}", every day, ${interestId ? "with an interest" : "WITHOUT an interest, so the index can't show it"}, ${time ? `at ${time}` : "WITHOUT a time, so whether a date keeps its time stays open"}.`,
      );
    }
  });

  /** R18: one change to today's or tomorrow's date of a series. Ivy does not know the ids of later ones. */
  const changeDate = (
    number: RepeatNumber,
    date: "today's" | "tomorrow's",
    does: string,
    how: (today: string) => Change,
  ) =>
    step(async () => {
      const series = await takeSeries(number);
      const original = series.dates[date === "today's" ? 0 : 1];
      return carryOut(
        `R18: "${series.title}", ${date} date ${does}`,
        series,
        original,
        how(series.today),
        (now) => changedDates.set(number, { series, original, now }),
      ).catch((failure) => {
        if (failure instanceof IvySaidNo) refusals.set(number, failure.message);
        throw failure;
      });
    });
  function notTried(example: string, why: string): never {
    say(`${example}: not tried: ${why}.`);
    throw new NotTried(`not tried: ${why}`);
  }
  /** The date an earlier step has changed, for a step that goes on with it. */
  const dateFrom = (number: RepeatNumber, example: string): ChangedDate =>
    changedDates.get(number) ??
    notTried(
      example,
      `there is no changed date of "${repeatTitle(number)}" to look at. ${refusals.get(number) ?? stopped ?? "The step that changes it did not run"}`,
    );
  const targetDay = (today: string) => addDays(today, DAYS_TO_MOVE);
  const completeToday = changeDate(1, "today's", "completed", () => ({
    kind: "complete",
  }));
  const moveDate = changeDate(
    2,
    "tomorrow's",
    `moved ${DAYS_TO_MOVE} days from today`,
    (today) => ({ kind: "move", to: targetDay(today) }),
  );
  const sendDateToIdeas = changeDate(3, "tomorrow's", "moved to Ideas", () => ({
    kind: "move",
    to: "ideas",
  }));
  const completeLaterDate = changeDate(
    4,
    "tomorrow's",
    "completed as today",
    () => ({ kind: "complete", on: "today" }),
  );

  /** R3: how Ivy and the Agenda show the date `moveDate` has moved. Changes nothing. */
  const lookAtMovedDate = step(async () => {
    const moved = dateFrom(2, "E18.5");
    const { title, today } = moved.series;
    const shown = await lookAt(moved, await look(title, today));
    say(
      `R3: the moved date of "${title}" (before: ${inWords(moved.original)}): ${wordsFor(shown)}.`,
    );
    return shown;
  });

  /** R3: the same for the date `sendDateToIdeas` has sent away, there and after it is planned again. */
  const planDateAgain = step(async () => {
    const inIdeas = dateFrom(3, "E18.6");
    const { series, original, now } = inIdeas;
    const { title, today } = series;
    const before = await look(title, today);
    const asIdea = await lookAt(inIdeas, before);
    say(
      `R3: the date of "${title}" in Ideas (before: ${inWords(original)}): ${wordsFor(asIdea)}.`,
    );
    if (!asIdea.sameId) {
      notTried("E18.6", "the date in Ideas has another id, so it stays there");
    }
    const day = targetDay(today);
    // `change` refuses unless this very item is still open and without a day, as `landed` has found it.
    const planned = await carryOut(
      `R3: "${title}", the date in Ideas planned on ${day}`,
      { title, today, before },
      now,
      { kind: "move", to: day },
    );
    const again = await lookAt({ ...inIdeas, now: planned.now }, planned.after);
    say(`R3: the date of "${title}" planned again: ${wordsFor(again)}.`);
    return { ...planned, asIdea, again };
  });

  /**
   * Deletes what this run made, one by one, and says what is left. It never deletes by title: a task whose adding was
   * not confirmed is only named.
   */
  async function cleanUp(): Promise<void> {
    stopped ??= "the clean-up has begun";
    await running?.catch(() => undefined);
    const left = [...unconfirmed].map(
      (title) => `possibly "${title}", which Ivy never confirmed adding`,
    );
    const generated = [...made.values(), ...unconfirmed];
    const inHistory: string[] = [];
    const name = (task: Pick<Item, "id" | "title">) =>
      `"${task.title}" (${task.id})`;
    for (const [id, title] of [...made]) {
      const task = { id, title };
      try {
        // Whatever comes of the deletion, what Ivy shows afterwards decides: it may have deleted without answering.
        const item = await show(id);
        if (item) {
          await change({ ...item, title }, { kind: "delete" }).catch(
            () => undefined,
          );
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
        // Somebody may have added words to a title: only the part made up here is printed.
        const title =
          generated.find((own) => String(each.title).startsWith(own)) ??
          ownPrefix;
        const item = { ...itemOf(each), title };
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
    add: step(add),
    change: step(change),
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
