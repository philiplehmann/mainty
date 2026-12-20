import { isValidISODate } from "./dates";
import type {
  HolidayCalendar,
  HolidayProvider,
  MaintenanceState,
  PublicHoliday,
  WorkException,
  WorkSchedule,
} from "./types";

/** Upper bounds that keep one organization's calendars cheap to load. */
export const HOLIDAY_LIMITS = {
  calendars: 50,
  /** Public holidays in one calendar year of one calendar. */
  perYear: 60,
  /** Public holidays in one calendar, over all years. */
  perCalendar: 3000,
  name: 100,
  calendarName: 80,
  firstYear: 1900,
  lastYear: 2200,
} as const;

/** Where public holidays can be imported from, as shown to administrators. */
export const holidayProviders: {
  value: HolidayProvider;
  label: string;
  description: string;
  url: string;
  license: string;
}[] = [
  {
    value: "date-holidays",
    label: "date-holidays (built in)",
    description:
      "About 200 countries with their states, cantons and provinces. Works offline; ships with the app.",
    url: "https://github.com/commenthol/date-holidays",
    license: "CC BY-SA 4.0",
  },
  {
    value: "openholidays",
    label: "OpenHolidays API",
    description:
      "Mostly European countries, down to districts and municipalities where holidays differ (e.g. Swiss communes). Fetched online.",
    url: "https://www.openholidaysapi.org",
    license: "ODbL",
  },
];

export function holidayProviderLabel(provider: HolidayProvider): string {
  return (
    holidayProviders.find((option) => option.value === provider)?.label ??
    provider
  );
}

/** A member's public holidays by date. */
export function publicHolidaysOf(
  state: Pick<MaintenanceState, "holidayCalendars" | "team">,
  memberId: string,
): Map<string, PublicHoliday> {
  const member = state.team.find((candidate) => candidate.id === memberId);
  const calendar = member?.holidayCalendarId
    ? state.holidayCalendars.find(
        (candidate) => candidate.id === member.holidayCalendarId,
      )
    : undefined;
  return new Map(
    (calendar?.holidays ?? []).map((holiday) => [holiday.date, holiday]),
  );
}

/**
 * The schedule with the given dates as days off, unless it already has a
 * calendar change on that date: someone can still be scheduled to work on a
 * public holiday.
 */
export function scheduleWithHolidays(
  schedule: WorkSchedule,
  dates: Iterable<string>,
): WorkSchedule {
  const changed = new Set(
    schedule.exceptions.map((exception) => exception.date),
  );
  const daysOff: WorkException[] = [];
  for (const date of dates)
    if (!changed.has(date))
      daysOff.push({
        date,
        working: false,
        startTime: null,
        endTime: null,
        publicHoliday: true,
      });
  return daysOff.length
    ? { ...schedule, exceptions: [...schedule.exceptions, ...daysOff] }
    : schedule;
}

/**
 * The plan with each member's public holidays as days off in their working
 * schedule, for computing availability, contract targets and holiday
 * balances. Never save the result: holidays stay in their calendars.
 */
export function withPublicHolidays<
  T extends Pick<MaintenanceState, "holidayCalendars" | "team">,
>(state: T): T {
  if (!state.holidayCalendars.length) return state;
  const byId = new Map(
    state.holidayCalendars.map((calendar) => [calendar.id, calendar]),
  );
  return {
    ...state,
    team: state.team.map((member) => {
      const calendar = member.holidayCalendarId
        ? byId.get(member.holidayCalendarId)
        : undefined;
      if (!calendar?.holidays.length) return member;
      return {
        ...member,
        schedule: scheduleWithHolidays(
          member.schedule,
          calendar.holidays.map((holiday) => holiday.date),
        ),
      };
    }),
  };
}

/** The holidays of one calendar year. */
export function holidaysInYear(
  calendar: Pick<HolidayCalendar, "holidays">,
  year: number,
): PublicHoliday[] {
  const prefix = `${year}-`;
  return calendar.holidays.filter((holiday) => holiday.date.startsWith(prefix));
}

/**
 * Why a year's holidays can't be saved, or null. Dates must lie in `year`,
 * each at most once, with a trimmed name.
 */
export function holidayYearError(
  year: number,
  holidays: PublicHoliday[],
): string | null {
  if (
    !Number.isInteger(year) ||
    year < HOLIDAY_LIMITS.firstYear ||
    year > HOLIDAY_LIMITS.lastYear
  )
    return `Choose a year between ${HOLIDAY_LIMITS.firstYear} and ${HOLIDAY_LIMITS.lastYear}.`;
  if (holidays.length > HOLIDAY_LIMITS.perYear)
    return `A calendar can have at most ${HOLIDAY_LIMITS.perYear} public holidays a year.`;
  const dates = new Set<string>();
  for (const holiday of holidays) {
    if (!isValidISODate(holiday.date) || !holiday.date.startsWith(`${year}-`))
      return `${holiday.date} is not a date in ${year}.`;
    if (dates.has(holiday.date))
      return `${holiday.date} is listed twice; keep one holiday per day.`;
    dates.add(holiday.date);
    const name = holiday.name.trim();
    if (!name || name.length > HOLIDAY_LIMITS.name)
      return `The holiday on ${holiday.date} needs a name of ${HOLIDAY_LIMITS.name} characters or fewer.`;
  }
  return null;
}
