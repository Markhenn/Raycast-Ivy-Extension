import type { AgendaState } from "./agenda-control";
import {
  addDays,
  dayHeading,
  dayName,
  LAST,
  localMidnight,
  parseSchedule,
  type PickedDay,
  type RuleDay,
} from "./agenda-day";
import {
  type AgendaFailure,
  type AgendaReading,
  lastDayShown,
  type PlannedTask,
} from "./agenda-read";
import type { IvyCall, IvyOptions } from "./lib/ivy";
import type { IvyNote, IvyResult } from "./lib/types";

/**
 * What the Agenda shows, in words and in order. Pure, and without Raycast: `agenda.tsx` draws exactly this and only
 * adds the icons.
 */
export type AgendaScreen = {
  /** Whether Raycast's loading bar shows. */
  loading: boolean;
} & (
  | {
      kind: "reading";
      /** For Raycast's empty screen, which shows as soon as something is typed (E11.7). */
      title: string;
    }
  /** Instead of the list: why there is none. */
  | { kind: "failed"; title: string; description: string }
  | { kind: "empty"; title: string; notice?: Notice }
  | { kind: "list"; sections: AgendaSection[]; notice?: Notice }
);

/** A row above everything else that is no task. Return on it opens Ivy (R21). */
export interface Notice {
  /** Says what the row alone would hide: with a row there, Raycast does not draw its empty screen (E21.5). */
  heading?: string;
  title: string;
  subtitle: string;
  /**
   * For Raycast's empty screen when nothing matches what is typed: the row is filtered out then, and what was searched
   * for may be exactly what is missing (E21.9). Without anything typed the row is there, so that screen is not.
   */
  noResults: { title: string; description: string };
}

const NOT_RUNNING = "Ivy isn't running";
const MAY_BE_MISSING = "Changes from other devices may be missing";
const IVY_NOT_RUNNING: Notice = {
  title: NOT_RUNNING,
  subtitle: MAY_BE_MISSING,
  noResults: {
    title: "No Results",
    description: `${NOT_RUNNING}\n${MAY_BE_MISSING}`,
  },
};

/** One day that has rows (R7). */
export interface AgendaSection {
  day: string;
  heading: string;
  rows: AgendaRow[];
}

export interface AgendaRow {
  id: string;
  title: string;
  /** What Raycast's filter searches besides the title (R10). */
  keywords: string[];
  /** In the order they are drawn. What a task does not have is left out (E8.3). */
  marks: Mark[];
  /** In the order of Raycast's action panel, which gives the first two their keys: Return and Command+Return (R12). */
  actions: RowAction[];
}

/** What Raycast needs to draw an action, and what a press of it does. */
export type RowAction = {
  name: ActionName;
  title: string;
  /** Left out for the first two, whose keys come from their place. */
  shortcut?: {
    modifiers: ("cmd" | "shift")[];
    key: "return" | "s" | "t" | "i";
  };
} & (
  | { kind: "open"; link: string }
  | { kind: "change"; change: Change }
  /** Raycast's date picker comes first, and offers the days from `min` to `max`. */
  | {
      kind: "pick";
      min?: Date;
      max?: Date;
      changeFor: (day: PickedDay) => Change;
    }
);

type ActionName =
  | "open"
  | "complete"
  | "completeOn"
  | "moveToDay"
  | "moveToTomorrow"
  | "moveToIdeas";

/** One change of one task. */
export interface Change {
  /** As it was on the row when the action was drawn. */
  task: Pick<PlannedTask, "id" | "title" | "day">;
  call: Pick<IvyCall, "sub" | "positional" | "options">;
  /** What has happened once Ivy accepts it, e.g. `Moved to Ideas`. */
  done: string;
}

/** One line for Raycast to show. */
export interface Message {
  kind: "success" | "failure" | "note";
  title: string;
  /** Shown behind the title, less prominently. */
  detail?: string;
}

export type Mark =
  | { kind: "supertask" }
  | { kind: "repeat"; text: string }
  | { kind: "time"; text: string }
  | { kind: "notes" }
  | { kind: "interest"; text: string };

export function screenOf(state: AgendaState): AgendaScreen {
  if (state.kind === "loading") {
    return { kind: "reading", title: "Reading Ivy…", loading: true };
  }
  if (state.kind === "failed") return failureScreen(state.failure);
  const { reading, busy: loading } = state;
  const notice = reading.ivyRunning ? undefined : IVY_NOT_RUNNING;
  // Only for a reading without tasks: a search that matches nothing is Raycast's "No Results" (E10.4).
  if (reading.tasks.length === 0) {
    const title = "Nothing planned";
    return {
      kind: "empty",
      title,
      notice: notice && { heading: title, ...notice },
      loading,
    };
  }
  return { kind: "list", sections: sectionsOf(reading), notice, loading };
}

