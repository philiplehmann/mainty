import { eq } from "drizzle-orm";
import type {
	AssignmentPolicy,
	MaintenanceState,
	OccurrenceRecord,
	Weekday,
} from "../types";
import { db } from "./client";
import {
	absences,
	appMetadata,
	occurrenceRecords,
	taskGroups,
	tasks,
	teamMembers,
} from "./schema";

function same(left: unknown, right: unknown): boolean {
	return JSON.stringify(left) === JSON.stringify(right);
}

function policyFromRow(row: {
	policyMode: "fixed" | "rotation";
	memberIds: string[];
	rotationCycle: "week" | "occurrence";
	anchorDate: string;
}): AssignmentPolicy {
	return {
		mode: row.policyMode,
		memberIds: row.memberIds,
		rotationCycle: row.rotationCycle,
		anchorDate: row.anchorDate,
	};
}

export async function loadState(): Promise<MaintenanceState> {
	// Keep database requests sequential; Bun's native SQL adapter has had issues with
	// multiple concurrent queries over the same connection pool.
	const metadataRows = await db
		.select()
		.from(appMetadata)
		.where(eq(appMetadata.id, 1));
	const memberRows = await db
		.select()
		.from(teamMembers)
		.orderBy(teamMembers.sortOrder, teamMembers.name);
	const groupRows = await db.select().from(taskGroups).orderBy(taskGroups.name);
	const taskRows = await db.select().from(tasks).orderBy(tasks.title);
	const absenceRows = await db
		.select()
		.from(absences)
		.orderBy(absences.startDate, absences.endDate);
	const occurrenceRows = await db.select().from(occurrenceRecords);

	const occurrences: Record<string, OccurrenceRecord> = {};
	for (const row of occurrenceRows) {
		occurrences[row.occurrenceId] = {
			completed: row.completed,
			...(row.assigneeOverrideId
				? { assigneeOverrideId: row.assigneeOverrideId }
				: {}),
		};
	}

	return {
		schemaVersion: 1,
		revision: metadataRows[0]?.revision ?? 0,
		team: memberRows.map((row) => ({
			id: row.id,
			name: row.name,
			email: row.email,
			accountLinked: row.userId !== null,
			active: row.active,
			workingDays: row.workingDays as Weekday[],
		})),
		groups: groupRows.map((row) => ({
			id: row.id,
			name: row.name,
			policy: policyFromRow(row),
		})),
		tasks: taskRows.map((row) => ({
			id: row.id,
			title: row.title,
			description: row.description,
			groupId: row.groupId,
			policy:
				row.policyMode &&
				row.policyMemberIds &&
				row.policyRotationCycle &&
				row.policyAnchorDate
					? policyFromRow({
							policyMode: row.policyMode,
							memberIds: row.policyMemberIds,
							rotationCycle: row.policyRotationCycle,
							anchorDate: row.policyAnchorDate,
						})
					: null,
			weekdays: row.weekdays as Weekday[],
			intervalWeeks: row.intervalWeeks,
			startDate: row.startDate,
		})),
		absences: absenceRows.map((row) => ({
			id: row.id,
			memberId: row.memberId,
			startDate: row.startDate,
			endDate: row.endDate,
			reason: row.reason,
		})),
		occurrences,
	};
}

function validDate(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const parsed = new Date(`${value}T00:00:00.000Z`);
	return (
		!Number.isNaN(parsed.valueOf()) &&
		parsed.toISOString().slice(0, 10) === value
	);
}

function validatePolicy(
	policy: AssignmentPolicy,
	memberIds: Set<string>,
	label: string,
): string | null {
	if (policy.mode !== "fixed" && policy.mode !== "rotation")
		return `${label} has an invalid assignment mode.`;
	if (
		policy.rotationCycle !== "week" &&
		policy.rotationCycle !== "occurrence"
	) {
		return `${label} has an invalid rotation cycle.`;
	}
	if (!validDate(policy.anchorDate))
		return `${label} has an invalid rotation start date.`;
	if (
		policy.memberIds.length === 0 ||
		new Set(policy.memberIds).size !== policy.memberIds.length
	) {
		return `${label} must have at least one unique assigned person.`;
	}
	if (policy.memberIds.some((id) => !memberIds.has(id)))
		return `${label} includes a person who is not in the team.`;
	return null;
}

