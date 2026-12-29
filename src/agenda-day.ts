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

/** `Thu 31 Dec`, with the year when it is not today's (E7.2). */
function dayName(day: string, today: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  const name = `${WEEKDAYS[weekday]} ${date} ${MONTHS[month - 1]}`;
  return day.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${year}`;
}

/** What stands above the tasks of a day (E7.2). */
export function dayHeading(day: string, today: string): string {
  const name = dayName(day, today);
  if (day === today) return `Today · ${name}`;
  return day === addDays(today, 1) ? `Tomorrow · ${name}` : name;
}
