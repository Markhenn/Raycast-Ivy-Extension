import { addDays, fitsSchedule, isDay, parseSchedule } from "./agenda-day";
import type { IvyCall } from "./lib/ivy";
import type { Interest, IvyNote, IvyResult, Task } from "./lib/types";

/**
 * The adapter's `run`, passed in rather than imported, as in `quick-add-logic.ts`. The payload is `unknown` on
 * purpose: what Ivy sent has to go through the checks below before anything can read a field of it.
 */
export type AgendaRun = (call: IvyCall) => Promise<IvyResult<unknown>>;

/**
 * The mark of a checked item. The symbol is not exported, so no other file can build a `PlannedTask`, and `parseItem`
 * is the only function here that sets it.
 */
const checked: unique symbol = Symbol("checked by parseItem");

/** One item of any reply, every field checked. Without a day it is an idea. */
type CheckedItem = Omit<Task, "day"> & {
  readonly [checked]: true;
  day?: string;
};

/** An open task on a day that has not ended (R1). */
export type PlannedTask = Task & {
  readonly [checked]: true;
  /** Ivy does not know this row's id, so nothing can be done to it from here (R4). */
  lookOnly: boolean;
};

/** Where Ivy's list of changes stood. Only `isToken` makes one: the symbol is not exported and never set. */
declare const checkedToken: unique symbol;
export type ChangeToken = string & { readonly [checkedToken]: true };

/** Whether a day is planned, going or done. Only `isDayState` makes one, as with `ChangeToken`. */
declare const checkedDayState: unique symbol;
export type DayState = ("planning" | "going" | "done") & {
  readonly [checkedDayState]: true;
};

export interface AgendaReading {
  kind: "ok";
  /** Ivy's today, which is not always this Mac's (E2.4). */
  today: string;
  /** Today's, from the reply that listed today's tasks. Once it is going, Ivy refuses some changes (R12). */
  dayState: DayState;
  /** Whether Ivy itself runs. Only then does it bring in what was changed on other devices (R21). */
  ivyRunning: boolean;
  /** Taken before the tasks were read, so a change made during the reading is found by the next check (R20). */
  token: ChangeToken;
  /** In date order; within a day `day show` was asked for, in Ivy's own order. */
  tasks: PlannedTask[];
  /** Ivy's remarks, each once, without the one that is normal (E5.5). */
  notes: IvyNote[];
}

/** Whatever stopped the reading: any outcome of a call except `ok`. */
export type AgendaFailure = Exclude<IvyResult<never>, { kind: "ok" }>;

/** The search finds words by how they begin, so one search per letter and digit finds nearly every title (R2). */
const FIRST_CHARACTERS = [..."abcdefghijklmnopqrstuvwxyz0123456789"];
/** Today and the 62 days after it, because no two months are longer (E2.10). */
const DAYS_SHOWN = 63;
const MAX_CALLS_AT_ONCE = 8;
/** Every reply can carry it, and it is normal: tasks of ended days wait to go back to Ideas (E5.5). */
const NORMAL_NOTE = "overdue-days-pending";

/** Open means "incomplete" (R1). */
const OPEN = "incomplete";
const TASK_STATES = [OPEN, "completed", "canceled"];
const DAY_ENDED = "done";
const DAY_STATES = ["planning", "going", DAY_ENDED];

/** All 36 characters. Ivy also accepts a part of an id, so a cut-off one could change another task. */
const COMPLETE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A reply that parsed but lacks something. Names the field, never its value: a value may be a title. */
class BadReply extends Error {}

