import type { AgendaState } from "./agenda-control";
import { dayHeading } from "./agenda-day";
import {
  type AgendaFailure,
  type AgendaReading,
  lastDayShown,
  type PlannedTask,
} from "./agenda-read";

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
  const { reading, readingAgain: loading } = state;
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

function sectionsOf({ tasks, today }: AgendaReading): AgendaSection[] {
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
    return { day, heading: dayHeading(day, today), rows: onDay.map(rowOf) };
  });
}

function rowOf(task: PlannedTask): AgendaRow {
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
  };
}

/** The whole title, and each word of it: typing the second word has to find the interest too. */
function wordsOf(title: string): string[] {
  return [...new Set([title, ...title.split(/\s+/).filter(Boolean)])];
}

/** For a rule this extension does not know. Never the rule itself, which nobody can read (E9.5). */
const REPEATS = "Repeats";

/** In the order of a week, which is also the order they are named in. */
const DAY_NAMES = new Map([
  ["MO", "Monday"],
  ["TU", "Tuesday"],
  ["WE", "Wednesday"],
  ["TH", "Thursday"],
  ["FR", "Friday"],
  ["SA", "Saturday"],
  ["SU", "Sunday"],
]);
const WORKDAYS = "MO,TU,WE,TH,FR";

const POSITIONS = new Map([
  ["1", "first"],
  ["2", "second"],
  ["3", "third"],
  ["4", "fourth"],
  ["5", "fifth"],
  ["-1", "last"],
]);

/** The parts of a rule these words can tell. UNTIL is known and left out on purpose (E9.6). */
const KNOWN_PARTS = ["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "UNTIL"];

const PERIODS = { DAILY: "day", WEEKLY: "week", MONTHLY: "month" };

interface Schedule {
  every: keyof typeof PERIODS;
  interval: number;
  /** Which days of the week or the month, in words. Empty for DAILY, and when the rule names none (E9.7). */
  days: string[];
  /** Monday to Friday, which has a name of its own. */
  workdays: boolean;
}

/**
 * The one way from Ivy's rule to a `Schedule`. Anything not understood in full gives `undefined`: half a rule in words
 * would be a wrong rule.
 */
function parseSchedule(rule: string): Schedule | undefined {
  const parts = new Map<string, string>();
  for (const part of rule.split(";")) {
    const [name, value, ...rest] = part.split("=");
    if (!KNOWN_PARTS.includes(name) || !value || rest.length > 0) return;
    if (parts.has(name)) return;
    parts.set(name, value);
  }

  const every = parts.get("FREQ");
  const interval = parts.get("INTERVAL") ?? "1";
  if (!/^[1-9]\d*$/.test(interval)) return;
  const byDay = parts.get("BYDAY")?.split(",");
  const byMonthDay = parts.get("BYMONTHDAY")?.split(",");

  let days: (string | undefined)[];
  let workdays = false;
  if (every !== "DAILY" && every !== "WEEKLY" && every !== "MONTHLY") return;
  if (!byDay && !byMonthDay) {
    days = [];
  } else if (every === "WEEKLY" && byDay && !byMonthDay) {
    const known = [...DAY_NAMES.keys()].filter((day) => byDay.includes(day));
    if (known.length !== byDay.length) return;
    days = known.map((day) => DAY_NAMES.get(day));
    workdays = known.join() === WORKDAYS;
  } else if (every === "MONTHLY" && byDay && !byMonthDay) {
    days = byDay.map(dayOfMonthInWords);
  } else if (every === "MONTHLY" && byMonthDay && !byDay) {
    days = byMonthDay.map(dateInWords);
  } else {
    return;
  }

  const named = days.filter((day) => day !== undefined);
  if (named.length !== days.length) return;
  return { every, interval: Number(interval), days: named, workdays };
}

/** `1SU` -> `first Sunday`. A day without its position (every Sunday of a month) has no words here. */
function dayOfMonthInWords(value: string): string | undefined {
  const position = POSITIONS.get(value.slice(0, -2));
  const day = DAY_NAMES.get(value.slice(-2));
  return position && day ? `${position} ${day}` : undefined;
}

/** `1` -> `1st`, and `-1` -> `last day`. */
function dateInWords(value: string): string | undefined {
  if (value === "-1") return "last day";
  const date = Number(value);
  if (!/^[1-9]\d?$/.test(value) || date > 31) return undefined;
  const isTeen = date >= 11 && date <= 13;
  const ending = isTeen ? "th" : (["th", "st", "nd", "rd"][date % 10] ?? "th");
  return `${date}${ending}`;
}

/** The rule of a task that repeats on a schedule, in words (R9). */
function scheduleInWords(rule: string): string {
  const schedule = parseSchedule(rule);
  if (!schedule) return REPEATS;
  const { every, interval, workdays } = schedule;
  const unit = PERIODS[every];
  const often = interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`;
  if (schedule.days.length === 0) return often;

  const days = schedule.days.join(", ");
  if (every === "MONTHLY") {
    return `${interval === 1 ? "Monthly" : often} on the ${days}`;
  }
  if (interval > 1) return `${often} on ${days}`;
  return workdays ? "Every weekday" : `Every ${days}`;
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
