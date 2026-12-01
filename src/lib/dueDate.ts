/**
 * Due dates of to-dos: calendar dates without a time, stored as 'YYYY-MM-DD' strings
 * (timezone-stable, compare as strings, merge per cell). '' = no due date.
 * Pure functions, no app imports.
 */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const pad = (n: number) => String(n).padStart(2, '0');

/** A real calendar date as 'YYYY-MM-DD' (not '2026-02-31' or '2026-13-01'). */
export function isDateKey(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return dateKey(fromKey(s)) === s;
}

/** Local calendar date → 'YYYY-MM-DD'. */
export function dateKey(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM-DD' → a local Date at noon (safe across DST changes). */
export function fromKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(2000, m - 1, d, 12);
  date.setFullYear(y, m - 1, d); // `new Date(99, …)` would mean 1999
  return date;
}

export const todayKey = (now = new Date()) => dateKey(now);

export function addDays(key: string, n: number): string {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((fromKey(to).getTime() - fromKey(from).getTime()) / 86_400_000);
}

export type DueStatus = 'none' | 'done' | 'overdue' | 'today' | 'future';

export function dueStatus(due: unknown, checked: boolean, today = todayKey()): DueStatus {
  if (!isDateKey(due)) return 'none';
  if (checked) return 'done';
  if (due < today) return 'overdue';
  return due === today ? 'today' : 'future';
}

/** Short label: "Today", "Tomorrow", "Yesterday", "Mon 8 Dec" (future), "3 Dec" (past), with the year if not this one. */
export function formatDue(due: string, today = todayKey()): string {
  const diff = daysBetween(today, due);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const d = fromKey(due);
  const year = d.getFullYear() !== fromKey(today).getFullYear() ? ` ${d.getFullYear()}` : '';
  const day = `${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
  return diff > 0 ? `${WEEKDAYS[d.getDay()]} ${day}` : day;
}

/** Long label for screen readers / tooltips, e.g. "Due Monday 8 December 2026". */
export function describeDue(due: string): string {
  const d = fromKey(due);
  const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
  return `Due ${wd} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}
