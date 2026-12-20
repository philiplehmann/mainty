import { useSyncExternalStore } from "react";

/**
 * How times of day are shown and typed: 24-hour ("17:30") or 12-hour
 * ("5:30 PM"). Each person picks it for their browser; "auto" follows the
 * browser's locale. Browsers don't tell pages about the operating system's
 * own 24-hour switch (Chrome ignores it), so the choice can override it.
 */
export type TimeFormatPreference = "auto" | "24" | "12";
export type HourCycle = "24" | "12";

const PREFERENCE_KEY = "planner:time-format";

const listeners = new Set<() => void>();

function readPreference(): TimeFormatPreference {
  try {
    const value = window.localStorage.getItem(PREFERENCE_KEY);
    return value === "24" || value === "12" ? value : "auto";
  } catch {
    return "auto";
  }
}

let current: TimeFormatPreference | null = null;

function preference(): TimeFormatPreference {
  current ??= readPreference();
  return current;
}

export function setTimeFormatPreference(value: TimeFormatPreference): void {
  current = value;
  try {
    if (value === "auto") window.localStorage.removeItem(PREFERENCE_KEY);
    else window.localStorage.setItem(PREFERENCE_KEY, value);
  } catch {
    // Storage can be unavailable (private mode); the choice then lasts the page.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== PREFERENCE_KEY) return;
    current = readPreference();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The hour cycle of the browser's locale (in Safari, also the system setting). */
export function systemHourCycle(): HourCycle {
  try {
    const options = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
    }).resolvedOptions();
    if (options.hourCycle)
      return options.hourCycle === "h11" || options.hourCycle === "h12"
        ? "12"
        : "24";
    return options.hour12 ? "12" : "24";
  } catch {
    return "24";
  }
}

function resolveHourCycle(value: TimeFormatPreference): HourCycle {
  return value === "auto" ? systemHourCycle() : value;
}

/** The person's choice, kept in step across components and tabs. */
export function useTimeFormatPreference(): TimeFormatPreference {
  return useSyncExternalStore(subscribe, preference, () => "auto");
}

/** The hour cycle to show and type times in. */
export function useHourCycle(): HourCycle {
  return resolveHourCycle(useTimeFormatPreference());
}

const clockPattern = /^(\d{2}):(\d{2})$/;

/** "HH:MM" for display; anything else (e.g. half-typed text) is kept as is. */
export function formatTimeOfDay(value: string, cycle: HourCycle): string {
  const match = clockPattern.exec(value);
  // "24:00" (end of day) has no 12-hour spelling that reads back the same.
  if (!match || cycle === "24" || value === "24:00") return value;
  const hours = Number(match[1]);
  const suffix = hours < 12 ? "AM" : "PM";
  return `${hours % 12 || 12}:${match[2]} ${suffix}`;
}

const meridiemPattern = /\s*([ap])\.?\s*(?:m\.?)?$/;

/**
 * Typed text to "HH:MM", in either format whatever the preference:
 * "17:30", "1730", "17.30", "17", "5:30 pm", "5pm", "12 am". Null when it
 * isn't a time; "" when empty. With the 12-hour `cycle`, "5:30" could be
 * morning or evening, so 1 to 11 o'clock needs AM/PM or a leading zero.
 */
export function parseTimeOfDay(
  text: string,
  cycle: HourCycle = "24",
): string | null {
  let rest = text.trim().toLowerCase();
  if (!rest) return "";
  const meridiem = meridiemPattern.exec(rest);
  if (meridiem) rest = rest.slice(0, meridiem.index).trim();
  let hours: number;
  let minutes: number;
  let hourText: string;
  const separated = /^(\d{1,2})\s*[:.h]\s*(\d{2})$/.exec(rest);
  if (separated) {
    hourText = separated[1] ?? "";
    hours = Number(hourText);
    minutes = Number(separated[2]);
  } else if (/^\d{1,4}$/.test(rest)) {
    const split = rest.length <= 2 ? rest.length : rest.length - 2;
    hourText = rest.slice(0, split);
    hours = Number(hourText);
    minutes = Number(rest.slice(split) || "0");
  } else return null;
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (meridiem[1] === "p" ? 12 : 0);
  } else if (cycle === "12" && hours >= 1 && hours <= 11 && hourText.length < 2)
    return null;
  else if (hours === 24 && minutes === 0) return "24:00";
  else if (hours > 23) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}
