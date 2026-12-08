/** A date (YYYY-MM-DD) for display, read at noon so time zones can't shift it. */
export function formatDate(
  value: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
): string {
  return new Intl.DateTimeFormat("en-US", options).format(
    new Date(`${value}T12:00:00`),
  );
}
