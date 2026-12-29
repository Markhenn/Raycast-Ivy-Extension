/**
 * Every date calculation of the Agenda. A day is Ivy's own `YYYY-MM-DD` string everywhere, and "today" always comes
 * from Ivy, never from this Mac's clock: Ivy's days may start at 04:00 (R2, E2.4).
 *
 * Two such strings compare like the days they name, so `<` and `>=` on them are date comparisons.
 */

function utcDay(year: number, month: number, day: number): string {
  // UTC on purpose: it has no daylight saving, so a day is always 24 hours and none is skipped.
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

/** A real calendar day in Ivy's form. `2026-02-30` has the form and is not a day. */
export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  return utcDay(year, month, day) === value;
}

/** The day `count` days after `day`. */
export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return utcDay(year, month, date + count);
}

// Written out rather than taken from `Intl`, whose short names change with its version ("Sep", "Sept").
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  ...["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
  ...["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
];

/** 0 for Sunday to 6 for Saturday. */
function weekdayOf(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
}

/** `Thu 31 Dec`, with the year when it is not today's (E7.2, E17.2). */
export function dayName(day: string, today: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const name = `${WEEKDAYS[weekdayOf(day)]} ${date} ${MONTHS[month - 1]}`;
  return day.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${year}`;
}

/** What stands above the tasks of a day (E7.2). */
export function dayHeading(day: string, today: string): string {
  const name = dayName(day, today);
  if (day === today) return `Today · ${name}`;
  return day === addDays(today, 1) ? `Tomorrow · ${name}` : name;
}

/** The start of `day` on this Mac: how Raycast's date picker wants its limits. */
export function localMidnight(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

/** A day Mark picked. Only `isPickedDay` makes one: the symbol is not exported and never set. */
declare const checkedPick: unique symbol;
export type PickedDay = string & { readonly [checkedPick]: true };

function isPickedDay(value: string): value is PickedDay {
  return isDay(value);
}

/**
 * The day Raycast's date picker gave back, or `undefined` when it gave none. The picker returns midnight on this Mac,
 * and in Berlin that moment still belongs to the day before in UTC, so the parts are read in local time (E16.4).
 */
export function dayPicked(date: Date | null): PickedDay | undefined {
  if (date === null) return undefined;
  const day = [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  return isPickedDay(day) ? day : undefined;
}

/** For a position or a date: the last one of the month. */
export const LAST = -1;

/** One day a repeat rule names. A weekday is 0 for Sunday to 6 for Saturday. */
export type RuleDay =
  | { kind: "weekday"; weekday: number }
  /** `position`: 1 to 5, or `LAST`. */
  | { kind: "weekday of the month"; position: number; weekday: number }
  /** `date`: 1 to 31, or `LAST`. */
  | { kind: "date"; date: number };

/** A repeat rule, understood in full. */
export interface Schedule {
  every: "DAILY" | "WEEKLY" | "MONTHLY";
  interval: number;
  /** Those of a weekly rule from Monday to Sunday. Empty when the rule names none (E9.7). */
  days: RuleDay[];
}

/** In the order of a week, which is also the order they are read out in. */
const WEEKDAY_CODES = new Map([
  ["MO", 1],
  ["TU", 2],
  ["WE", 3],
  ["TH", 4],
  ["FR", 5],
  ["SA", 6],
  ["SU", 0],
]);

/** The parts of a rule that are understood. UNTIL is one of them, and left out on purpose (E9.6). */
const KNOWN_PARTS = ["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "UNTIL"];

/**
 * The one way from Ivy's rule to a `Schedule`. Anything not understood in full gives `undefined`: half a rule in words
 * would be a wrong rule, and a day must not be judged by a rule the list cannot read out.
 */
export function parseSchedule(rule: string): Schedule | undefined {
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

  let days: (RuleDay | undefined)[];
  if (every !== "DAILY" && every !== "WEEKLY" && every !== "MONTHLY") return;
  if (!byDay && !byMonthDay) {
    days = [];
  } else if (every === "WEEKLY" && byDay && !byMonthDay) {
    const known = [...WEEKDAY_CODES].filter(([code]) => byDay.includes(code));
    if (known.length !== byDay.length) return;
    days = known.map(([, weekday]) => ({ kind: "weekday", weekday }));
  } else if (every === "MONTHLY" && byDay && !byMonthDay) {
    days = byDay.map(parseWeekdayOfMonth);
  } else if (every === "MONTHLY" && byMonthDay && !byDay) {
    days = byMonthDay.map(parseDate);
  } else {
    return;
  }

  const named = days.filter((day) => day !== undefined);
  if (named.length !== days.length) return;
  return { every, interval: Number(interval), days: named };
}

/** `1SU`. A day without its position (every Sunday of a month) is not understood here. */
function parseWeekdayOfMonth(value: string): RuleDay | undefined {
  const position = value.slice(0, -2);
  const weekday = WEEKDAY_CODES.get(value.slice(-2));
  if (weekday === undefined || !/^([1-5]|-1)$/.test(position)) return undefined;
  return { kind: "weekday of the month", position: Number(position), weekday };
}

/** `1` to `31`, or `-1`. */
function parseDate(value: string): RuleDay | undefined {
  const date = Number(value);
  if (!/^([1-9]\d?|-1)$/.test(value) || date > 31) return undefined;
  return { kind: "date", date };
}

/**
 * Whether the rule could have put a date on `day`. Which weeks or months "every 2" means is not in the rule, so a day
 * that fits may still be a moved one (E3.15).
 */
export function fitsSchedule(
  day: string,
  { days }: Schedule,
): "yes" | "no" | "the rule names no day" {
  if (days.length === 0) return "the rule names no day";
  return days.some((named) => isOn(day, named)) ? "yes" : "no";
}

function isOn(day: string, named: RuleDay): boolean {
  const [year, month, date] = day.split("-").map(Number);
  const lastDate = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (named.kind === "date") {
    // Also for the 31st in a month that has none: what Ivy does there is not measured (E3.17).
    const isAfterTheLast = named.date === LAST || named.date > lastDate;
    return date === (isAfterTheLast ? lastDate : named.date);
  }
  if (weekdayOf(day) !== named.weekday) return false;
  if (named.kind === "weekday") return true;
  return named.position === LAST
    ? date + 7 > lastDate
    : Math.ceil(date / 7) === named.position;
}
