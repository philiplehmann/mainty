import { addDaysISO } from "../shared/dates";

/** An all-day event spans `startDate` through `endDate`, both inclusive. */
interface AllDayEvent {
  uid: string;
  summary: string;
  description?: string;
  startDate: string;
  endDate: string;
  status?: "CONFIRMED" | "CANCELLED";
}

/** A timed event in floating (calendar-local) time. */
interface TimedEvent {
  uid: string;
  summary: string;
  description?: string;
  date: string;
  /** "HH:MM" */
  time: string;
  durationMinutes: number;
  /** Repeats daily on this many consecutive dates, starting with `date`. */
  dailyCount?: number;
}

export type CalendarEvent = AllDayEvent | TimedEvent;

interface CalendarOptions {
  name: string;
  events: CalendarEvent[];
  now?: Date;
}

/** Escapes TEXT values (RFC 5545 §3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/[;,]/g, (char) => `\\${char}`)
    .replace(/\r\n|\r|\n/g, "\\n");
}

const encoder = new TextEncoder();

/** Folds a content line to at most 75 octets per line (RFC 5545 §3.1). */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  // Continuation lines start with a space, which counts toward their 75 octets.
  let limit = 75;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = "";
      currentBytes = 0;
      limit = 74;
    }
    current += char;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function compactDate(date: string): string {
  return date.replaceAll("-", "");
}

function utcStamp(date: Date): string {
  return `${date.toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`;
}

function eventLines(event: CalendarEvent, stamp: string): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${escapeText(event.uid)}`,
    `DTSTAMP:${stamp}`,
  ];
  if ("time" in event) {
    lines.push(
      `DTSTART:${compactDate(event.date)}T${event.time.replace(":", "")}00`,
      `DURATION:PT${event.durationMinutes}M`,
    );
    if (event.dailyCount && event.dailyCount > 1)
      lines.push(`RRULE:FREQ=DAILY;COUNT=${event.dailyCount}`);
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDate(event.startDate)}`,
      // DTEND is exclusive for all-day events.
      `DTEND;VALUE=DATE:${compactDate(addDaysISO(event.endDate, 1))}`,
      "TRANSP:TRANSPARENT",
    );
    if (event.status) lines.push(`STATUS:${event.status}`);
  }
  lines.push(`SUMMARY:${escapeText(event.summary)}`);
  if (event.description)
    lines.push(`DESCRIPTION:${escapeText(event.description)}`);
  lines.push("END:VEVENT");
  return lines;
}

export function renderCalendar({
  name,
  events,
  now = new Date(),
}: CalendarOptions): string {
  const stamp = utcStamp(now);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Maintenance planner//Calendar feed//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    ...events.flatMap((event) => eventLines(event, stamp)),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
