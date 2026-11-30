import type { Absence, Viewer } from "../../../types";
import { actorOf, reject, saveChange } from "../state/service";

function canManage(viewer: Viewer, absence: Absence): boolean {
	return viewer.isAdmin || absence.memberId === viewer.teamMemberId;
}

export function addAbsence(orgId: string, viewer: Viewer, absence: Absence) {
	return saveChange(
		orgId,
		actorOf(viewer),
		(current) =>
			canManage(viewer, absence)
				? { ...current, absences: [...current.absences, absence] }
				: reject(403, "Team members may only add their own absences."),
		"Unable to add absence.",
	);
}

export function updateAbsence(
	orgId: string,
	viewer: Viewer,
	absenceId: string,
	absence: Absence,
) {
	return saveChange(
		orgId,
		actorOf(viewer),
		(current) => {
			const existing = current.absences.find(({ id }) => id === absenceId);
			if (!existing) return reject(404, "Absence not found.");
			if (!canManage(viewer, existing) || !canManage(viewer, absence))
				return reject(403, "Team members may only edit their own absences.");
			return {
				...current,
				absences: current.absences.map((candidate) =>
					candidate.id === existing.id
						? { ...absence, id: existing.id }
						: candidate,
				),
			};
		},
		"Unable to update absence.",
	);
}

export function removeAbsence(
	orgId: string,
	viewer: Viewer,
	absenceId: string,
) {
	return saveChange(
		orgId,
		actorOf(viewer),
		(current) => {
			const existing = current.absences.find(({ id }) => id === absenceId);
			if (!existing) return reject(404, "Absence not found.");
			if (!canManage(viewer, existing))
				return reject(403, "Team members may only remove their own absences.");
			return {
				...current,
				absences: current.absences.filter(({ id }) => id !== existing.id),
			};
		},
		"Unable to remove absence.",
	);
}
