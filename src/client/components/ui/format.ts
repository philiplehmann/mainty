const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** A date (YYYY-MM-DD) for display, read at noon so time zones can't shift it. */
export function formatDate(
  value: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
): string {
  const key = JSON.stringify(options);
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", options);
    // Keep the cache bounded even if callers supply dynamic options.
    if (dateFormatters.size >= 32) dateFormatters.clear();
    dateFormatters.set(key, formatter);
  }
  return formatter.format(new Date(`${value}T12:00:00`));
}