function validateState(state: MaintenanceState): string | null {
	if (
		state.schemaVersion !== 1 ||
		!Number.isInteger(state.revision) ||
		state.revision < 0
	) {
		return "Unsupported maintenance plan version.";
	}

	const teamIds = new Set<string>();
	for (const person of state.team) {
		if (
			!person.id ||
			person.id.length > 120 ||
			!person.name.trim() ||
			person.name.length > 80
		) {
			return "Every team member needs an ID and a name of 80 characters or fewer.";
		}
		if (person.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person.email.trim()))
			return `Team member “${person.name}” has an invalid email address.`;
		if (
			person.workingDays.some(
				(day) => !Number.isInteger(day) || day < 0 || day > 6,
			) ||
			new Set(person.workingDays).size !== person.workingDays.length
		) {
			return `Team member “${person.name}” has invalid working days.`;
		}
		if (teamIds.has(person.id)) return "Team member IDs must be unique.";
		teamIds.add(person.id);
		if (person.email && !person.email.trim())
			return `Team member “${person.name}” has an empty email address.`;
		if (!person.workingDays)
			return `Team member “${person.name}” needs working-day availability configured.`;
		if (person.accountLinked && !person.email)
			return `Team member “${person.name}” cannot be linked without an email address.`;
	}
	const emails = state.team
		.map((person) => person.email?.trim().toLowerCase())
		.filter((email): email is string => Boolean(email));
	if (new Set(emails).size !== emails.length)
		return "Team member email addresses must be unique.";

	const groupIds = new Set<string>();
	for (const group of state.groups) {
		if (!group.id || !group.name.trim() || group.name.length > 100)
			return "Every task group needs a name.";
		if (groupIds.has(group.id)) return "Task group IDs must be unique.";
		groupIds.add(group.id);
		const error = validatePolicy(
			group.policy,
			teamIds,
			`Group “${group.name}”`,
		);
		if (error) return error;
	}

	const taskIds = new Set<string>();
	for (const task of state.tasks) {
		if (!task.id || !task.title.trim() || task.title.length > 160)
			return "Every task needs a title of 160 characters or fewer.";
		if (taskIds.has(task.id)) return "Task IDs must be unique.";
		taskIds.add(task.id);
		if (!validDate(task.startDate))
			return `Task “${task.title}” has an invalid start date.`;
		if (
			!Number.isInteger(task.intervalWeeks) ||
			task.intervalWeeks < 1 ||
			task.intervalWeeks > 52
		) {
			return `Task “${task.title}” must repeat every 1–52 weeks.`;
		}
		if (
			task.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)
		) {
			return `Task “${task.title}” has an invalid weekday.`;
		}
		if (new Set(task.weekdays).size !== task.weekdays.length)
			return `Task “${task.title}” has duplicate weekdays.`;
		if (task.groupId) {
			if (!groupIds.has(task.groupId))
				return `Task “${task.title}” references a missing group.`;
			if (task.policy)
				return `Task “${task.title}” should inherit its group's assignment policy.`;
		} else {
			if (!task.policy)
				return `Standalone task “${task.title}” needs an assignment policy.`;
			const error = validatePolicy(
				task.policy,
				teamIds,
				`Task “${task.title}”`,
			);
			if (error) return error;
		}
	}

	const absenceIds = new Set<string>();
	for (const absence of state.absences) {
		if (!absence.id || absenceIds.has(absence.id))
			return "Absence IDs must be unique.";
		absenceIds.add(absence.id);
		if (!teamIds.has(absence.memberId))
			return "An absence references a person who is not in the team.";
		if (
			!validDate(absence.startDate) ||
			!validDate(absence.endDate) ||
			absence.endDate < absence.startDate
		) {
			return "Absence dates are invalid or the end date is before the start date.";
		}
	}

	for (const [occurrenceId, record] of Object.entries(state.occurrences)) {
		if (
			!occurrenceId ||
			!taskIds.has(occurrenceId.slice(0, occurrenceId.lastIndexOf(":")))
		) {
			return "An occurrence references a task that no longer exists.";
		}
		if (record.assigneeOverrideId && !teamIds.has(record.assigneeOverrideId)) {
			return "An occurrence override references a person who is not in the team.";
		}
	}

	return null;
}

export type SaveStateResult =
	| { ok: true; state: MaintenanceState }
	| { ok: false; state: MaintenanceState };

