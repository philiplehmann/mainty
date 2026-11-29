import { getWeekdayIndex, isValidISODate, weeksBetween } from "./dates";
import type {
	Absence,
	AbsenceType,
	Weekday,
	WorkException,
	WorkRule,
	WorkSchedule,
} from "./types";

export const absenceTypes: { value: AbsenceType; label: string }[] = [
	{ value: "vacation", label: "Holiday" },
	{ value: "sick", label: "Sick" },
	{ value: "accident", label: "Accident" },
	{ value: "military", label: "Military / civil service" },
	{ value: "training", label: "Training" },
	{ value: "parental", label: "Parental leave" },
	{ value: "compensation", label: "Time off in lieu" },
	{ value: "other", label: "Other" },
];

export function absenceTypeLabel(type: AbsenceType): string {
	return absenceTypes.find((option) => option.value === type)?.label ?? type;
}

/** Monday–Friday, all day, from the given date onward. */
export function weeklySchedule(
	weekdays: Weekday[] = [0, 1, 2, 3, 4],
	startDate = "2000-01-03",
): WorkSchedule {
	return {
		rules: [
			{
				id: "weekly",
				weekdays: [...weekdays].sort((left, right) => left - right),
				startTime: null,
				endTime: null,
				intervalWeeks: 1,
				startDate,
				endDate: null,
			},
		],
		exceptions: [],
	};
}

export interface TimeWindow {
	start: string;
	end: string;
}

function windowOf(entry: {
	startTime: string | null;
	endTime: string | null;
}): TimeWindow {
	return entry.startTime && entry.endTime
		? { start: entry.startTime, end: entry.endTime }
		: { start: "00:00", end: "24:00" };
}

export function ruleAppliesOn(rule: WorkRule, date: string): boolean {
	if (date < rule.startDate || (rule.endDate && date > rule.endDate))
		return false;
	if (!rule.weekdays.includes(getWeekdayIndex(date))) return false;
	return weeksBetween(rule.startDate, date) % rule.intervalWeeks === 0;
}

export function exceptionOn(
	schedule: WorkSchedule,
	date: string,
): WorkException | undefined {
	return schedule.exceptions.find((exception) => exception.date === date);
}

/** Working time windows on a date; an empty list means a day off. */
export function workingWindowsOn(
	schedule: WorkSchedule,
	date: string,
): TimeWindow[] {
	const exception = exceptionOn(schedule, date);
	if (exception) return exception.working ? [windowOf(exception)] : [];
	const windows = schedule.rules
		.filter((rule) => ruleAppliesOn(rule, date))
		.map(windowOf)
		.sort((left, right) => left.start.localeCompare(right.start));
	// Overlapping or touching patterns merge into one window.
	const merged: TimeWindow[] = [];
	for (const window of windows) {
		const previous = merged.at(-1);
		if (previous && window.start <= previous.end) {
			if (window.end > previous.end) previous.end = window.end;
		} else merged.push({ ...window });
	}
	return merged;
}

/** Without a time, any working window that day counts. */
export function isWorkingAt(
	schedule: WorkSchedule,
	date: string,
	time: string | null,
): boolean {
	const windows = workingWindowsOn(schedule, date);
	if (!time) return windows.length > 0;
	return windows.some((window) => window.start <= time && time < window.end);
}

export function absenceOn(
	absences: Absence[],
	memberId: string,
	date: string,
): Absence | undefined {
	return absences.find(
		(absence) =>
			absence.memberId === memberId &&
			absence.startDate <= date &&
			absence.endDate >= date,
	);
}

export function formatWindow(window: TimeWindow): string {
	return window.start === "00:00" && window.end === "24:00"
		? "All day"
		: `${window.start}–${window.end}`;
}

const weekdayShort = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatWeekdays(weekdays: Weekday[]): string {
	const sorted = [...weekdays].sort((left, right) => left - right);
	const consecutive = sorted.every(
		(day, index) => index === 0 || day === sorted[index - 1] + 1,
	);
	if (sorted.length > 2 && consecutive)
		return `${weekdayShort[sorted[0]]}–${weekdayShort[sorted.at(-1) ?? 0]}`;
	return sorted.map((day) => weekdayShort[day]).join(", ");
}

export function describeRule(rule: WorkRule): string {
	const parts = [formatWeekdays(rule.weekdays) || "No days"];
	if (rule.startTime && rule.endTime)
		parts.push(`${rule.startTime}–${rule.endTime}`);
	if (rule.intervalWeeks > 1) parts.push(`every ${rule.intervalWeeks} weeks`);
	return parts.join(" · ");
}

export function describeSchedule(schedule: WorkSchedule): string {
	const rules = schedule.rules.map(describeRule);
	const summary = rules.length ? rules.join(" + ") : "Calendar only";
	const changes = schedule.exceptions.length;
	return changes
		? `${summary} · ${changes} calendar change${changes === 1 ? "" : "s"}`
		: summary;
}

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(value: string): boolean {
	return timePattern.test(value);
}

function validateWindow(
	entry: { startTime: string | null; endTime: string | null },
	label: string,
): string | null {
	if (entry.startTime === null && entry.endTime === null) return null;
	if (
		entry.startTime === null ||
		entry.endTime === null ||
		!isValidTime(entry.startTime) ||
		(entry.endTime !== "24:00" && !isValidTime(entry.endTime))
	) {
		return `${label} needs both a start and end time (HH:MM), or neither for all day.`;
	}
	if (entry.startTime >= entry.endTime)
		return `${label} must end after it starts.`;
	return null;
}

export function validateWorkSchedule(
	schedule: WorkSchedule,
	owner: string,
): string | null {
	if (schedule.rules.length > 20)
		return `${owner} may have at most 20 working patterns.`;
	if (schedule.exceptions.length > 1000)
		return `${owner} has too many calendar changes.`;
	const ruleIds = new Set<string>();
	for (const [index, rule] of schedule.rules.entries()) {
		const label = `${owner}'s working pattern ${index + 1}`;
		if (!rule.id || rule.id.length > 120 || ruleIds.has(rule.id))
			return `${label} needs a unique ID.`;
		ruleIds.add(rule.id);
		if (
			rule.weekdays.length === 0 ||
			rule.weekdays.some(
				(day) => !Number.isInteger(day) || day < 0 || day > 6,
			) ||
			new Set(rule.weekdays).size !== rule.weekdays.length
		) {
			return `${label} needs at least one valid weekday.`;
		}
		if (
			!Number.isInteger(rule.intervalWeeks) ||
			rule.intervalWeeks < 1 ||
			rule.intervalWeeks > 52
		) {
			return `${label} must repeat every 1–52 weeks.`;
		}
		if (!isValidISODate(rule.startDate))
			return `${label} has an invalid start date.`;
		if (
			rule.endDate !== null &&
			(!isValidISODate(rule.endDate) || rule.endDate < rule.startDate)
		) {
			return `${label} must end on or after its start date.`;
		}
		const windowError = validateWindow(rule, label);
		if (windowError) return windowError;
	}
	const dates = new Set<string>();
	for (const exception of schedule.exceptions) {
		const label = `${owner}'s calendar entry on ${exception.date}`;
		if (!isValidISODate(exception.date) || dates.has(exception.date))
			return `${owner} has an invalid or duplicate calendar date.`;
		dates.add(exception.date);
		if (
			!exception.working &&
			(exception.startTime !== null || exception.endTime !== null)
		) {
			return `${label} cannot have hours on a day off.`;
		}
		const windowError = validateWindow(exception, label);
		if (windowError) return windowError;
	}
	return null;
}
