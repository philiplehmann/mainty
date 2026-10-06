export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

interface TeamMember {
	id: string;
	name: string;
	email: string | null;
	accountLinked: boolean;
	active: boolean;
	workingDays: Weekday[];
}

type TeamMemberDraft = Omit<TeamMember, "accountLinked"> & {
	accountLinked?: boolean;
};

export interface Viewer {
	userId: string;
	name: string;
	email: string;
	teamMemberId: string | null;
	isAdmin: boolean;
}

export interface AssignmentPolicy {
	mode: "fixed" | "rotation";
	/** Ordered list: fixed owner first, then backups; rotation order for rotating assignments. */
	memberIds: string[];
	rotationCycle: "week" | "occurrence";
	anchorDate: string;
}

interface TaskGroup {
	id: string;
	name: string;
	policy: AssignmentPolicy;
}

interface MaintenanceTask {
	id: string;
	title: string;
	description: string;
	groupId: string | null;
	/** Independent-task policy. Grouped tasks inherit the group's policy. */
	policy: AssignmentPolicy | null;
	weekdays: Weekday[];
	intervalWeeks: number;
	startDate: string;
}

interface Absence {
	id: string;
	memberId: string;
	startDate: string;
	endDate: string;
	reason: string;
}

export interface OccurrenceRecord {
	completed?: boolean;
	assigneeOverrideId?: string;
}

export interface MaintenanceState {
	schemaVersion: 1;
	revision: number;
	team: TeamMemberDraft[];
	groups: TaskGroup[];
	tasks: MaintenanceTask[];
	absences: Absence[];
	occurrences: Record<string, OccurrenceRecord>;
}

export interface PlannedOccurrence {
	id: string;
	taskId: string;
	taskTitle: string;
	taskDescription: string;
	groupId: string | null;
	groupName: string | null;
	date: string;
	plannedMemberId: string | null;
	assignedMemberId: string | null;
	assignmentSource:
		| "planned"
		| "absence"
		| "non-working"
		| "manual"
		| "uncovered";
	completed: boolean;
}