/** Ivy's own message, and below it whatever else Ivy or the adapter has to say. */
function failureScreen(failure: AgendaFailure): AgendaScreen {
  const hint = failure.kind === "error" ? failure.hint : undefined;
  return {
    kind: "failed",
    loading: false,
    title: failure.title,
    description: [failure.detail, hint].filter(Boolean).join("\n"),
  };
}

function sectionsOf(reading: AgendaReading): AgendaSection[] {
  const { tasks, today } = reading;
  // The reading is in date order, so the days are too.
  const days = new Map<string, PlannedTask[]>();
  for (const task of tasks) {
    const sameDay = days.get(task.day);
    if (sameDay) sameDay.push(task);
    else days.set(task.day, [task]);
  }

  return [...days].map(([day, onDay]) => {
    // Beyond the days asked for, tasks come in the order of the searches, which means nothing to a reader (E7.3).
    if (day > lastDayShown(today)) {
      onDay.sort((one, other) => one.title.localeCompare(other.title, "en"));
    }
    const rows = onDay.map((task) => rowOf(task, reading));
    return { day, heading: dayHeading(day, today), rows };
  });
}

function rowOf(task: PlannedTask, reading: AgendaReading): AgendaRow {
  const { id, title, interest, repeat, repeatAfter, time } = task;
  const marks: Mark[] = [];
  if (task.supertask) marks.push({ kind: "supertask" });
  if (repeat !== undefined) {
    marks.push({ kind: "repeat", text: scheduleInWords(repeat) });
  } else if (repeatAfter !== undefined) {
    marks.push({ kind: "repeat", text: repeatAfterInWords(repeatAfter) });
  }
  if (time) marks.push({ kind: "time", text: time });
  if (task.notes?.trim()) marks.push({ kind: "notes" });
  if (interest) marks.push({ kind: "interest", text: interest.title });
  return {
    id,
    title,
    keywords: interest ? wordsOf(interest.title) : [],
    marks,
    actions: actionsOf(task, reading),
  };
}

/** The one table of the actions: on which rows each one is, its key, and what it runs (R12 to R16). */
function actionsOf(
  task: PlannedTask,
  { today, dayState }: AgendaReading,
): RowAction[] {
  const { id, title, day } = task;
  const tomorrow = addDays(today, 1);
  const canChange = !task.lookOnly;
  // Ivy refuses `--on` for a task on today once today is going (measured), so it is not offered there (R15).
  const canCompleteOn = canChange && !(day === today && dayState === "going");
  const change = (
    verb: "complete" | "move",
    options: IvyOptions,
    done: string,
  ): Change => ({
    task: { id, title, day },
    call: { sub: ["task", verb], positional: [id], options },
    done,
  });

  const table: [offered: boolean, action: RowAction][] = [
    [
      true,
      {
        name: "open",
        title: "Open in Ivy",
        kind: "open",
        // Unpublished: after an Ivy update it may only open Ivy (R13).
        link: `deeplink://action/${id}`,
      },
    ],
    [
      canChange,
      {
        name: "complete",
        title: "Complete",
        kind: "change",
        // Never with `--on`, not even today's: the journal then has the time it was really done (R14).
        change: change("complete", {}, "Completed"),
      },
    ],
    [
      canCompleteOn,
      {
        name: "completeOn",
        title: "Complete on…",
        shortcut: { modifiers: ["cmd", "shift"], key: "return" },
        kind: "pick",
        max: localMidnight(today),
        changeFor: (picked) =>
          change(
            "complete",
            { on: picked },
            `Completed on ${dayName(picked, today)}`,
          ),
      },
    ],
    [
      canChange,
      {
        name: "moveToDay",
        title: "Move to a Day",
        shortcut: { modifiers: ["cmd"], key: "s" },
        kind: "pick",
        min: localMidnight(today),
        changeFor: (picked) =>
          change("move", { to: picked }, `Moved to ${dayName(picked, today)}`),
      },
    ],
    [
      canChange && day !== tomorrow,
      {
        name: "moveToTomorrow",
        title: "Move to Tomorrow",
        shortcut: { modifiers: ["cmd"], key: "t" },
        kind: "change",
        // The day, not the word: Ivy's day may have turned since the list was read (E16.6).
        change: change(
          "move",
          { to: tomorrow },
          `Moved to ${dayName(tomorrow, today)}`,
        ),
      },
    ],
    [
      canChange,
      {
        name: "moveToIdeas",
        title: "Move to Ideas",
        shortcut: { modifiers: ["cmd"], key: "i" },
        kind: "change",
        change: change("move", { to: "ideas" }, "Moved to Ideas"),
      },
    ],
  ];
  return table.filter(([offered]) => offered).map(([, action]) => action);
}

