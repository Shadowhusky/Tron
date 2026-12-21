const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;

/** Short enough for the right end of a row: "5 min ago", "3 hours ago", "12 Dec". */
export function ago(then: number, now: number): string {
  const past = Math.max(0, now - then);
  if (past < MINUTE) return "just now";
  if (past < HOUR) return `${Math.floor(past / MINUTE)} min ago`;
  if (past < DAY) return some(Math.floor(past / HOUR), "hour");
  if (past < 7 * DAY) return some(Math.floor(past / DAY), "day");
  const date = new Date(then);
  const year = date.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year });
}
