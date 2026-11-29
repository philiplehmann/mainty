import { describe, expect, test } from "bun:test";
import {
	absenceOn,
	describeSchedule,
	isWorkingAt,
	ruleAppliesOn,
	validateWorkSchedule,
	weeklySchedule,
	workingWindowsOn,
} from "./availability";
import type { WorkRule, WorkSchedule } from "./types";

function rule(overrides: Partial<WorkRule> = {}): WorkRule {
	return {
		id: "rule",
		weekdays: [0, 1, 2, 3, 4],
		startTime: null,
		endTime: null,
		intervalWeeks: 1,
		startDate: "2026-10-05",
		endDate: null,
		...overrides,
	};
}

describe("ruleAppliesOn", () => {
	test("counts the repeat cycle from the Monday of the start week", () => {
		const everyOtherWeek = rule({ intervalWeeks: 2, startDate: "2026-10-08" });
		expect(ruleAppliesOn(everyOtherWeek, "2026-10-07")).toBe(false);
		expect(ruleAppliesOn(everyOtherWeek, "2026-10-09")).toBe(true);
		expect(ruleAppliesOn(everyOtherWeek, "2026-10-12")).toBe(false);
		expect(ruleAppliesOn(everyOtherWeek, "2026-10-19")).toBe(true);
	});

	test("supports longer cycles such as every fourth week", () => {
		const monthly = rule({ weekdays: [0], intervalWeeks: 4 });
		const mondays = ["2026-10-05", "2026-10-12", "2026-10-26", "2026-11-02"];
		expect(mondays.map((date) => ruleAppliesOn(monthly, date))).toEqual([
			true,
			false,
			false,
			true,
		]);
	});
});

describe("workingWindowsOn", () => {
	test("returns sorted windows from every matching pattern", () => {
		const split: WorkSchedule = {
			rules: [
				rule({ id: "afternoon", startTime: "13:00", endTime: "17:00" }),
				rule({ id: "morning", startTime: "08:00", endTime: "12:00" }),
			],
			exceptions: [],
		};
		expect(workingWindowsOn(split, "2026-10-05")).toEqual([
			{ start: "08:00", end: "12:00" },
			{ start: "13:00", end: "17:00" },
		]);
		expect(isWorkingAt(split, "2026-10-05", "12:30")).toBe(false);
		expect(isWorkingAt(split, "2026-10-05", "13:00")).toBe(true);
	});

	test("overlapping and touching patterns merge into one window", () => {
		const overlapping: WorkSchedule = {
			rules: [
				rule({ id: "all-day" }),
				rule({ id: "office", startTime: "08:00", endTime: "17:00" }),
			],
			exceptions: [],
		};
		expect(workingWindowsOn(overlapping, "2026-10-05")).toEqual([
			{ start: "00:00", end: "24:00" },
		]);
		const touching: WorkSchedule = {
			rules: [
				rule({ id: "early", startTime: "06:00", endTime: "12:00" }),
				rule({ id: "late", startTime: "12:00", endTime: "18:00" }),
			],
			exceptions: [],
		};
		expect(workingWindowsOn(touching, "2026-10-05")).toEqual([
			{ start: "06:00", end: "18:00" },
		]);
	});

	test("an all-day window covers the last minute of the day", () => {
		expect(isWorkingAt(weeklySchedule(), "2026-10-05", "23:59")).toBe(true);
		expect(isWorkingAt(weeklySchedule(), "2026-10-10", "12:00")).toBe(false);
	});

	test("a calendar entry replaces every pattern on its date", () => {
		const schedule = weeklySchedule();
		schedule.exceptions.push({
			date: "2026-10-05",
			working: false,
			startTime: null,
			endTime: null,
		});
		expect(workingWindowsOn(schedule, "2026-10-05")).toEqual([]);
		expect(workingWindowsOn(schedule, "2026-10-06")).toHaveLength(1);
	});
});

describe("absenceOn", () => {
	test("matches only the member and the inclusive date range", () => {
		const absences = [
			{
				id: "a",
				memberId: "ada",
				type: "sick" as const,
				startDate: "2026-10-05",
				endDate: "2026-10-06",
				note: "",
			},
		];
		expect(absenceOn(absences, "ada", "2026-10-04")).toBeUndefined();
		expect(absenceOn(absences, "ada", "2026-10-06")?.type).toBe("sick");
		expect(absenceOn(absences, "linus", "2026-10-05")).toBeUndefined();
	});
});

describe("describeSchedule", () => {
	test("summarises patterns, hours, cycles and calendar changes", () => {
		expect(describeSchedule(weeklySchedule())).toBe("Mon–Fri");
		expect(
			describeSchedule({
				rules: [
					rule({ weekdays: [0, 2], startTime: "08:00", endTime: "12:00" }),
					rule({ id: "b", weekdays: [4], intervalWeeks: 2 }),
				],
				exceptions: [
					{
						date: "2026-10-05",
						working: false,
						startTime: null,
						endTime: null,
					},
				],
			}),
		).toBe("Mon, Wed · 08:00–12:00 + Fri · every 2 weeks · 1 calendar change");
		expect(describeSchedule({ rules: [], exceptions: [] })).toBe(
			"Calendar only",
		);
	});
});

describe("validateWorkSchedule", () => {
	test("accepts the default schedule and end-of-day windows", () => {
		expect(validateWorkSchedule(weeklySchedule(), "Ada")).toBeNull();
		expect(
			validateWorkSchedule(
				{
					rules: [rule({ startTime: "18:00", endTime: "24:00" })],
					exceptions: [],
				},
				"Ada",
			),
		).toBeNull();
	});

	test.each([
		[
			"a pattern without weekdays",
			{ rules: [rule({ weekdays: [] })], exceptions: [] },
			"Ada's working pattern 1 needs at least one valid weekday.",
		],
		[
			"a pattern with only a start time",
			{ rules: [rule({ startTime: "08:00" })], exceptions: [] },
			"Ada's working pattern 1 needs both a start and end time (HH:MM), or neither for all day.",
		],
		[
			"a pattern ending before it starts",
			{
				rules: [rule({ startTime: "17:00", endTime: "08:00" })],
				exceptions: [],
			},
			"Ada's working pattern 1 must end after it starts.",
		],
		[
			"an out-of-range repeat",
			{ rules: [rule({ intervalWeeks: 0 })], exceptions: [] },
			"Ada's working pattern 1 must repeat every 1–52 weeks.",
		],
		[
			"an end date before the start date",
			{ rules: [rule({ endDate: "2026-10-01" })], exceptions: [] },
			"Ada's working pattern 1 must end on or after its start date.",
		],
		[
			"duplicate pattern IDs",
			{ rules: [rule(), rule()], exceptions: [] },
			"Ada's working pattern 2 needs a unique ID.",
		],
		[
			"duplicate calendar dates",
			{
				rules: [],
				exceptions: [
					{ date: "2026-10-05", working: true, startTime: null, endTime: null },
					{
						date: "2026-10-05",
						working: false,
						startTime: null,
						endTime: null,
					},
				],
			},
			"Ada has an invalid or duplicate calendar date.",
		],
		[
			"hours on a day off",
			{
				rules: [],
				exceptions: [
					{
						date: "2026-10-05",
						working: false,
						startTime: "08:00",
						endTime: "12:00",
					},
				],
			},
			"Ada's calendar entry on 2026-10-05 cannot have hours on a day off.",
		],
	] satisfies [string, WorkSchedule, string][])(
		"rejects %s",
		(_label, schedule, message) => {
			expect(validateWorkSchedule(schedule, "Ada")).toBe(message);
		},
	);
});
