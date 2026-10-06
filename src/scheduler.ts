import type {
	AssignmentPolicy,
	MaintenanceState,
	PlannedOccurrence,
	Weekday,
} from "./types";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function utcDate(value: string): Date {
	const [year, month, day] = value.split("-").map(Number);
	return new Date(Date.UTC(year, month - 1, day));
}

function toISODate(date: Date): string {
	return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function addDaysISO(value: string, days: number): string {
	const date = utcDate(value);
	date.setUTCDate(date.getUTCDate() + days);
	return toISODate(date);
}

export function getMondayISO(value: string | Date): string {
	const date =
		typeof value === "string"
			? utcDate(value)
			: new Date(
					Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()),
				);
	const daysSinceMonday = (date.getUTCDay() + 6) % 7;
	date.setUTCDate(date.getUTCDate() - daysSinceMonday);
	return toISODate(date);
}

function mondayIndex(date: string): Weekday {
	return ((utcDate(date).getUTCDay() + 6) % 7) as Weekday;
}

export function getWeekdayIndex(date: string): Weekday {
	return mondayIndex(date);
}

function weeksBetween(startMonday: string, endMonday: string): number {
	return Math.floor(
		(utcDate(endMonday).getTime() - utcDate(startMonday).getTime()) / WEEK_MS,
	);
}

function isAbsent(
	state: MaintenanceState,
	memberId: string,
	date: string,
): boolean {
	return state.absences.some(
		(absence) =>
			absence.memberId === memberId &&
			absence.startDate <= date &&
			absence.endDate >= date,
	);
}

function isAvailable(
	state: MaintenanceState,
	memberId: string,
	date: string,
): boolean {
	const member = state.team.find((candidate) => candidate.id === memberId);
	return Boolean(
		member?.active &&
			member.workingDays.includes(mondayIndex(date)) &&
			!isAbsent(state, memberId, date),
	);
}

function isNotAbsentAndActive(
	state: MaintenanceState,
	memberId: string,
	date: string,
): boolean {
	const member = state.team.find((candidate) => candidate.id === memberId);
	return Boolean(member?.active && !isAbsent(state, memberId, date));
}

function getPolicy(
	state: MaintenanceState,
	taskId: string,
	groupId: string | null,
): AssignmentPolicy | null {
	if (groupId) {
		return state.groups.find((group) => group.id === groupId)?.policy ?? null;
	}
	return state.tasks.find((task) => task.id === taskId)?.policy ?? null;
}

function occurrenceOrdinal(
	taskWeekIndex: number,
	intervalWeeks: number,
	task: MaintenanceState["tasks"][number],
	weekday: Weekday,
): number {
	const weekdays = [...task.weekdays].sort((left, right) => left - right);
	const activeWeeksBefore = Math.ceil(taskWeekIndex / intervalWeeks);
	const firstWeekDay = mondayIndex(task.startDate);
	const firstWeekOccurrences = weekdays.filter(
		(day) => day >= firstWeekDay,
	).length;
	const previousWeeksOccurrences =
		activeWeeksBefore === 0
			? 0
			: firstWeekOccurrences + (activeWeeksBefore - 1) * weekdays.length;
	const earlierDaysThisWeek = weekdays.filter(
		(day) => day < weekday && (taskWeekIndex !== 0 || day >= firstWeekDay),
	).length;
	return previousWeeksOccurrences + earlierDaysThisWeek;
}

function chooseAvailableMember(
	state: MaintenanceState,
	roster: string[],
	startingIndex: number,
	date: string,
): string | null {
	for (let offset = 0; offset < roster.length; offset += 1) {
		const memberId = roster[(startingIndex + offset) % roster.length];
		if (isAvailable(state, memberId, date)) return memberId;
	}
	return null;
}

export function buildPlan(
	state: MaintenanceState,
	startDate: string,
	weeks = 12,
): PlannedOccurrence[] {
	const startMonday = getMondayISO(startDate);
	const dayCount = Math.max(1, Math.min(weeks, 52)) * 7;
	const occurrences: PlannedOccurrence[] = [];

	for (const task of state.tasks) {
		if (task.weekdays.length === 0 || task.intervalWeeks < 1) continue;
		const group = task.groupId
			? state.groups.find((candidate) => candidate.id === task.groupId)
			: null;
		const policy = getPolicy(state, task.id, task.groupId);
		if (!policy) continue;

		const roster = [...new Set(policy.memberIds)].filter((memberId) =>
			state.team.some((member) => member.id === memberId && member.active),
		);
		if (roster.length === 0) continue;

		const taskAnchorMonday = getMondayISO(task.startDate);
		const policyAnchorMonday = getMondayISO(policy.anchorDate);
		const selectedWeekdays = new Set<number>(task.weekdays);

		for (let offset = 0; offset < dayCount; offset += 1) {
			const date = addDaysISO(startMonday, offset);
			if (date < task.startDate || date < policy.anchorDate) continue;

			const weekday = mondayIndex(date);
			if (!selectedWeekdays.has(weekday)) continue;

			const taskWeekIndex = weeksBetween(taskAnchorMonday, getMondayISO(date));
			if (taskWeekIndex < 0 || taskWeekIndex % task.intervalWeeks !== 0)
				continue;

			const policyWeekIndex = weeksBetween(
				policyAnchorMonday,
				getMondayISO(date),
			);
			if (policyWeekIndex < 0) continue;

			const rotationIndex =
				policy.mode === "fixed"
					? 0
					: policy.rotationCycle === "week"
						? policyWeekIndex % roster.length
						: occurrenceOrdinal(
								taskWeekIndex,
								task.intervalWeeks,
								task,
								weekday,
							) % roster.length;
			const plannedIndex = rotationIndex % roster.length;
			const plannedMemberId = roster[plannedIndex];
			const id = `${task.id}:${date}`;
			const record = state.occurrences[id];
			const overrideId = record?.assigneeOverrideId;
			let assignedMemberId: string | null = null;
			let assignmentSource: PlannedOccurrence["assignmentSource"] = "planned";

			if (overrideId && isNotAbsentAndActive(state, overrideId, date)) {
				assignedMemberId = overrideId;
				assignmentSource = isAvailable(state, overrideId, date)
					? "manual"
					: "non-working";
			} else {
				const overrideIndex = overrideId ? roster.indexOf(overrideId) : -1;
				const fallbackIndex = overrideIndex >= 0 ? overrideIndex : plannedIndex;
				assignedMemberId = chooseAvailableMember(
					state,
					roster,
					fallbackIndex,
					date,
				);
				assignmentSource = assignedMemberId
					? assignedMemberId === plannedMemberId && !overrideId
						? "planned"
						: !state.team
									.find((member) => member.id === plannedMemberId)
									?.workingDays.includes(weekday)
							? "non-working"
							: "absence"
					: "uncovered";
			}

			occurrences.push({
				id,
				taskId: task.id,
				taskTitle: task.title,
				taskDescription: task.description,
				groupId: task.groupId,
				groupName: group?.name ?? null,
				date,
				plannedMemberId,
				assignedMemberId,
				assignmentSource,
				completed: record?.completed ?? false,
			});
		}
	}

	return occurrences.sort(
		(left, right) =>
			left.date.localeCompare(right.date) ||
			left.taskTitle.localeCompare(right.taskTitle),
	);
}
