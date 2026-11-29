import type { AssignmentPolicy } from "./types";

export function validateUniqueGroupMembers(
	groups: { name: string; policy: AssignmentPolicy }[],
	team: { id: string; name: string }[],
): string | null {
	const assignedTo = new Map<string, string>();
	for (const group of groups) {
		for (const memberId of group.policy.memberIds) {
			const previousGroup = assignedTo.get(memberId);
			if (previousGroup) {
				const person = team.find((candidate) => candidate.id === memberId);
				return `${person?.name ?? "A person"} cannot be assigned to multiple groups.`;
			}
			assignedTo.set(memberId, group.name);
		}
	}
	return null;
}