/** Ends the reading. Carries the failure from the call that caused it out to `readAgenda`. */
class ReadingStopped extends Error {
  constructor(readonly failure: AgendaFailure) {
    super("the reading stopped");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new BadReply(what);
  return value;
}

function listOf(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new BadReply(what);
  return value;
}

function optionalText(value: unknown, what: string): string | undefined {
  if (value !== undefined && typeof value !== "string") {
    throw new BadReply(what);
  }
  return value;
}

function parseInterest(value: unknown): Interest | undefined {
  if (value === undefined) return undefined;
  const { id, title } = recordOf(value, "interest");
  if (typeof id !== "string") throw new BadReply("interest id");
  if (typeof title !== "string") throw new BadReply("interest title");
  return { id, title };
}

/**
 * The one way from Ivy's replies to an item. It checks finished items too: one bad item fails its call, because an item
 * skipped without a word is a task lost without a word (E5.3). `dayOfReply` is for `day show`, whose items carry no
 * day of their own.
 */
function parseItem(value: unknown, dayOfReply?: string): CheckedItem {
  const item = recordOf(value, "task");
  const { id, title, state, supertask, day } = item;
  if (typeof id !== "string" || !COMPLETE_ID.test(id)) {
    throw new BadReply("task id");
  }
  if (typeof title !== "string") throw new BadReply("task title");
  // An unknown state fails: treating it as "not open" would make tasks disappear.
  if (typeof state !== "string" || !TASK_STATES.includes(state)) {
    throw new BadReply("task state");
  }
  if (typeof supertask !== "boolean") throw new BadReply("supertask");
  if (day !== undefined && !isDay(day)) throw new BadReply("task day");
  return {
    [checked]: true,
    id,
    title,
    state,
    supertask,
    day: dayOfReply ?? day,
    notes: optionalText(item.notes, "task notes"),
    time: optionalText(item.time, "task time"),
    repeat: optionalText(item.repeat, "repeat"),
    repeatAfter: optionalText(item.repeatAfter, "repeatAfter"),
    interest: parseInterest(item.interest),
  };
}

function isDayState(value: unknown): value is DayState {
  return typeof value === "string" && DAY_STATES.includes(value);
}

/** Today, its state, and whether Ivy runs. A reading does not use this state, only a check does: see `parseToday`. */
function parseStatus(
  data: unknown,
): Pick<AgendaReading, "today" | "dayState" | "ivyRunning"> {
  const { today, dayState, appRunning } = recordOf(data, "data");
  if (!isDay(today)) throw new BadReply("today");
  if (!isDayState(dayState)) throw new BadReply("dayState");
  if (typeof appRunning !== "boolean") throw new BadReply("appRunning");
  return { today, dayState, ivyRunning: appRunning };
}

function isToken(value: unknown): value is ChangeToken {
  return typeof value === "string" && value !== "";
}

function parseToken(data: unknown): ChangeToken {
  const { token } = recordOf(data, "data");
  if (!isToken(token)) throw new BadReply("token");
  return token;
}

/** `interests: []` is a valid answer (E5.4). The items keep their own interest, so the grouping is dropped. */
function parseIndex(data: unknown): CheckedItem[] {
  const { interests } = recordOf(data, "data");
  return listOf(interests, "interests").flatMap((value) => {
    const interest = recordOf(value, "interest");
    const tasks = listOf(interest.tasks, "tasks").map((task) =>
      parseItem(task),
    );
    // Without this a task whose day went missing would pass for an idea.
    if (tasks.some((task) => task.day === undefined)) {
      throw new BadReply("task day");
    }
    const ideas = listOf(interest.ideas, "ideas").map((idea) =>
      parseItem(idea),
    );
    return [...tasks, ...ideas];
  });
}

function parseSearch(data: unknown): CheckedItem[] {
  const { results } = recordOf(data, "data");
  return listOf(results, "results").map((item) => parseItem(item));
}

function parseDay(data: unknown, asked: string): CheckedItem[] {
  const { day, items } = recordOf(data, "data");
  if (day !== asked) throw new BadReply("day");
  return listOf(items, "items").map((item) => parseItem(item, asked));
}

/**
 * Today's reply also says today's state, and a reading does not take it from `status`: today can be marked done after
 * that has answered (E2.9). This reply comes after the token, so whatever happens to today later, the next check finds.
 */
function parseToday(
  data: unknown,
  today: string,
): { items: CheckedItem[]; dayState: DayState } {
  const { state } = recordOf(data, "data");
  if (!isDayState(state)) throw new BadReply("day state");
  return { items: parseDay(data, today), dayState: state };
}

/** Never more than `MAX_CALLS_AT_ONCE` calls running, whichever reading they belong to. */
class CallQueue {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  async inTurn<Answer>(job: () => Promise<Answer>): Promise<Answer> {
    if (this.running < MAX_CALLS_AT_ONCE) this.running += 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      return await job();
    } finally {
      // The place goes straight to the next in line, so a newcomer cannot take it in between.
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }
}

/** One for the whole module, because there is one Ivy, whichever `run` leads to it and whoever asks (E2.8). */
const queue = new CallQueue();

interface Answer<Value> {
  value: Value;
  notes: IvyNote[];
}

/** One call to Ivy, in turn with all others. Gives the checked answer, or throws. */
type Ask = <Value>(
  sub: string[],
  parse: (data: unknown) => Value,
  more?: Pick<IvyCall, "positional" | "options">,
) => Promise<Answer<Value>>;

/** For the calls of one reading or one check. Once one of them failed or `signal` is aborted, no other one starts. */
function askerFor(run: AgendaRun, signal?: AbortSignal): Ask {
  /** What stopped these calls, the first time something did. Every later one ends with the same. */
  let stop: unknown;
  return (sub, parse, more = {}) =>
    queue.inTurn(async () => {
      signal?.throwIfAborted();
      if (stop !== undefined) throw stop;
      try {
        const result = await run({ sub, class: "read", ...more });
        if (result.kind !== "ok") throw new ReadingStopped(result);
        return { value: parse(result.data), notes: result.notes };
      } catch (failure) {
        const name = [...sub, ...(more.positional ?? [])].join(" ");
        // Set while this call still holds its place in the queue. One step later the next call would have started.
        stop ??=
          failure instanceof BadReply
            ? new ReadingStopped({
                kind: "unreadable",
                title: "Ivy's reply could not be read.",
                detail: `Ivy answered "${name}", but without a readable ${failure.message}.`,
              })
            : failure;
        throw stop;
      }
    });
}

/**
 * One change of one task, in turn with all other calls (E2.8), and never tried a second time. An aborted `signal` keeps
 * a change that is still waiting from starting; one that has started runs to its end.
 */
export function changeTask(
  run: AgendaRun,
  call: Omit<IvyCall, "class">,
  signal: AbortSignal,
): Promise<IvyResult<unknown>> {
  return queue.inTurn(async () => {
    signal.throwIfAborted();
    return run({ ...call, class: "write" });
  });
}

/**
 * All of Ivy's planned tasks in one list, or the first failure and no list (R5). Every call of this reads anew, so the
 * answer is never older than the question (E11.5).
 *
 * Whoever no longer wants the answer aborts `signal`: no further call starts, and the promise rejects or gives an
 * answer nobody may use.
 */
export async function readAgenda(
  run: AgendaRun,
  signal?: AbortSignal,
): Promise<AgendaReading | AgendaFailure> {
  try {
    return await readEverything(askerFor(run, signal));
  } catch (failure) {
    if (failure instanceof ReadingStopped) return failure.failure;
    throw failure;
  }
}

/**
 * Whether `reading` is still what Ivy has (R20). Yes means: the same day in the same state, the same token, and Ivy
 * running or not as before. `status` has to be asked, because the token can stay the same when the day turns (E20.9)
 * and perhaps when it is begun (E20.15). What went wrong is not told: the reading that follows shows it, if it still is
 * (E20.4). For `signal` see `readAgenda`.
 */
export async function checkAgenda(
  run: AgendaRun,
  { today, dayState, ivyRunning, token }: AgendaReading,
  signal?: AbortSignal,
): Promise<"same" | "changed" | "failed"> {
  const ask = askerFor(run, signal);
  try {
    const status = (await ask(["status"], parseStatus)).value;
    const sameStatus =
      status.today === today &&
      status.dayState === dayState &&
      status.ivyRunning === ivyRunning;
    if (!sameStatus) return "changed";
    const options = { since: token };
    const now = await ask(["changes"], parseToken, { options });
    return now.value === token ? "same" : "changed";
  } catch (failure) {
    if (failure instanceof ReadingStopped) return "failed";
    throw failure;
  }
}

/** The last day `day show` is asked for. Up to here the tasks of a day come in Ivy's own order (E7.3). */
export function lastDayShown(today: string): string {
  return addDays(today, DAYS_SHOWN - 1);
}

async function readEverything(ask: Ask): Promise<AgendaReading> {
  const status = await ask(["status"], parseStatus);
  const { today, ivyRunning } = status.value;
  const token = await ask(["changes"], parseToken);
  const [index, searches, todayReply, laterReplies] = await Promise.all([
    ask(["interest", "list"], parseIndex, { options: { withTasks: true } }),
    Promise.all(
      FIRST_CHARACTERS.map((character) =>
        ask(["task", "search"], parseSearch, { positional: [character] }),
      ),
    ),
    ask(["day", "show"], (data) => parseToday(data, today), {
      positional: [today],
    }),
    Promise.all(
      Array.from({ length: DAYS_SHOWN - 1 }, (_, offset) => {
        const day = addDays(today, offset + 1);
        return ask(["day", "show"], (data) => parseDay(data, day), {
          positional: [day],
        });
      }),
    ),
  ]);

  const { dayState } = todayReply.value;
  const onDays = [
    ...todayReply.value.items,
    ...laterReplies.flatMap((answer) => answer.value),
  ];
  const stored = [index, ...searches].flatMap((answer) => answer.value);
  return {
    kind: "ok",
    today,
    dayState,
    ivyRunning,
    token: token.value,
    tasks: plannedTasks(onDays, stored, today, dayState === DAY_ENDED),
    notes: worthShowing([
      status,
      token,
      index,
      ...searches,
      todayReply,
      ...laterReplies,
    ]),
  };
}

/** `onDays` is what `day show` answered, `stored` the index and then the searches. */
function plannedTasks(
  onDays: CheckedItem[],
  stored: CheckedItem[],
  today: string,
  todayEnded: boolean,
): PlannedTask[] {
  const tomorrow = addDays(today, 1);
  const firstOpenDay = todayEnded ? tomorrow : today;

  // The first answer for an id stays. That is the order of E2.7, and of two `day show` answers the earlier day.
  const byId = new Map<string, CheckedItem>();
  for (const item of [...onDays, ...stored]) {
    // An ended day still lists open tasks that have left it. Such an entry is no row, and must not hide the task's new
    // day either, so it goes before the merge (E1.7). A finished one stays: the task is done, whatever others say.
    const hasEnded = item.day !== undefined && item.day < firstOpenDay;
    if (item.state === OPEN && hasEnded) continue;
    if (!byId.has(item.id)) byId.set(item.id, item);
  }

  const storedIds = new Set(stored.map((item) => item.id));
  const planned: PlannedTask[] = [];
  for (const item of byId.values()) {
    const { day } = item;
    if (item.state !== OPEN || day === undefined) continue;
    // Ivy calculates the dates of a scheduled repeat and knows the ids of today's and tomorrow's only (R4).
    const lookOnly =
      item.repeat !== undefined && day > tomorrow && !storedIds.has(item.id);
    planned.push({ ...item, day, lookOnly });
  }

  planned.sort((one, other) =>
    one.day === other.day ? 0 : one.day < other.day ? -1 : 1,
  );
  return onePerSeries(planned);
}

/**
 * Ivy gives a series no id of its own, so these four say which rows are the same scheduled task (R3). A task that
 * repeats after completion has none: Ivy stores each one, so two of them are two tasks (E3.9).
 */
function seriesKey(task: PlannedTask): string | undefined {
  const { title, interest, repeat, time } = task;
  if (repeat === undefined) return undefined;
  return JSON.stringify([title, interest?.id, repeat, time]);
}

/**
 * One row per series, plus one for each date that can be recognised as moved (R3). Takes the tasks in date order, so the
 * first of a series is its earliest date, look-only or not (E3.3).
 */
function onePerSeries(tasks: PlannedTask[]): PlannedTask[] {
  const series = new Map<string, PlannedTask[]>();
  const rows = new Set<PlannedTask>();
  for (const task of tasks) {
    const key = seriesKey(task);
    if (key === undefined) rows.add(task);
    else series.set(key, [...(series.get(key) ?? []), task]);
  }
  for (const dates of series.values()) {
    for (const task of rowsOfSeries(dates)) rows.add(task);
  }
  return tasks.filter((task) => rows.has(task));
}

/** `dates` are all planned dates of one series, in date order. */
function rowsOfSeries(dates: PlannedTask[]): PlannedTask[] {
  const schedule = parseSchedule(dates[0].repeat ?? "");
  // Nothing can be said about a rule that is not understood, not even that two on one day are one too many (E3.16).
  if (!schedule) return dates.slice(0, 1);

  const offTheRule = dates.filter(
    ({ day }) => fitsSchedule(day, schedule) === "no",
  );
  const others = dates.filter((task) => !offTheRule.includes(task));
  const onDay = new Map<string, number>();
  for (const { day } of others) onDay.set(day, (onDay.get(day) ?? 0) + 1);
  // Two separate tasks with one name have two entries on every day they share. Without this each of those days would
  // look as if a date had been moved there (E3.13).
  const usual = mostFrequent([...onDay.values()]);
  return [
    ...offTheRule,
    ...others.filter(
      ({ day }, index) => index < usual || (onDay.get(day) ?? 0) > usual,
    ),
  ];
}

/** The smaller one when two are level: then a row too many shows, and none is hidden. 0 when there are none. */
function mostFrequent(counts: number[]): number {
  const times = (count: number) =>
    counts.filter((each) => each === count).length;
  return [...new Set(counts)]
    .sort((one, other) => times(other) - times(one) || one - other)
    .concat(0)[0];
}

function worthShowing(answers: Answer<unknown>[]): IvyNote[] {
  const notes = new Map<string, IvyNote>();
  for (const note of answers.flatMap((answer) => answer.notes)) {
    if (note.code === NORMAL_NOTE) continue;
    notes.set(JSON.stringify([note.code, note.message]), note);
  }
  return [...notes.values()];
}