export async function saveState(
	incoming: MaintenanceState,
): Promise<SaveStateResult> {
	const validationError = validateState(incoming);
	if (validationError) throw new Error(validationError);

	let conflict = false;
	await db.transaction(async (tx) => {
		const lockedRows = await tx
			.select({ revision: appMetadata.revision })
			.from(appMetadata)
			.where(eq(appMetadata.id, 1))
			.for("update");
		const revision = lockedRows[0]?.revision;

		if (revision === undefined || revision !== incoming.revision) {
			conflict = true;
			return;
		}

		const current = await loadState();

		for (const [index, person] of incoming.team.entries()) {
			const previousIndex = current.team.findIndex(
				(candidate) => candidate.id === person.id,
			);
			const previous = current.team[previousIndex];
			if (!previous || previousIndex !== index || !same(previous, person)) {
				const [persisted] = await tx
					.select({ userId: teamMembers.userId })
					.from(teamMembers)
					.where(eq(teamMembers.id, person.id));
				await tx
					.insert(teamMembers)
					.values({
						id: person.id,
						name: person.name,
						email: person.email?.trim().toLowerCase() ?? null,
						active: person.active,
						workingDays: person.workingDays,
						userId: persisted?.userId ?? null,
						sortOrder: index,
					})
					.onConflictDoUpdate({
						target: teamMembers.id,
						set: {
							name: person.name,
							email: person.email?.trim().toLowerCase() ?? null,
							userId: persisted?.userId ?? null,
							active: person.active,
							workingDays: person.workingDays,
							sortOrder: index,
						},
					});
			}
		}

		for (const group of incoming.groups) {
			const previous = current.groups.find(
				(candidate) => candidate.id === group.id,
			);
			if (!previous || !same(previous, group)) {
				await tx
					.insert(taskGroups)
					.values({
						id: group.id,
						name: group.name,
						policyMode: group.policy.mode,
						memberIds: group.policy.memberIds,
						rotationCycle: group.policy.rotationCycle,
						anchorDate: group.policy.anchorDate,
					})
					.onConflictDoUpdate({
						target: taskGroups.id,
						set: {
							name: group.name,
							policyMode: group.policy.mode,
							memberIds: group.policy.memberIds,
							rotationCycle: group.policy.rotationCycle,
							anchorDate: group.policy.anchorDate,
						},
					});
			}
		}

		for (const task of incoming.tasks) {
			const previous = current.tasks.find(
				(candidate) => candidate.id === task.id,
			);
			if (!previous || !same(previous, task)) {
				await tx
					.insert(tasks)
					.values({
						id: task.id,
						title: task.title,
						description: task.description,
						groupId: task.groupId,
						policyMode: task.policy?.mode ?? null,
						policyMemberIds: task.policy?.memberIds ?? null,
						policyRotationCycle: task.policy?.rotationCycle ?? null,
						policyAnchorDate: task.policy?.anchorDate ?? null,
						weekdays: task.weekdays,
						intervalWeeks: task.intervalWeeks,
						startDate: task.startDate,
					})
					.onConflictDoUpdate({
						target: tasks.id,
						set: {
							title: task.title,
							description: task.description,
							groupId: task.groupId,
							policyMode: task.policy?.mode ?? null,
							policyMemberIds: task.policy?.memberIds ?? null,
							policyRotationCycle: task.policy?.rotationCycle ?? null,
							policyAnchorDate: task.policy?.anchorDate ?? null,
							weekdays: task.weekdays,
							intervalWeeks: task.intervalWeeks,
							startDate: task.startDate,
						},
					});
			}
		}

		for (const absence of incoming.absences) {
			const previous = current.absences.find(
				(candidate) => candidate.id === absence.id,
			);
			if (!previous || !same(previous, absence)) {
				await tx
					.insert(absences)
					.values(absence)
					.onConflictDoUpdate({
						target: absences.id,
						set: {
							memberId: absence.memberId,
							startDate: absence.startDate,
							endDate: absence.endDate,
							reason: absence.reason,
						},
					});
			}
		}

		for (const [occurrenceId, record] of Object.entries(incoming.occurrences)) {
			const previous = current.occurrences[occurrenceId];
			if (!previous || !same(previous, record)) {
				await tx
					.insert(occurrenceRecords)
					.values({
						occurrenceId,
						completed: record.completed ?? false,
						assigneeOverrideId: record.assigneeOverrideId ?? null,
					})
					.onConflictDoUpdate({
						target: occurrenceRecords.occurrenceId,
						set: {
							completed: record.completed ?? false,
							assigneeOverrideId: record.assigneeOverrideId ?? null,
						},
					});
			}
		}

		for (const occurrenceId of Object.keys(current.occurrences)) {
			if (!(occurrenceId in incoming.occurrences)) {
				await tx
					.delete(occurrenceRecords)
					.where(eq(occurrenceRecords.occurrenceId, occurrenceId));
			}
		}
		for (const absence of current.absences) {
			if (!incoming.absences.some((candidate) => candidate.id === absence.id)) {
				await tx.delete(absences).where(eq(absences.id, absence.id));
			}
		}
		for (const task of current.tasks) {
			if (!incoming.tasks.some((candidate) => candidate.id === task.id)) {
				await tx.delete(tasks).where(eq(tasks.id, task.id));
			}
		}
		for (const group of current.groups) {
			if (!incoming.groups.some((candidate) => candidate.id === group.id)) {
				await tx.delete(taskGroups).where(eq(taskGroups.id, group.id));
			}
		}
		for (const person of current.team) {
			if (!incoming.team.some((candidate) => candidate.id === person.id)) {
				await tx.delete(teamMembers).where(eq(teamMembers.id, person.id));
			}
		}

		await tx
			.update(appMetadata)
			.set({ revision: revision + 1 })
			.where(eq(appMetadata.id, 1));
	});

	return conflict
		? { ok: false, state: await loadState() }
		: { ok: true, state: await loadState() };
}

export async function initializeDatabase(): Promise<void> {
	await db
		.insert(appMetadata)
		.values({ id: 1, revision: 0 })
		.onConflictDoNothing();
	console.info("Maintenance plan is ready for in-app setup.");
}
