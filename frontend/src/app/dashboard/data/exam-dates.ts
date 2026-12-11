/** Local calendar date as YYYY-MM-DD. */
export function localIsoDate(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Exam dates from today onward, descending (latest first).
 * Once every exam is over there is nothing upcoming, so the full list is kept to keep the page usable.
 */
export function upcomingExamDates(dates: readonly (string | null | undefined)[]): string[] {
  const all = [...new Set(dates.filter((d): d is string => !!d))].sort((a, b) => b.localeCompare(a));
  const today = localIsoDate();
  const upcoming = all.filter((d) => d.slice(0, 10) >= today);
  return upcoming.length ? upcoming : all;
}

/** Default selection (any order): today, else the next exam date, else the latest one. */
export function defaultExamDate(dates: readonly string[]): string {
  const asc = [...dates].sort((a, b) => a.localeCompare(b));
  const today = localIsoDate();
  return asc.find((d) => d.slice(0, 10) >= today) ?? asc[asc.length - 1] ?? '';
}