const oneLine = (text: string) => text.trim().replace(/\s*\n\s*/g, " ");

/** What became of a change (R17). `title` is the task's own: Ivy's reply to a move does not have it. */
export function messageAfter(
  result: IvyResult<unknown>,
  done: string,
  title: string,
): Message {
  if (result.kind === "ok") {
    const where = result.sync === "pending" ? " (this Mac only)" : "";
    return { kind: "success", title: `${done}${where}: ${title}` };
  }
  if (result.kind === "unconfirmed") {
    // Only true once the list has been read again, so the control waits with it.
    return {
      kind: "failure",
      title: "Not confirmed. The list shows what Ivy has now.",
    };
  }
  return failureMessage(result.title, result.detail);
}

function failureMessage(title: string, detail: string): Message {
  return { kind: "failure", title, detail: oneLine(detail) || undefined };
}

/** The task is not where it was when its row was drawn, so nothing was changed (E20.6). */
export function changedMeanwhile(title: string): Message {
  return { kind: "failure", title: `Changed in Ivy meanwhile: ${title}` };
}

/** A day was picked while there is no list to find the task in, so nothing was changed. */
export function notChanged(title: string, failure?: AgendaFailure): Message {
  return failureMessage(`Not changed: ${title}`, failure?.title ?? "");
}

export const IVY_NOT_OPENED: Message = {
  kind: "failure",
  title: "Ivy could not be opened.",
};

/** Ivy's own remarks, in its words (E5.6). */
export function notesMessage(notes: IvyNote[]): Message {
  return {
    kind: "note",
    title: oneLine(notes.map((note) => note.message).join(" ")),
  };
}

/** The whole title, and each word of it: typing the second word has to find the interest too. */
function wordsOf(title: string): string[] {
  return [...new Set([title, ...title.split(/\s+/).filter(Boolean)])];
}

/** For a rule this extension does not know. Never the rule itself, which nobody can read (E9.5). */
const REPEATS = "Repeats";

/** In the order of `Weekday`. */
const DAY_NAMES = [
  ...["Sunday", "Monday", "Tuesday", "Wednesday"],
  ...["Thursday", "Friday", "Saturday"],
];
/** `2` -> `second`. */
const POSITIONS = ["", "first", "second", "third", "fourth", "fifth"];
const WORKDAYS = "1,2,3,4,5";

const PERIODS = { DAILY: "day", WEEKLY: "week", MONTHLY: "month" };

/** `Friday`, `first Sunday`, `1st` or `last day`. */
function ruleDayInWords(day: RuleDay): string {
  if (day.kind === "weekday") return DAY_NAMES[day.weekday];
  if (day.kind === "weekday of the month") {
    const position = day.position === LAST ? "last" : POSITIONS[day.position];
    return `${position} ${DAY_NAMES[day.weekday]}`;
  }
  if (day.date === LAST) return "last day";
  const isTeen = day.date >= 11 && day.date <= 13;
  const ending = ["th", "st", "nd", "rd"][day.date % 10];
  return `${day.date}${isTeen ? "th" : (ending ?? "th")}`;
}

/** The rule of a task that repeats on a schedule, in words (R9). */
function scheduleInWords(rule: string): string {
  const schedule = parseSchedule(rule);
  if (!schedule) return REPEATS;
  const { every, interval } = schedule;
  const unit = PERIODS[every];
  const often = interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`;
  if (schedule.days.length === 0) return often;

  const days = schedule.days.map(ruleDayInWords).join(", ");
  if (every === "MONTHLY") {
    return `${interval === 1 ? "Monthly" : often} on the ${days}`;
  }
  if (interval > 1) return `${often} on ${days}`;
  const weekdays = schedule.days.map((day) =>
    day.kind === "weekday" ? day.weekday : undefined,
  );
  return weekdays.join() === WORKDAYS ? "Every weekday" : `Every ${days}`;
}

const UNITS = new Map([
  ["d", "day"],
  ["w", "week"],
  ["m", "month"],
]);

/** `3w` -> `3 weeks after completion` (E9.4). */
function repeatAfterInWords(repeatAfter: string): string {
  const [, count, letter] = /^([1-9]\d*)([dwm])$/.exec(repeatAfter) ?? [];
  const unit = UNITS.get(letter);
  if (!unit) return REPEATS;
  return `${count} ${unit}${count === "1" ? "" : "s"} after completion`;
}
