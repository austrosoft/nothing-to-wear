/**
 * Calendar days as "YYYY-MM-DD" text, for a suitcase's plan. CLIENT-SAFE.
 *
 * Never `new Date("2026-01-02")`: that is UTC midnight and renders as the 1st
 * anywhere behind UTC (the wear log's lesson). Dates are built from their
 * parts, and weekdays are read in UTC off a UTC date, so the server and the
 * phone always print the same label.
 */

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const pad = (n: number) => String(n).padStart(2, "0");

export function toDay(year: number, month: number, date: number): string {
  return `${year}-${pad(month + 1)}-${pad(date)}`;
}

/** True for a day that exists: "2026-02-30" is shaped right and is not one. */
export function isDay(day: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === day;
}

/** "Fri 1 Jan" */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

/** Today where the person is. Client only: the server cannot know her day. */
export function today(): string {
  const d = new Date();
  return toDay(d.getFullYear(), d.getMonth(), d.getDate());
}

/** A month as a Monday-first grid: null for the blanks before the 1st. */
export function monthGrid(year: number, month: number): (string | null)[] {
  const lead = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length }, (_, i) => toDay(year, month, i + 1)),
  ];
}

/**
 * Looks grouped by their day, earliest first, with the ones that have none
 * last (`day: null`). Within a day the given order is kept.
 */
export function groupByDay<T extends { id: string }>(
  looks: readonly T[],
  days: Readonly<Record<string, string>>,
): { day: string | null; looks: T[] }[] {
  const planned = [...new Set(looks.map((l) => days[l.id]).filter(Boolean))].sort();
  const groups: { day: string | null; looks: T[] }[] = planned.map((day) => ({
    day,
    looks: looks.filter((l) => days[l.id] === day),
  }));
  const rest = looks.filter((l) => !days[l.id]);
  if (rest.length) groups.push({ day: null, looks: rest });
  return groups;
}
