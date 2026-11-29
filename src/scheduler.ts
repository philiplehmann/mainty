import { absentAt, isWorkingAt } from "./availability";
import {
	addDaysISO,
	getMondayISO,
	getWeekdayIndex,
	weeksBetween,
} from "./dates";
import type {
	AbsenceType,
	AssignmentPolicy,
	MaintenanceState,
	PlannedOccurrence,
	Weekday,
} from "./types";

export { addDaysISO, getMondayISO, getWeekdayIndex };

type Unavailability =
	| { kind: "inactive" }
	| { kind: "absence"; absenceType: AbsenceType }
	| { kind: "non-working" };

/** Why a member cannot take an occurrence, or null when they can. */
function unavailability(
	state: MaintenanceState,
	memberId: string,
	date: string,
	time: string | null,
): Unavailability | null {
	const member = state.team.find((candidate) => candidate.id === memberId);
	if (!member?.active) return { kind: "inactive" };
	const absence = state.absences.find(
		(candidate) =>
			candidate.memberId === memberId &&
			absentAt(candidate, member.schedule, date, time),
	);
	if (absence) return { kind: "absence", absenceType: absence.type };
	if (!isWorkingAt(member.schedule, date, time)) return { kind: "non-working" };
	return null;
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
	const firstWeekDay = getWeekdayIndex(task.startDate);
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
	time: string | null,
): string | null {
	for (let offset = 0; offset < roster.length; offset += 1) {
		const memberId = roster[(startingIndex + offset) % roster.length];
		if (!unavailability(state, memberId, date, time)) return memberId;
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

		const selectedWeekdays = new Set<number>(task.weekdays);

		for (let offset = 0; offset < dayCount; offset += 1) {
			const date = addDaysISO(startMonday, offset);
			if (date < task.startDate || date < policy.anchorDate) continue;

			const weekday = getWeekdayIndex(date);
			if (!selectedWeekdays.has(weekday)) continue;

			const taskWeekIndex = weeksBetween(task.startDate, date);
			if (taskWeekIndex < 0 || taskWeekIndex % task.intervalWeeks !== 0)
				continue;

			const policyWeekIndex = weeksBetween(policy.anchorDate, date);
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
			// Overrides pointing at removed or inactive people fall back to the plan.
			const overrideId =
				record?.assigneeOverrideId &&
				state.team.some(
					(member) => member.id === record.assigneeOverrideId && member.active,
				)
					? record.assigneeOverrideId
					: null;
			const intendedMemberId = overrideId ?? plannedMemberId;
			const intendedBlock = unavailability(
				state,
				intendedMemberId,
				date,
				task.time,
			);
			let assignedMemberId: string | null;
			let assignmentSource: PlannedOccurrence["assignmentSource"];

			if (overrideId && intendedBlock?.kind !== "absence") {
				// An explicit assignment wins over working hours, but not over absences.
				assignedMemberId = overrideId;
				assignmentSource = intendedBlock ? "non-working" : "manual";
			} else {
				const overrideIndex = overrideId ? roster.indexOf(overrideId) : -1;
				assignedMemberId = chooseAvailableMember(
					state,
					roster,
					overrideIndex >= 0 ? overrideIndex : plannedIndex,
					date,
					task.time,
				);
				assignmentSource = !assignedMemberId
					? "uncovered"
					: !intendedBlock
						? "planned"
						: intendedBlock.kind === "non-working"
							? "non-working"
							: "absence";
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
				unavailableMemberId: intendedBlock ? intendedMemberId : null,
				absenceType:
					intendedBlock?.kind === "absence" ? intendedBlock.absenceType : null,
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
