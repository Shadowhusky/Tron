const DAY = 86_400_000;
const dayOf = (time: number) => new Date(time).setHours(0, 0, 0, 0);

/** When a device was last here, in words. */
export function lastHere(seen: number, now = Date.now()) {
  const minutes = Math.floor((now - seen) / 60_000);
  if (minutes < 1) return "A moment ago";
  if (minutes < 60) return minutes === 1 ? "A minute ago" : `${minutes} minutes ago`;
  const days = Math.round((dayOf(now) - dayOf(seen)) / DAY);
  if (days < 1) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  const year = new Date(seen).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
  return new Date(seen).toLocaleDateString(undefined, { day: "numeric", month: "long", year });
}
