import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { FormEvent, ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import {
	absenceTypeLabel,
	absenceTypes,
	describeRule,
	describeSchedule,
	exceptionOn,
	formatWindow,
	scheduledWeeklyHours,
	vacationDaysUsed,
	validateWorkSchedule,
	weeklySchedule,
	workingWindowsOn,
} from "./availability";
import {
	deleteOrganization,
	fetchCalendarLink,
	fetchMaintenanceState,
	orgPath,
	putMaintenanceState,
	renameOrganization,
	rotateCalendarLink,
	sendChange,
	setMemberRole,
	transferOwnership,
} from "./lib/api";
import {
	addDaysISO,
	buildPlan,
	getMondayISO,
	getWeekdayIndex,
} from "./scheduler";
import type {
	Absence,
	AbsenceType,
	AssignmentPolicy,
	MaintenanceState,
	OrganizationSummary,
	OrgRole,
	PlannedOccurrence,
	Viewer,
	Weekday,
	WorkException,
	WorkRule,
	WorkSchedule,
} from "./types";

const weekdayNames = [
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
	"Sunday",
] as const;
const weekdayShort = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

type View = "plan" | "tasks" | "team";
type DialogState =
	| { kind: "task" | "group" | "team"; id?: string }
	| { kind: "schedule" | "absence"; id: string }
	| null;
type AppProps = {
	initialState: MaintenanceState;
	initialWeek: string;
	initialToday: string;
	viewer: Viewer;
	/** Every organization the signed-in user belongs to, for the switcher. */
	organizations: OrganizationSummary[];
};

const roleLabels: Record<OrgRole, string> = {
	owner: "Owner",
	admin: "Administrator",
	member: "Team member",
};
type IconName =
	| "calendar"
	| "tasks"
	| "users"
	| "repeat"
	| "plus"
	| "left"
	| "right"
	| "check"
	| "edit"
	| "trash"
	| "close"
	| "clock"
	| "spark";
type PolicyFormData = FormData;

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
	const common = {
		width: size,
		height: size,
		viewBox: "0 0 20 20",
		fill: "none",
		"aria-hidden": true as const,
	};
	switch (name) {
		case "calendar":
			return (
				<svg {...common}>
					<rect
						x="3"
						y="5"
						width="14"
						height="12"
						rx="2"
						stroke="currentColor"
						strokeWidth="1.5"
					/>
					<path
						d="M6.5 3v4M13.5 3v4M3 8.5h14"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
					/>
				</svg>
			);
		case "tasks":
			return (
				<svg {...common}>
					<rect
						x="4"
						y="4"
						width="12"
						height="13"
						rx="2"
						stroke="currentColor"
						strokeWidth="1.5"
					/>
					<path
						d="M7 4.5h6V3H7v1.5ZM7 9h6M7 12h6"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
					/>
				</svg>
			);
		case "users":
			return (
				<svg {...common}>
					<path
						d="M13.5 16v-1.2a2.8 2.8 0 0 0-2.8-2.8H5.8A2.8 2.8 0 0 0 3 14.8V16M8.2 9.2a3.1 3.1 0 1 0 0-6.2 3.1 3.1 0 0 0 0 6.2ZM17 16v-1.2a2.8 2.8 0 0 0-2-2.7M12.8 3.1a3.1 3.1 0 0 1 0 6"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
					/>
				</svg>
			);
		case "repeat":
			return (
				<svg {...common}>
					<path
						d="M15.5 7A5.8 5.8 0 0 0 5.2 5.2L4 6.5M4 3.5v3h3M4.5 13a5.8 5.8 0 0 0 10.3 1.8l1.2-1.3m0 3v-3h-3"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "plus":
			return (
				<svg {...common}>
					<path
						d="M10 4v12M4 10h12"
						stroke="currentColor"
						strokeWidth="1.8"
						strokeLinecap="round"
					/>
				</svg>
			);
		case "left":
			return (
				<svg {...common}>
					<path
						d="m12 4-6 6 6 6"
						stroke="currentColor"
						strokeWidth="1.8"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "right":
			return (
				<svg {...common}>
					<path
						d="m8 4 6 6-6 6"
						stroke="currentColor"
						strokeWidth="1.8"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "check":
			return (
				<svg {...common}>
					<path
						d="m4 10 4 4 8-8"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "edit":
			return (
				<svg {...common}>
					<path
						d="m12.6 4.4 3 3M3.5 16.5l3.2-.7L16 6.5a1.4 1.4 0 0 0-2-2l-9.3 9.3-.7 2.7Z"
						stroke="currentColor"
						strokeWidth="1.4"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "trash":
			return (
				<svg {...common}>
					<path
						d="M4 6h12m-10.5 0 .7 10h7.6l.7-10M8 6V4h4v2m-3 3v4m2-4v4"
						stroke="currentColor"
						strokeWidth="1.4"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "close":
			return (
				<svg {...common}>
					<path
						d="m5 5 10 10M15 5 5 15"
						stroke="currentColor"
						strokeWidth="1.7"
						strokeLinecap="round"
					/>
				</svg>
			);
		case "clock":
			return (
				<svg {...common}>
					<circle
						cx="10"
						cy="10"
						r="7"
						stroke="currentColor"
						strokeWidth="1.5"
					/>
					<path
						d="M10 6v4l2.5 1.5"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			);
		case "spark":
			return (
				<svg {...common}>
					<path
						d="m10 2 1.8 5.2L17 9l-5.2 1.8L10 16l-1.8-5.2L3 9l5.2-1.8L10 2ZM16 13l1 2.5 2.5 1-2.5 1L16 20l-1-2.5-2.5-1 2.5-1 1-2.5Z"
						stroke="currentColor"
						strokeWidth="1.3"
						strokeLinejoin="round"
					/>
				</svg>
			);
	}
}

function formatDate(
	value: string,
	options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
): string {
	return new Intl.DateTimeFormat("en-US", options).format(
		new Date(`${value}T12:00:00`),
	);
}

function dateRange(start: string, end: string): string {
	return `${formatDate(start, { month: "short", day: "numeric" })} – ${formatDate(end, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** "08:00–12:00" for a partial-day absence, otherwise null. */
function absenceHours(absence: Absence): string | null {
	return absence.startTime && absence.endTime
		? `${absence.startTime}–${absence.endTime}`
		: null;
}

/** Up to two decimals, without trailing zeros. */
function formatAmount(value: number): string {
	return String(Math.round(value * 100) / 100);
}

/** An empty input means "not set"; otherwise a number. */
function readAmount(data: FormData, name: string): number | null {
	const value = String(data.get(name) ?? "").trim();
	return value === "" ? null : Number(value);
}

function idFor(prefix: string): string {
	return `${prefix}-${crypto.randomUUID()}`;
}

function memberName(
	state: MaintenanceState,
	id: string | null | undefined,
): string {
	if (!id) return "Unassigned";
	const member = state.team.find((candidate) => candidate.id === id);
	return member
		? `${member.name}${member.active ? "" : " (inactive)"}`
		: "Unknown member";
}

function activeMembers(state: MaintenanceState) {
	return state.team.filter((person) => person.active);
}

function initials(name: string): string {
	return name
		.trim()
		.split(/\s+/)
		.slice(0, 2)
		.map((part) => part[0]?.toUpperCase() ?? "")
		.join("");
}

function policyDescription(
	state: MaintenanceState,
	policy: AssignmentPolicy,
): string {
	const names = policy.memberIds.map((id) => memberName(state, id));
	if (policy.mode === "fixed") {
		return `Fixed: ${names[0] ?? "No owner"}${names.length > 1 ? ` · ${names.length - 1} backup${names.length > 2 ? "s" : ""}` : ""}`;
	}
	return `Rotates ${policy.rotationCycle === "week" ? "weekly" : "per task"} · ${names.join(", ") || "No one selected"}`;
}

function taskSchedule(task: MaintenanceState["tasks"][number]): string {
	if (task.weekdays.length === 0)
		return "Not scheduled · configure when it is due";
	const days = [...task.weekdays]
		.sort((a, b) => a - b)
		.map((day) => weekdayShort[day] ?? "?")
		.join(", ");
	const cadence =
		task.intervalWeeks === 1
			? "Every week"
			: `Every ${task.intervalWeeks} weeks`;
	return `${cadence} · ${days}${task.time ? ` at ${task.time}` : ""}`;
}

function newDefaultPolicy(
	state: MaintenanceState,
	anchorDate: string,
): AssignmentPolicy {
	return {
		mode: "rotation",
		memberIds: activeMembers(state).map((person) => person.id),
		rotationCycle: "week",
		anchorDate,
	};
}

function createPolicy(
	formData: PolicyFormData,
	existing: AssignmentPolicy | null | undefined,
	anchorDate: string,
): AssignmentPolicy {
	const mode = String(
		formData.get("policyMode") ?? "rotation",
	) as AssignmentPolicy["mode"];
	const memberIds =
		mode === "fixed"
			? [
					String(formData.get("primaryMemberId") ?? ""),
					...formData.getAll("backupMemberIds").map(String),
				].filter((id, index, ids) => id && ids.indexOf(id) === index)
			: formData.getAll("rotationMemberIds").map(String);
	if (memberIds.length === 0)
		throw new Error("Choose at least one eligible person for this assignment.");
	return {
		mode,
		memberIds,
		rotationCycle: String(
			formData.get("rotationCycle") ?? "week",
		) as AssignmentPolicy["rotationCycle"],
		anchorDate: existing?.anchorDate ?? anchorDate,
	};
}

function IconButton({
	label,
	onClick,
	icon,
	danger = false,
}: {
	label: string;
	onClick: () => void;
	icon: IconName;
	danger?: boolean;
}) {
	return (
		<button
			type="button"
			title={label}
			aria-label={label}
			onClick={onClick}
			className={`grid h-8 w-8 place-items-center rounded-lg border bg-white transition hover:bg-stone-50 ${danger ? "border-red-100 text-red-500 hover:border-red-200 hover:bg-red-50" : "border-stone-200 text-stone-500 hover:border-emerald-200 hover:text-emerald-700"}`}
		>
			<Icon name={icon} size={15} />
		</button>
	);
}

function SortableRoster({
	ids,
	team,
	onChange,
}: {
	ids: string[];
	team: MaintenanceState["team"];
	onChange: (ids: string[]) => void;
}) {
	if (ids.length === 0)
		return <p className="text-[11px] text-stone-400">No people selected.</p>;
	return (
		<ol className="grid gap-1">
			{ids.map((id, index) => {
				const person = team.find((candidate) => candidate.id === id);
				if (!person) return null;
				const move = (direction: number) => {
					const nextIndex = index + direction;
					if (nextIndex < 0 || nextIndex >= ids.length) return;
					const next = [...ids];
					const currentId = next[index];
					const adjacentId = next[nextIndex];
					if (currentId === undefined || adjacentId === undefined) return;
					[next[index], next[nextIndex]] = [adjacentId, currentId];
					onChange(next);
				};
				return (
					<li
						key={id}
						className="flex items-center justify-between rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-[11px] text-stone-600"
					>
						<span>
							{person.name}
							{person.active ? "" : " · inactive"}
						</span>
						<span className="flex gap-1">
							<button
								type="button"
								disabled={index === 0}
								onClick={() => move(-1)}
								aria-label={`Move ${person.name} up`}
								className="grid h-6 w-6 place-items-center rounded border border-stone-200 disabled:opacity-30"
							>
								↑
							</button>
							<button
								type="button"
								disabled={index === ids.length - 1}
								onClick={() => move(1)}
								aria-label={`Move ${person.name} down`}
								className="grid h-6 w-6 place-items-center rounded border border-stone-200 disabled:opacity-30"
							>
								↓
							</button>
						</span>
					</li>
				);
			})}
		</ol>
	);
}

function PolicyFields({
	state,
	policy,
}: {
	state: MaintenanceState;
	policy: AssignmentPolicy;
}) {
	const [mode, setMode] = useState<AssignmentPolicy["mode"]>(policy.mode);
	const [rotationOrder, setRotationOrder] = useState(
		policy.mode === "rotation" ? policy.memberIds : [],
	);
	const [primaryMemberId, setPrimaryMemberId] = useState(
		policy.mode === "fixed"
			? (policy.memberIds[0] ?? "")
			: (state.team.find((person) => person.active)?.id ?? ""),
	);
	const [backupOrder, setBackupOrder] = useState(
		policy.mode === "fixed" ? policy.memberIds.slice(1) : [],
	);
	const [rotationCycle, setRotationCycle] = useState(policy.rotationCycle);
	const people = state.team;
	const availableBackups = backupOrder.filter((id) => id !== primaryMemberId);

	return (
		<div
			className="grid gap-3 rounded-xl border border-stone-200 bg-stone-50 p-4"
			data-policy-panel
		>
			<div className="grid gap-1.5">
				<label className="text-xs font-semibold text-stone-600">
					Assignment type
				</label>
				<select
					className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
					name="policyMode"
					value={mode}
					onChange={(event) =>
						setMode(event.currentTarget.value as AssignmentPolicy["mode"])
					}
				>
					<option value="rotation">Rotate between people</option>
					<option value="fixed">Fixed owner with backups</option>
				</select>
			</div>
			<div hidden={mode !== "rotation"} className="grid gap-3">
				<div className="grid gap-2">
					<span className="text-xs font-semibold text-stone-600">
						Rotation roster
					</span>
					<div className="grid grid-cols-2 gap-2">
						{people.map((person) => {
							const selected = rotationOrder.includes(person.id);
							return (
								<label
									key={person.id}
									className={`flex min-h-8 items-center gap-2 text-xs ${person.active ? "text-stone-600" : "text-stone-400"}`}
								>
									<input
										type="checkbox"
										checked={selected}
										disabled={!person.active && !selected}
										onChange={(event) => {
											const checked = event.currentTarget.checked;
											setRotationOrder((current) =>
												checked
													? [...current, person.id]
													: current.filter((id) => id !== person.id),
											);
										}}
										className="accent-emerald-700"
									/>
									{person.name}
									{!person.active && " (inactive)"}
								</label>
							);
						})}
					</div>
					{!people.length && (
						<p className="text-xs text-stone-500">Add a team member first.</p>
					)}
				</div>
				<div className="grid gap-2">
					<span className="text-xs font-semibold text-stone-600">
						Rotation order{" "}
						<span className="font-normal text-stone-400">
							(move people with arrows)
						</span>
					</span>
					<SortableRoster
						ids={rotationOrder}
						team={people}
						onChange={setRotationOrder}
					/>
				</div>
				<div className="grid gap-1.5">
					<label className="text-xs font-semibold text-stone-600">
						Rotate assignments
					</label>
					<select
						name="rotationCycle"
						value={rotationCycle}
						onChange={(event) =>
							setRotationCycle(
								event.currentTarget.value as AssignmentPolicy["rotationCycle"],
							)
						}
						className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
					>
						<option value="week">Weekly — one owner per week</option>
						<option value="occurrence">Per task occurrence</option>
					</select>
				</div>
			</div>
			<div hidden={mode !== "fixed"} className="grid gap-3">
				<div className="grid gap-1.5">
					<label className="text-xs font-semibold text-stone-600">
						Primary owner
					</label>
					<select
						name="primaryMemberId"
						value={primaryMemberId}
						onChange={(event) => setPrimaryMemberId(event.currentTarget.value)}
						required={people.length > 0}
						className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
					>
						{people.map((person) => (
							<option value={person.id} key={person.id}>
								{person.name}
								{person.active ? "" : " (inactive)"}
							</option>
						))}
					</select>
				</div>
				<div className="grid gap-2">
					<span className="text-xs font-semibold text-stone-600">
						Backup owners{" "}
						<span className="font-normal text-stone-400">
							(used only when the primary is away)
						</span>
					</span>
					<div className="grid grid-cols-2 gap-2">
						{people
							.filter((person) => person.id !== primaryMemberId)
							.map((person) => {
								const selected = backupOrder.includes(person.id);
								return (
									<label
										key={person.id}
										className={`flex min-h-8 items-center gap-2 text-xs ${person.active ? "text-stone-600" : "text-stone-400"}`}
									>
										<input
											type="checkbox"
											checked={selected}
											disabled={!person.active && !selected}
											onChange={(event) => {
												const checked = event.currentTarget.checked;
												setBackupOrder((current) =>
													checked
														? [...current, person.id]
														: current.filter((id) => id !== person.id),
												);
											}}
											className="accent-emerald-700"
										/>
										{person.name}
										{!person.active && " (inactive)"}
									</label>
								);
							})}
					</div>
					<SortableRoster
						ids={availableBackups}
						team={people}
						onChange={(next) =>
							setBackupOrder(next.filter((id) => id !== primaryMemberId))
						}
					/>
				</div>
				<div className="grid gap-1.5">
					<label className="text-xs font-semibold text-stone-600">
						Rotation cycle
					</label>
					<select
						value={rotationCycle}
						onChange={(event) =>
							setRotationCycle(
								event.currentTarget.value as AssignmentPolicy["rotationCycle"],
							)
						}
						className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
					>
						<option value="week">Weekly</option>
						<option value="occurrence">Per task occurrence</option>
					</select>
				</div>
			</div>
			{rotationOrder.map((id) => (
				<input
					key={`rotation-${id}`}
					type="hidden"
					name="rotationMemberIds"
					value={id}
				/>
			))}
			{availableBackups.map((id) => (
				<input
					key={`backup-${id}`}
					type="hidden"
					name="backupMemberIds"
					value={id}
				/>
			))}
		</div>
	);
}

function TaskEditor({
	state,
	task,
	selectedWeek,
	saving,
	onCancel,
	onSave,
}: {
	state: MaintenanceState;
	task?: MaintenanceState["tasks"][number];
	selectedWeek: string;
	saving: boolean;
	onCancel: () => void;
	onSave: (task: MaintenanceState["tasks"][number]) => void;
}) {
	const [groupId, setGroupId] = useState(
		task?.groupId ?? state.groups[0]?.id ?? "",
	);
	const policy = task?.policy ?? newDefaultPolicy(state, selectedWeek);
	const selectedDays = task?.weekdays ?? [0, 1, 2, 3, 4];
	const [formError, setFormError] = useState("");

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setFormError("");
		try {
			const formData = new FormData(event.currentTarget);
			const currentGroup = String(formData.get("groupId") ?? "") || null;
			onSave({
				id: task?.id ?? idFor("task"),
				title: String(formData.get("title") ?? "").trim(),
				description: String(formData.get("description") ?? "").trim(),
				groupId: currentGroup,
				policy: currentGroup
					? null
					: createPolicy(formData, task?.policy, selectedWeek),
				weekdays: formData
					.getAll("weekdays")
					.map(Number)
					.sort((a, b) => a - b) as Weekday[],
				intervalWeeks: Number(formData.get("intervalWeeks")),
				startDate: String(formData.get("startDate") ?? ""),
				time: String(formData.get("time") ?? "") || null,
			});
		} catch (error) {
			setFormError(
				error instanceof Error
					? error.message
					: "Check the assignment settings.",
			);
		}
	}

	return (
		<Modal
			title={task ? "Edit task" : "Create a task"}
			eyebrow="Task configuration"
			description="Choose when it happens and where its assignment comes from."
			onClose={onCancel}
		>
			<form id="task-form" onSubmit={submit} className="grid gap-4">
				<Field label="Task name">
					<input
						name="title"
						required
						maxLength={160}
						defaultValue={task?.title ?? ""}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				<Field label="Notes, links or instructions">
					<textarea
						name="description"
						maxLength={1000}
						rows={3}
						defaultValue={task?.description ?? ""}
						className="rounded-lg border border-stone-200 px-3 py-2 text-sm"
					/>
				</Field>
				<Field
					label="Assignment group"
					hint="Tasks in a group share its assignment policy."
				>
					<select
						name="groupId"
						value={groupId}
						onChange={(event) => setGroupId(event.currentTarget.value)}
						className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
					>
						<option value="">Standalone · use this task's policy</option>
						{state.groups.map((group) => (
							<option key={group.id} value={group.id}>
								{group.name}
							</option>
						))}
					</select>
				</Field>
				<Field
					label="Scheduled weekdays"
					hint="Leave all days unchecked to keep the task unscheduled for now."
				>
					<div className="flex flex-wrap gap-1.5">
						{weekdayNames.map((day, index) => (
							<label key={day} className="cursor-pointer">
								<input
									className="peer sr-only"
									type="checkbox"
									name="weekdays"
									value={index}
									defaultChecked={selectedDays.includes(index as Weekday)}
								/>
								<span className="grid h-9 min-w-12 place-items-center rounded-lg border border-stone-200 bg-white px-2 text-xs font-medium text-stone-500 peer-checked:border-emerald-300 peer-checked:bg-emerald-50 peer-checked:text-emerald-800 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-emerald-600">
									{day.slice(0, 3)}
								</span>
							</label>
						))}
					</div>
				</Field>
				<div className="grid grid-cols-3 gap-3">
					<Field label="Repeat every (weeks)">
						<input
							name="intervalWeeks"
							type="number"
							min={1}
							max={52}
							required
							defaultValue={task?.intervalWeeks ?? 1}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
					<Field label="Schedule starts">
						<input
							name="startDate"
							type="date"
							required
							defaultValue={task?.startDate ?? selectedWeek}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
					<Field label="Due time (optional)">
						<input
							name="time"
							type="time"
							defaultValue={task?.time ?? ""}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
				</div>
				<p className="-mt-2 text-[11px] leading-5 text-stone-400">
					With a due time, only people whose working hours include it are
					assigned.
				</p>
				{!groupId && (
					<Field label="Assignment policy">
						<PolicyFields
							key={`task-policy-${task?.id ?? "new"}`}
							state={state}
							policy={policy}
						/>
					</Field>
				)}
				{formError && (
					<p
						role="alert"
						className="mb-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
					>
						{formError}
					</p>
				)}
				<div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
					<button
						type="button"
						onClick={onCancel}
						className="rounded-lg border border-stone-200 px-4 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-50"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={saving}
						className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
					>
						Save task
					</button>
				</div>
			</form>
		</Modal>
	);
}

function GroupEditor({
	state,
	group,
	selectedWeek,
	saving,
	onCancel,
	onSave,
}: {
	state: MaintenanceState;
	group?: MaintenanceState["groups"][number];
	selectedWeek: string;
	saving: boolean;
	onCancel: () => void;
	onSave: (group: MaintenanceState["groups"][number]) => void;
}) {
	const policy = group?.policy ?? newDefaultPolicy(state, selectedWeek);
	const [formError, setFormError] = useState("");
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setFormError("");
		try {
			const formData = new FormData(event.currentTarget);
			onSave({
				id: group?.id ?? idFor("group"),
				name: String(formData.get("name") ?? "").trim(),
				policy: createPolicy(formData, group?.policy, selectedWeek),
			});
		} catch (error) {
			setFormError(
				error instanceof Error
					? error.message
					: "Check the assignment settings.",
			);
		}
	}
	return (
		<Modal
			title={group ? "Edit group" : "Create a task group"}
			eyebrow="Shared responsibility"
			description="Every task in this group uses the same owner rule."
			onClose={onCancel}
		>
			<form id="group-form" onSubmit={submit} className="grid gap-4">
				<Field label="Group name">
					<input
						name="name"
						required
						maxLength={100}
						defaultValue={group?.name ?? ""}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				<Field label="Assignment policy">
					<PolicyFields
						key={`group-policy-${group?.id ?? "new"}`}
						state={state}
						policy={policy}
					/>
				</Field>
				{formError && (
					<p
						role="alert"
						className="mb-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800"
					>
						{formError}
					</p>
				)}
				<div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
					<button
						type="button"
						onClick={onCancel}
						className="rounded-lg border border-stone-200 px-4 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-50"
					>
						Cancel
					</button>
					<button
						type="submit"
						disabled={saving}
						className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
					>
						Save group
					</button>
				</div>
			</form>
		</Modal>
	);
}

function TeamEditor({
	state,
	team,
	saving,
	onCancel,
	onSave,
}: {
	state: MaintenanceState;
	team?: MaintenanceState["teams"][number];
	saving: boolean;
	onCancel: () => void;
	onSave: (team: MaintenanceState["teams"][number]) => void;
}) {
	// Keep inactive people who are already in the team so saving doesn't drop them silently.
	const candidates = state.team.filter(
		(person) => person.active || team?.memberIds.includes(person.id),
	);
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const formData = new FormData(event.currentTarget);
		const selected = new Set(formData.getAll("memberIds").map(String));
		onSave({
			id: team?.id ?? idFor("team"),
			name: String(formData.get("name") ?? "").trim(),
			shareAbsences: formData.get("shareAbsences") === "on",
			memberIds: state.team
				.map((person) => person.id)
				.filter((id) => selected.has(id)),
		});
	}
	return (
		<Modal
			title={team ? "Edit team" : "Create a team"}
			eyebrow="Calendar sharing"
			description="When sharing is on, team members see each other's absences in their calendar subscription."
			onClose={onCancel}
		>
			<form onSubmit={submit} className="grid gap-4">
				<Field label="Team name">
					<input
						name="name"
						required
						maxLength={100}
						defaultValue={team?.name ?? ""}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				<fieldset className="grid gap-1.5">
					<legend className="mb-1.5 text-xs font-semibold text-stone-600">
						Members
					</legend>
					{candidates.length ? (
						<div className="grid max-h-64 gap-1 overflow-y-auto rounded-lg border border-stone-200 p-2 sm:grid-cols-2">
							{candidates.map((person) => (
								<label
									key={person.id}
									className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-stone-50"
								>
									<input
										type="checkbox"
										name="memberIds"
										value={person.id}
										defaultChecked={team?.memberIds.includes(person.id)}
									/>
									{person.name}
									{!person.active && (
										<span className="text-[10px] text-stone-400">inactive</span>
									)}
								</label>
							))}
						</div>
					) : (
						<EmptyState>Add team members first.</EmptyState>
					)}
				</fieldset>
				<label className="flex items-start gap-2 text-sm text-slate-700">
					<input
						type="checkbox"
						name="shareAbsences"
						defaultChecked={team?.shareAbsences ?? true}
						className="mt-1"
					/>
					<span>
						Members can see each other's absences in their calendar
						<span className="block text-[11px] text-stone-400">
							Only the absence type is shared; notes stay private.
						</span>
					</span>
				</label>
				<div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
					<Button onClick={onCancel}>Cancel</Button>
					<Button primary type="submit" disabled={saving}>
						Save team
					</Button>
				</div>
			</form>
		</Modal>
	);
}

function TeamRow({
	state,
	team,
	onEdit,
	onDelete,
}: {
	state: MaintenanceState;
	team: MaintenanceState["teams"][number];
	onEdit?: () => void;
	onDelete?: () => void;
}) {
	return (
		<div className="flex items-start justify-between gap-3 rounded-lg border border-stone-200 px-3 py-3">
			<div className="min-w-0">
				<div className="flex flex-wrap items-center gap-2">
					<h3 className="text-sm font-bold text-slate-800">{team.name}</h3>
					<span
						className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${team.shareAbsences ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-500"}`}
					>
						{team.shareAbsences ? "Absences shared" : "Absences private"}
					</span>
				</div>
				<p className="mb-0 mt-1 text-xs text-stone-500">
					{team.memberIds.length
						? team.memberIds.map((id) => memberName(state, id)).join(", ")
						: "No members"}
				</p>
			</div>
			<div className="flex shrink-0 gap-1">
				{onEdit && (
					<IconButton
						icon="edit"
						label={`Edit ${team.name}`}
						onClick={onEdit}
					/>
				)}
				{onDelete && (
					<IconButton
						icon="trash"
						danger
						label={`Delete ${team.name}`}
						onClick={onDelete}
					/>
				)}
			</div>
		</div>
	);
}

function CalendarLinkPanel({
	orgId,
	onError,
	onNotice,
}: {
	orgId: string;
	onError: (message: string) => void;
	onNotice: (message: string) => void;
}) {
	const queryClient = useQueryClient();
	const linkQuery = useQuery({
		queryKey: ["calendar-link", orgId],
		queryFn: () => fetchCalendarLink(orgId),
		staleTime: Number.POSITIVE_INFINITY,
	});
	const rotate = useMutation({
		mutationFn: () => rotateCalendarLink(orgId),
		onSuccess: (result) => {
			queryClient.setQueryData(["calendar-link", orgId], result);
			onNotice("New calendar link created. The old link no longer works.");
		},
		onError: (error) =>
			onError(
				error instanceof Error ? error.message : "Could not reset the link.",
			),
	});
	const url = linkQuery.data?.url;
	return (
		<Panel
			title="My calendar"
			subtitle="Subscribe in Outlook, Google or Apple Calendar to see your maintenance tasks, your absences, and the absences of people in your teams that share them."
		>
			{linkQuery.isError ? (
				<EmptyState>The calendar link could not be loaded.</EmptyState>
			) : (
				<div className="grid gap-3">
					<input
						readOnly
						aria-label="Calendar subscription URL"
						value={url ?? "Loading…"}
						onFocus={(event) => event.currentTarget.select()}
						className="h-10 min-w-0 rounded-lg border border-stone-200 bg-stone-50 px-3 font-mono text-xs text-stone-700"
					/>
					<div className="flex flex-wrap justify-end gap-2">
						<Button
							disabled={!url || rotate.isPending}
							onClick={() => {
								if (
									!window.confirm(
										"Create a new link? Calendars subscribed to the current link will stop updating.",
									)
								)
									return;
								rotate.mutate();
							}}
						>
							Reset link
						</Button>
						<Button
							primary
							disabled={!url}
							onClick={() => {
								if (!url) return;
								navigator.clipboard.writeText(url).then(
									() => onNotice("Calendar link copied."),
									() => onError("Copy failed; select the link and copy it."),
								);
							}}
						>
							Copy link
						</Button>
					</div>
					<p className="mb-0 text-[11px] leading-5 text-stone-400">
						Keep this link private: anyone who has it can read your calendar. It
						covers the past 4 weeks and the next 26 weeks.
					</p>
				</div>
			)}
		</Panel>
	);
}

/** Header menu for switching between the user's organizations. */
function OrganizationSwitcher({
	current,
	organizations,
}: {
	current: string;
	organizations: OrganizationSummary[];
}) {
	const navigate = useNavigate();
	return (
		<label className="mr-auto flex items-center gap-2 text-xs text-stone-500">
			<span className="font-semibold uppercase tracking-[.12em] text-[10px]">
				Organization
			</span>
			<select
				aria-label="Switch organization"
				value={current}
				onChange={(event) => {
					const value = event.currentTarget.value;
					if (value === "__choose")
						void navigate({ to: "/", search: { choose: true } });
					else void navigate({ to: "/o/$orgId", params: { orgId: value } });
				}}
				className="h-9 max-w-[260px] rounded-lg border border-stone-200 bg-white px-2.5 text-sm font-semibold text-slate-700"
			>
				{organizations.map((organization) => (
					<option key={organization.id} value={organization.id}>
						{organization.name}
					</option>
				))}
				<option value="__choose">All organizations / new…</option>
			</select>
		</label>
	);
}

/** Organization name, ownership and deletion; shown to owners and admins. */
function OrganizationPanel({
	state,
	viewer,
	saving,
	onRename,
	onTransfer,
	onDelete,
}: {
	state: MaintenanceState;
	viewer: Viewer;
	saving: boolean;
	onRename: (name: string) => void;
	onTransfer: (member: MaintenanceState["team"][number]) => void;
	onDelete: () => void;
}) {
	const isOwner = viewer.role === "owner";
	const candidates = state.team.filter(
		(person) =>
			person.active && person.accountLinked && person.role !== "owner",
	);
	const owner = state.team.find((person) => person.role === "owner");
	return (
		<Panel
			title="Organization"
			subtitle={`Owned by ${owner?.name ?? "nobody yet"}. Owners and administrators configure the plan; the owner can hand over ownership or delete the organization.`}
		>
			<form
				className="flex gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					const name = String(
						new FormData(event.currentTarget).get("name") ?? "",
					).trim();
					if (name && name !== viewer.organizationName) onRename(name);
				}}
			>
				<input
					name="name"
					required
					maxLength={100}
					aria-label="Organization name"
					defaultValue={viewer.organizationName}
					key={viewer.organizationName}
					className="h-10 min-w-0 flex-1 rounded-lg border border-stone-200 px-3 text-sm"
				/>
				<Button type="submit" disabled={saving}>
					Rename
				</Button>
			</form>
			{isOwner && (
				<>
					<form
						className="mt-4 flex gap-2 border-t border-stone-100 pt-4"
						onSubmit={(event) => {
							event.preventDefault();
							const memberId = String(
								new FormData(event.currentTarget).get("memberId") ?? "",
							);
							const member = candidates.find(
								(candidate) => candidate.id === memberId,
							);
							if (member) onTransfer(member);
						}}
					>
						<select
							name="memberId"
							aria-label="New owner"
							required
							disabled={!candidates.length}
							className="h-10 min-w-0 flex-1 rounded-lg border border-stone-200 bg-white px-3 text-sm"
						>
							{candidates.length ? (
								candidates.map((person) => (
									<option key={person.id} value={person.id}>
										{person.name}
									</option>
								))
							) : (
								<option value="">
									No other active member has signed in yet
								</option>
							)}
						</select>
						<Button type="submit" disabled={saving || !candidates.length}>
							Transfer ownership
						</Button>
					</form>
					<div className="mt-4 flex items-center justify-between gap-3 border-t border-stone-100 pt-4">
						<p className="m-0 text-[11px] leading-5 text-stone-500">
							Deleting removes every task, group, team, schedule and absence in
							this organization.
						</p>
						<button
							type="button"
							onClick={onDelete}
							className="whitespace-nowrap rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
						>
							Delete organization
						</button>
					</div>
				</>
			)}
		</Panel>
	);
}

function Field({
	children,
	label,
	hint,
}: {
	children: ReactNode;
	label: string;
	hint?: string;
}) {
	return (
		<label className="grid gap-1.5 text-xs font-semibold text-stone-600">
			<span>{label}</span>
			{children}
			{hint && (
				<span className="text-[11px] font-normal leading-5 text-stone-400">
					{hint}
				</span>
			)}
		</label>
	);
}

function Modal({
	children,
	title,
	eyebrow,
	description,
	onClose,
	wide = false,
}: {
	children: ReactNode;
	title: string;
	eyebrow: string;
	description: string;
	onClose: () => void;
	wide?: boolean;
}) {
	useEffect(() => {
		const listener = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		window.addEventListener("keydown", listener);
		return () => window.removeEventListener("keydown", listener);
	}, [onClose]);

	return (
		<div
			role="presentation"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-[2px]"
		>
			<section
				role="dialog"
				aria-modal="true"
				aria-labelledby="dialog-title"
				className={`max-h-[90vh] w-full ${wide ? "max-w-3xl" : "max-w-xl"} overflow-y-auto rounded-2xl border border-stone-200 bg-white shadow-2xl`}
			>
				<header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-stone-100 bg-white px-5 py-4">
					<div>
						<div className="text-[10px] font-bold uppercase tracking-[.12em] text-emerald-700">
							{eyebrow}
						</div>
						<h2
							id="dialog-title"
							className="mt-1 text-lg font-bold tracking-tight text-slate-800"
						>
							{title}
						</h2>
						<p className="mt-1 text-xs leading-5 text-stone-500">
							{description}
						</p>
					</div>
					<button
						type="button"
						onClick={onClose}
						aria-label="Close dialog"
						className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-stone-200 text-stone-500 hover:bg-stone-50"
					>
						<Icon name="close" size={15} />
					</button>
				</header>
				<div className="p-5">{children}</div>
			</section>
		</div>
	);
}

function MaintenanceApp({
	initialState,
	initialWeek,
	initialToday,
	viewer,
	organizations,
}: AppProps) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const orgId = viewer.organizationId;
	const stateKey = ["maintenance-state", orgId];
	const stateQuery = useQuery({
		queryKey: stateKey,
		queryFn: () => fetchMaintenanceState(orgId),
		initialData: initialState,
		refetchInterval: 30_000,
	});
	const state = stateQuery.data;
	const [view, setView] = useState<View>("plan");
	const [selectedWeek, setSelectedWeek] = useState(initialWeek);
	const [planMemberFilter, setPlanMemberFilter] = useState(viewer.teamMemberId);
	const [dialog, setDialog] = useState<DialogState>(null);
	const [saving, setSaving] = useState(false);
	const [toast, setToast] = useState<{
		message: string;
		error?: boolean;
	} | null>(null);
	const saveMutation = useMutation({
		mutationFn: (next: MaintenanceState) => putMaintenanceState(orgId, next),
	});

	useEffect(() => {
		if (!toast) return;
		const timer = window.setTimeout(() => setToast(null), 4_000);
		return () => window.clearTimeout(timer);
	}, [toast]);

	const currentPlan = useMemo(
		() => buildPlan(state, selectedWeek, 1),
		[state, selectedWeek],
	);
	const visiblePlan = useMemo(
		() =>
			planMemberFilter === "__all"
				? currentPlan
				: currentPlan.filter(
						(item) =>
							item.assignedMemberId === planMemberFilter ||
							(!item.assignedMemberId &&
								item.plannedMemberId === planMemberFilter),
					),
		[currentPlan, planMemberFilter],
	);
	const horizonStart = getMondayISO(initialToday);
	const horizonEnd = addDaysISO(horizonStart, 12 * 7 - 1);
	const members = activeMembers(state);
	const horizonPlan = useMemo(
		() => buildPlan(state, horizonStart, 12),
		[state, horizonStart],
	);

	async function save(next: MaintenanceState, message: string): Promise<void> {
		next.revision = state.revision;
		await run(() => saveMutation.mutateAsync(next), message);
	}

	/** Runs a state-changing request; resolves true when the change was saved. */
	async function run(
		request: () => Promise<{ conflict: boolean; state: MaintenanceState }>,
		message: string,
	): Promise<boolean> {
		setSaving(true);
		try {
			const result = await request();
			if (result.conflict) {
				queryClient.setQueryData(stateKey, result.state);
				setDialog(null);
				setToast({
					message:
						"Another planner changed the schedule. It has been refreshed; please apply your change again.",
					error: true,
				});
				return false;
			}
			queryClient.setQueryData(stateKey, result.state);
			setDialog(null);
			setToast({ message });
			return true;
		} catch (error) {
			setToast({
				message:
					error instanceof Error
						? error.message
						: "The change could not be saved.",
				error: true,
			});
			return false;
		} finally {
			setSaving(false);
		}
	}

	/** Role and ownership changes can change the viewer's own role, so reload both. */
	async function runMembershipChange(
		request: () => Promise<{ state: MaintenanceState }>,
		message: string,
	): Promise<void> {
		const saved = await run(
			async () => ({ conflict: false, state: (await request()).state }),
			message,
		);
		if (saved) {
			await queryClient.invalidateQueries({
				queryKey: ["organization", orgId],
			});
			await queryClient.invalidateQueries({ queryKey: ["session"] });
		}
	}

	function canEditSchedule(memberId: string): boolean {
		return viewer.isAdmin || viewer.teamMemberId === memberId;
	}

	/** Asks before saving a holiday that takes someone over their yearly limit. */
	function confirmVacationLimit(absence: Absence): boolean {
		if (absence.type !== "vacation") return true;
		const person = state.team.find(
			(candidate) => candidate.id === absence.memberId,
		);
		if (!person || person.vacationDays === null) return true;
		const draft = {
			team: state.team,
			absences: [
				...state.absences.filter((candidate) => candidate.id !== absence.id),
				absence,
			],
		};
		const firstYear = Number(absence.startDate.slice(0, 4));
		const lastYear = Number(absence.endDate.slice(0, 4));
		for (let year = firstYear; year <= lastYear; year += 1) {
			const before = vacationDaysUsed(state, person.id, year);
			const after = vacationDaysUsed(draft, person.id, year);
			if (after > person.vacationDays && after > before)
				return window.confirm(
					`This brings ${person.name} to ${formatAmount(after)} of ${formatAmount(person.vacationDays)} holiday days in ${year}. Save anyway?`,
				);
		}
		return true;
	}

	function canManageAbsence(absence: Absence): boolean {
		return viewer.isAdmin || viewer.teamMemberId === absence.memberId;
	}

	function saveTask(task: MaintenanceState["tasks"][number]) {
		const draft = structuredClone(state);
		const index = draft.tasks.findIndex((item) => item.id === task.id);
		if (index >= 0) draft.tasks[index] = task;
		else draft.tasks.push(task);
		void save(draft, index >= 0 ? "Task updated." : "Task created.");
	}

	function saveGroup(group: MaintenanceState["groups"][number]) {
		const draft = structuredClone(state);
		const index = draft.groups.findIndex((item) => item.id === group.id);
		if (index >= 0) draft.groups[index] = group;
		else draft.groups.push(group);
		void save(draft, index >= 0 ? "Group updated." : "Group created.");
	}

	function saveTeam(team: MaintenanceState["teams"][number]) {
		const draft = structuredClone(state);
		const index = draft.teams.findIndex((item) => item.id === team.id);
		if (index >= 0) draft.teams[index] = team;
		else draft.teams.push(team);
		void save(draft, index >= 0 ? "Team updated." : "Team created.");
	}

	function deleteTeam(team: MaintenanceState["teams"][number]) {
		if (!viewer.isAdmin) return;
		if (!window.confirm(`Delete the team “${team.name}”?`)) return;
		const draft = structuredClone(state);
		draft.teams = draft.teams.filter((candidate) => candidate.id !== team.id);
		void save(draft, "Team deleted.");
	}

	async function deleteCurrentOrganization() {
		if (
			window.prompt(
				`This permanently deletes ${viewer.organizationName} with all its tasks, groups, teams, schedules and absences. Type the organization name to confirm.`,
			) !== viewer.organizationName
		)
			return;
		try {
			await deleteOrganization(orgId);
			queryClient.removeQueries({ queryKey: ["organization", orgId] });
			queryClient.removeQueries({ queryKey: stateKey });
			await queryClient.invalidateQueries({ queryKey: ["session"] });
			await navigate({ to: "/", search: { choose: true } });
		} catch (error) {
			setToast({
				message:
					error instanceof Error
						? error.message
						: "The organization could not be deleted.",
				error: true,
			});
		}
	}

	function changeWeek(days: number) {
		setSelectedWeek((week) => addDaysISO(week, days));
	}

	function renderPage(): ReactNode {
		if (view === "tasks") {
			const grouped = new Map<string, MaintenanceState["tasks"]>();
			for (const group of state.groups)
				grouped.set(
					group.id,
					state.tasks.filter((task) => task.groupId === group.id),
				);
			const standalone = state.tasks.filter((task) => !task.groupId);
			return (
				<>
					<PageHeading
						eyebrow="Configuration · Recurring work"
						title="Tasks & groups"
						subtitle="Set a schedule and decide whether each task has its own owner or shares a group's rotation."
					>
						{viewer?.isAdmin && (
							<Button onClick={() => setDialog({ kind: "group" })}>
								<Icon name="plus" size={15} />
								New group
							</Button>
						)}
						{viewer?.isAdmin && (
							<Button primary onClick={() => setDialog({ kind: "task" })}>
								<Icon name="plus" size={15} />
								New task
							</Button>
						)}
					</PageHeading>
					{state.groups.length ? (
						<div className="grid gap-4 xl:grid-cols-2">
							{state.groups.map((group) => (
								<GroupCard
									key={group.id}
									state={state}
									group={group}
									tasks={grouped.get(group.id) ?? []}
									edit={() =>
										viewer?.isAdmin &&
										setDialog({ kind: "group", id: group.id })
									}
									deleteGroup={() => {
										if (!viewer?.isAdmin) return;
										if (
											!window.confirm(
												`Delete “${group.name}”? Its tasks will keep this group's assignment policy as standalone tasks.`,
											)
										)
											return;
										const draft = structuredClone(state);
										for (const task of draft.tasks)
											if (task.groupId === group.id) {
												task.groupId = null;
												task.policy = structuredClone(group.policy);
											}
										draft.groups = draft.groups.filter(
											(candidate) => candidate.id !== group.id,
										);
										void save(
											draft,
											"Group deleted; its tasks kept the existing assignment policy.",
										);
									}}
									editTask={(id) =>
										viewer?.isAdmin && setDialog({ kind: "task", id })
									}
									deleteTask={(task) => viewer.isAdmin && deleteTask(task)}
								/>
							))}
						</div>
					) : (
						<EmptyState>
							Create a group to share responsibility, or add a standalone task
							with its own assignment rule.
						</EmptyState>
					)}
					{standalone.length > 0 && (
						<section className="mt-8">
							<SectionHeading
								title="Standalone tasks"
								subtitle="These tasks use their own assignment policies."
							/>
							<div className="grid gap-3 md:grid-cols-2">
								{standalone.map((task) => (
									<StandaloneTask
										key={task.id}
										state={state}
										task={task}
										edit={() =>
											viewer?.isAdmin &&
											setDialog({ kind: "task", id: task.id })
										}
										remove={() => viewer?.isAdmin && deleteTask(task)}
									/>
								))}
							</div>
						</section>
					)}
					<p className="mt-5 text-xs leading-5 text-stone-500">
						Absence coverage is temporary and never advances the next scheduled
						rotation.
					</p>
				</>
			);
		}

		if (view === "team") {
			const sortedAbsences = [...state.absences].sort(
				(left, right) =>
					left.startDate.localeCompare(right.startDate) ||
					left.endDate.localeCompare(right.endDate),
			);
			return (
				<>
					<PageHeading
						eyebrow="People · Availability"
						title="Team & absences"
						subtitle="Set who's available, when they work, add time away, and see the effect on the plan ahead."
					/>
					<div className="team-columns grid grid-cols-[minmax(0,1.05fr)_minmax(340px,.95fr)] items-start gap-4">
						<Panel
							title="Team members"
							subtitle="Working schedules decide who can take a task on a given day and time. Inactive people are excluded from rotations and automatic cover."
						>
							<div className="grid gap-2">
								{state.team.map((person) => (
									<MemberRow
										key={person.id}
										person={person}
										today={initialToday}
										vacationUsed={vacationDaysUsed(
											state,
											person.id,
											Number(initialToday.slice(0, 4)),
										)}
										readOnly={!viewer.isAdmin}
										onChangeRole={
											viewer.isAdmin && person.role !== "owner"
												? (role) =>
														void runMembershipChange(
															() => setMemberRole(orgId, person.id, role),
															`${person.name} is now ${role === "admin" ? "an administrator" : "a team member"}.`,
														)
												: undefined
										}
										onEditSchedule={
											canEditSchedule(person.id)
												? () => setDialog({ kind: "schedule", id: person.id })
												: undefined
										}
										onUnlink={
											viewer.isAdmin && person.role !== "owner"
												? () => {
														if (
															!window.confirm(
																`Unlink the account for ${person.name}?`,
															)
														)
															return;
														void run(
															() =>
																sendChange(
																	orgPath(
																		orgId,
																		`/team/${encodeURIComponent(person.id)}/unlink`,
																	),
																	"POST",
																),
															"Account unlinked.",
														);
													}
												: undefined
										}
										onSave={(details) => {
											if (!viewer.isAdmin) return;
											const draft = structuredClone(state);
											const target = draft.team.find(
												(candidate) => candidate.id === person.id,
											);
											if (!target) return;
											target.name = details.name;
											target.email = details.email || null;
											target.active = details.active;
											target.weeklyHours = details.weeklyHours;
											target.vacationDays = details.vacationDays;
											void save(draft, "Team member updated.");
										}}
									/>
								))}
							</div>
							{viewer.isAdmin && (
								<form
									className="mt-4 flex gap-2 border-t border-stone-100 pt-4"
									onSubmit={(event) => {
										event.preventDefault();
										const form = event.currentTarget;
										const data = new FormData(form);
										const name = data.get("name")?.toString().trim() ?? "";
										if (!name) return;
										const draft = structuredClone(state);
										draft.team.push({
											id: idFor("member"),
											name,
											email: String(data.get("email") ?? "").trim() || null,
											accountLinked: false,
											role: "member",
											active: true,
											schedule: weeklySchedule(),
											weeklyHours: null,
											vacationDays: null,
										});
										void save(
											draft,
											`${name} added to the team with a Mon–Fri schedule.`,
										);
										form.reset();
									}}
								>
									<input
										name="name"
										required
										maxLength={80}
										placeholder="Add a team member"
										className="h-10 min-w-0 flex-1 rounded-lg border border-stone-200 px-3 text-sm"
									/>
									<input
										name="email"
										type="email"
										placeholder="Email for account link"
										className="h-10 min-w-0 flex-1 rounded-lg border border-stone-200 px-3 text-sm"
									/>
									<Button primary type="submit">
										<Icon name="plus" size={14} />
										Add
									</Button>
								</form>
							)}
						</Panel>
						<Panel
							title="Absences"
							subtitle="Holidays, sick days, military service and other time away. Only task occurrences inside the absence dates are reassigned."
						>
							{members.length ? (
								<form
									className="absence-form grid grid-cols-2 gap-3"
									onSubmit={(event) => {
										event.preventDefault();
										const form = event.currentTarget;
										const absence = readAbsenceForm(
											new FormData(form),
											idFor("absence"),
											viewer,
										);
										if (typeof absence === "string") {
											setToast({ message: absence, error: true });
											return;
										}
										if (!confirmVacationLimit(absence)) return;
										void run(
											() =>
												sendChange(
													orgPath(orgId, "/absences"),
													"POST",
													absence,
												),
											"Absence added.",
										).then((saved) => saved && form.reset());
									}}
								>
									<AbsenceFields
										members={members}
										viewer={viewer}
										today={initialToday}
									/>
									<div className="full-on-mobile col-span-2 flex justify-end">
										<Button primary type="submit">
											<Icon name="plus" size={14} />
											Add absence
										</Button>
									</div>
								</form>
							) : (
								<EmptyState>
									Add an active team member before recording an absence.
								</EmptyState>
							)}
							<div className="mt-4 grid gap-2">
								{sortedAbsences.length ? (
									sortedAbsences.map((absence) => (
										<AbsenceRow
											key={absence.id}
											state={state}
											absence={absence}
											today={initialToday}
											plan={horizonPlan}
											onEdit={
												canManageAbsence(absence)
													? () => setDialog({ kind: "absence", id: absence.id })
													: undefined
											}
											onDelete={
												canManageAbsence(absence)
													? () =>
															void run(
																() =>
																	sendChange(
																		orgPath(
																			orgId,
																			`/absences/${encodeURIComponent(absence.id)}`,
																		),
																		"DELETE",
																	),
																"Absence removed; only affected dates were recalculated.",
															)
													: undefined
											}
										/>
									))
								) : (
									<EmptyState>No absences have been recorded.</EmptyState>
								)}
							</div>
						</Panel>
					</div>
					<div className="team-columns mt-4 grid grid-cols-[minmax(0,1.05fr)_minmax(340px,.95fr)] items-start gap-4">
						<Panel
							title="Teams"
							subtitle="Teams decide whose absences appear in each person's calendar subscription. A person can belong to several teams."
						>
							{viewer.isAdmin && (
								<div className="mb-3 flex justify-end">
									<Button primary onClick={() => setDialog({ kind: "team" })}>
										<Icon name="plus" size={14} />
										New team
									</Button>
								</div>
							)}
							{state.teams.length ? (
								<div className="grid gap-2">
									{state.teams.map((team) => (
										<TeamRow
											key={team.id}
											state={state}
											team={team}
											onEdit={
												viewer.isAdmin
													? () => setDialog({ kind: "team", id: team.id })
													: undefined
											}
											onDelete={
												viewer.isAdmin ? () => deleteTeam(team) : undefined
											}
										/>
									))}
								</div>
							) : (
								<EmptyState>
									No teams yet.
									{viewer.isAdmin
										? " Create one to share absences between its members' calendars."
										: ""}
								</EmptyState>
							)}
						</Panel>
						<div className="grid gap-4">
							<CalendarLinkPanel
								orgId={orgId}
								onError={(message) => setToast({ message, error: true })}
								onNotice={(message) => setToast({ message })}
							/>
							{viewer.isAdmin && (
								<OrganizationPanel
									state={state}
									viewer={viewer}
									saving={saving}
									onRename={(name) =>
										void runMembershipChange(async () => {
											await renameOrganization(orgId, name);
											return { state };
										}, "Organization renamed.")
									}
									onTransfer={(member) => {
										if (
											!window.confirm(
												`Make ${member.name} the owner of ${viewer.organizationName}? You will stay on as an administrator.`,
											)
										)
											return;
										void runMembershipChange(
											() => transferOwnership(orgId, member.id),
											`${member.name} now owns the organization.`,
										);
									}}
									onDelete={() => void deleteCurrentOrganization()}
								/>
							)}
						</div>
					</div>
				</>
			);
		}

		const assignedMembers = new Set(
			visiblePlan.map((item) => item.assignedMemberId).filter(Boolean),
		);
		const coverageCount = visiblePlan.filter(
			(item) =>
				item.assignmentSource === "absence" ||
				item.assignmentSource === "non-working",
		).length;
		const uncoveredCount = visiblePlan.filter(
			(item) => item.assignmentSource === "uncovered",
		).length;
		const weekOptions = Array.from({ length: 12 }, (_, index) =>
			addDaysISO(horizonStart, index * 7),
		);
		if (!weekOptions.includes(selectedWeek)) weekOptions.push(selectedWeek);
		weekOptions.sort();
		const weekLabel =
			selectedWeek === getMondayISO(initialToday)
				? "This week"
				: dateRange(selectedWeek, addDaysISO(selectedWeek, 6));
		const weekdays = Array.from({ length: 5 }, (_, index) =>
			addDaysISO(selectedWeek, index),
		);
		const weekend = [addDaysISO(selectedWeek, 5), addDaysISO(selectedWeek, 6)];
		const hasWeekendTasks = weekend.some((date) =>
			visiblePlan.some((item) => item.date === date),
		);
		return (
			<>
				<PageHeading
					eyebrow="Operations · Schedule"
					title="Maintenance plan"
					subtitle="See who's in charge of each task and what changes when someone is away."
				>
					<div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs text-stone-500">
						<Icon name="repeat" size={15} />
						<span>
							12-week plan · through{" "}
							{formatDate(horizonEnd, {
								month: "short",
								day: "numeric",
								year: "numeric",
							})}
						</span>
					</div>
				</PageHeading>
				<div className="week-toolbar mb-4 flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3.5">
					<div className="flex items-center gap-2">
						<IconButton
							label="Previous week"
							icon="left"
							onClick={() => changeWeek(-7)}
						/>
						<div className="min-w-44 text-center">
							<strong className="block text-sm font-bold text-slate-700">
								{weekLabel}
							</strong>
							<span className="mt-1 block text-[11px] text-stone-400">
								{dateRange(selectedWeek, addDaysISO(selectedWeek, 6))}
							</span>
						</div>
						<IconButton
							label="Next week"
							icon="right"
							onClick={() => changeWeek(7)}
						/>
						{selectedWeek !== getMondayISO(initialToday) && (
							<button
								type="button"
								onClick={() => setSelectedWeek(getMondayISO(initialToday))}
								className="rounded-lg border border-stone-200 px-3 py-2 text-xs font-semibold text-stone-600 hover:bg-stone-50"
							>
								Today
							</button>
						)}
					</div>
					<label className="flex items-center gap-2 text-xs text-stone-500">
						<span>Show plan for</span>
						<select
							aria-label="Show plan for"
							value={planMemberFilter}
							onChange={(event) =>
								setPlanMemberFilter(event.currentTarget.value)
							}
							className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs"
						>
							<option value="__all">Everyone</option>
							{members.map((person) => (
								<option key={person.id} value={person.id}>
									{person.id === viewer.teamMemberId ? "Me" : person.name}
								</option>
							))}
						</select>
					</label>
					<label className="flex items-center gap-2 text-xs text-stone-500">
						<span>Jump to</span>
						<select
							aria-label="Choose a week"
							value={selectedWeek}
							onChange={(event) => setSelectedWeek(event.currentTarget.value)}
							className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-xs"
						>
							{weekOptions.map((week) => (
								<option key={week} value={week}>
									Week of {formatDate(week, { month: "short", day: "numeric" })}
								</option>
							))}
						</select>
					</label>
				</div>
				<div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
					<Stat
						icon="tasks"
						number={visiblePlan.length}
						label="scheduled tasks this week"
						tone="green"
					/>
					<Stat
						icon="users"
						number={assignedMembers.size}
						label="people on the plan"
						tone="blue"
					/>
					<Stat
						icon="repeat"
						number={coverageCount + uncoveredCount}
						label={`cover changes${uncoveredCount ? ` · ${uncoveredCount} uncovered` : ""}`}
						tone="amber"
					/>
				</div>
				<div className="mb-3 flex items-end justify-between gap-4">
					<div>
						<h2 className="text-base font-bold text-slate-800">{weekLabel}</h2>
						<p className="mt-1 text-xs text-stone-500">
							Mark work complete or adjust an individual assignment without
							changing the rotation.
						</p>
					</div>
					<div className="flex gap-3 text-[10px] text-stone-500">
						<span className="flex items-center gap-1.5">
							<i className="h-2 w-2 rounded-full bg-emerald-500" />
							Planned
						</span>
						<span className="flex items-center gap-1.5">
							<i className="h-2 w-2 rounded-full bg-amber-500" />
							Absence cover
						</span>
						<span className="flex items-center gap-1.5">
							<i className="h-2 w-2 rounded-full bg-red-400" />
							Needs cover
						</span>
					</div>
				</div>
				<div className="week-columns grid grid-cols-5 gap-2.5">
					{weekdays.map((date, index) => (
						<DayCard
							key={date}
							date={date}
							weekday={index}
							today={initialToday}
							plan={visiblePlan}
							state={state}
							canManageAssignments={viewer.isAdmin}
							onComplete={toggleComplete}
							onAssign={changeAssignee}
						/>
					))}
				</div>
				{hasWeekendTasks && (
					<section className="mt-5">
						<SectionHeading title="Weekend" />
						<div className="grid grid-cols-2 gap-2.5">
							{weekend.map((date, index) => (
								<DayCard
									key={date}
									date={date}
									weekday={index + 5}
									today={initialToday}
									plan={visiblePlan}
									state={state}
									canManageAssignments={viewer.isAdmin}
									onComplete={toggleComplete}
									onAssign={changeAssignee}
								/>
							))}
						</div>
					</section>
				)}
			</>
		);
	}

	function toggleComplete(occurrenceId: string) {
		const draft = structuredClone(state);
		const record = draft.occurrences[occurrenceId] ?? {};
		record.completed = !record.completed;
		if (!record.completed && !record.assigneeOverrideId)
			delete draft.occurrences[occurrenceId];
		else draft.occurrences[occurrenceId] = record;
		void save(
			draft,
			record.completed ? "Task marked complete." : "Task marked incomplete.",
		);
	}

	function changeAssignee(occurrenceId: string, value: string) {
		if (!viewer.isAdmin) return;
		const draft = structuredClone(state);
		const record = draft.occurrences[occurrenceId] ?? {};
		if (value === "__auto") delete record.assigneeOverrideId;
		else record.assigneeOverrideId = value;
		if (!record.completed && !record.assigneeOverrideId)
			delete draft.occurrences[occurrenceId];
		else draft.occurrences[occurrenceId] = record;
		void save(
			draft,
			value === "__auto"
				? "Automatic assignment restored."
				: "Assignment updated for this occurrence only.",
		);
	}

	function deleteTask(task: MaintenanceState["tasks"][number]) {
		if (!viewer.isAdmin) return;
		if (
			!window.confirm(
				`Delete “${task.title}” and its saved completion history?`,
			)
		)
			return;
		const draft = structuredClone(state);
		draft.tasks = draft.tasks.filter((candidate) => candidate.id !== task.id);
		for (const occurrenceId of Object.keys(draft.occurrences))
			if (occurrenceId.startsWith(`${task.id}:`))
				delete draft.occurrences[occurrenceId];
		void save(draft, "Task deleted.");
	}

	const activeDialogTask =
		dialog?.kind === "task"
			? state.tasks.find((task) => task.id === dialog.id)
			: undefined;
	const activeDialogGroup =
		dialog?.kind === "group"
			? state.groups.find((group) => group.id === dialog.id)
			: undefined;
	const activeDialogTeam =
		dialog?.kind === "team"
			? state.teams.find((team) => team.id === dialog.id)
			: undefined;
	const activeDialogMember =
		dialog?.kind === "schedule"
			? state.team.find((person) => person.id === dialog.id)
			: undefined;
	const activeDialogAbsence =
		dialog?.kind === "absence"
			? state.absences.find((absence) => absence.id === dialog.id)
			: undefined;
	return (
		<div className="planner-shell min-h-screen grid grid-cols-[248px_minmax(0,1fr)] bg-stone-50 text-slate-800">
			<aside className="planner-sidebar sticky top-0 flex h-screen min-h-screen flex-col bg-emerald-950 px-4 py-6 text-emerald-50">
				<div className="mb-9 flex items-center gap-3 px-2">
					<div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-800 text-emerald-100">
						<Icon name="tasks" size={21} />
					</div>
					<div>
						<div className="font-bold tracking-tight">Maintenance</div>
						<div className="mt-0.5 text-[10px] font-semibold tracking-[.12em] text-emerald-200/60">
							TEAM PLANNER
						</div>
					</div>
				</div>
				<div className="mb-2 px-2 text-[10px] font-bold uppercase tracking-[.12em] text-emerald-100/45">
					Workspace
				</div>
				<nav className="planner-nav grid gap-1" aria-label="Main navigation">
					<NavButton
						active={view === "plan"}
						icon="calendar"
						label="Plan ahead"
						onClick={() => setView("plan")}
					/>
					<NavButton
						active={view === "tasks"}
						icon="tasks"
						label="Tasks & groups"
						onClick={() => setView("tasks")}
					/>
					<NavButton
						active={view === "team"}
						icon="users"
						label="Team & absences"
						onClick={() => setView("team")}
					/>
				</nav>
			</aside>
			<section className="min-w-0">
				<header className="flex min-h-[68px] items-center justify-end gap-3 border-b border-stone-200/80 bg-white/80 px-8">
					<OrganizationSwitcher
						current={viewer.organizationId}
						organizations={organizations}
					/>
					<span className="text-xs text-stone-500">
						{viewer.name} · {roleLabels[viewer.role]}
					</span>
					<button
						type="button"
						onClick={async () => {
							await fetch("/api/auth/sign-out", {
								method: "POST",
								credentials: "include",
							});
							window.location.reload();
						}}
						className="rounded-md border border-stone-200 px-2.5 py-2 text-[10px] font-semibold text-stone-600 hover:bg-stone-50"
					>
						Sign out
					</button>
					<div className="flex pl-1">
						{members.slice(0, 5).map((person, index) => (
							<span
								key={person.id}
								title={person.name}
								className={`-ml-1.5 grid h-7 w-7 place-items-center rounded-full border-2 border-white text-[9px] font-bold text-emerald-800 ${index % 3 === 1 ? "bg-amber-100 text-amber-800" : index % 3 === 2 ? "bg-blue-100 text-blue-800" : "bg-emerald-100"}`}
							>
								{initials(person.name)}
							</span>
						))}
					</div>
					<span className="text-xs font-semibold text-stone-600">
						{formatDate(initialToday, {
							weekday: "short",
							month: "short",
							day: "numeric",
						})}
					</span>
				</header>
				<main className="page-gutter mx-auto max-w-[1480px] px-10 py-9">
					{renderPage()}
				</main>
			</section>
			{dialog?.kind === "task" && (
				<TaskEditor
					key={`task-${dialog.id ?? "new"}`}
					state={state}
					task={activeDialogTask}
					selectedWeek={selectedWeek}
					saving={saving}
					onCancel={() => setDialog(null)}
					onSave={saveTask}
				/>
			)}
			{dialog?.kind === "group" && (
				<GroupEditor
					key={`group-${dialog.id ?? "new"}`}
					state={state}
					group={activeDialogGroup}
					selectedWeek={selectedWeek}
					saving={saving}
					onCancel={() => setDialog(null)}
					onSave={saveGroup}
				/>
			)}
			{dialog?.kind === "team" && (
				<TeamEditor
					key={`team-${dialog.id ?? "new"}`}
					state={state}
					team={activeDialogTeam}
					saving={saving}
					onCancel={() => setDialog(null)}
					onSave={saveTeam}
				/>
			)}
			{activeDialogMember && (
				<ScheduleEditor
					key={`schedule-${activeDialogMember.id}`}
					person={activeDialogMember}
					absences={state.absences.filter(
						(absence) => absence.memberId === activeDialogMember.id,
					)}
					today={initialToday}
					saving={saving}
					onCancel={() => setDialog(null)}
					onSave={(schedule) =>
						void run(
							() =>
								sendChange(
									orgPath(
										orgId,
										`/team/${encodeURIComponent(activeDialogMember.id)}/schedule`,
									),
									"PUT",
									schedule,
								),
							`Working schedule saved for ${activeDialogMember.name}.`,
						)
					}
				/>
			)}
			{activeDialogAbsence && (
				<Modal
					title="Edit absence"
					eyebrow="Time away"
					description="Changes apply only to task occurrences inside the absence dates."
					onClose={() => setDialog(null)}
				>
					<form
						className="grid grid-cols-2 gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							const absence = readAbsenceForm(
								new FormData(event.currentTarget),
								activeDialogAbsence.id,
								viewer,
							);
							if (typeof absence === "string") {
								setToast({ message: absence, error: true });
								return;
							}
							if (!confirmVacationLimit(absence)) return;
							void run(
								() =>
									sendChange(
										orgPath(
											orgId,
											`/absences/${encodeURIComponent(absence.id)}`,
										),
										"PUT",
										absence,
									),
								"Absence updated.",
							);
						}}
					>
						<AbsenceFields
							members={members}
							viewer={viewer}
							today={initialToday}
							absence={activeDialogAbsence}
						/>
						<div className="col-span-2 flex justify-end gap-2 border-t border-stone-100 pt-3">
							<Button onClick={() => setDialog(null)}>Cancel</Button>
							<Button primary type="submit" disabled={saving}>
								Save absence
							</Button>
						</div>
					</form>
				</Modal>
			)}
			{toast && (
				<div
					role="status"
					className={`fixed bottom-5 right-5 z-[60] max-w-[min(420px,calc(100vw-2rem))] rounded-xl border px-4 py-3 text-sm font-semibold shadow-xl ${toast.error ? "border-red-200 bg-red-50 text-red-800" : "border-emerald-200 bg-emerald-50 text-emerald-900"}`}
				>
					{toast.message}
				</div>
			)}
		</div>
	);
}

function NavButton({
	active,
	icon,
	label,
	onClick,
}: {
	active: boolean;
	icon: IconName;
	label: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs font-semibold transition ${active ? "bg-emerald-800 text-white shadow-sm" : "text-emerald-100/70 hover:bg-white/[.06] hover:text-white"}`}
		>
			<Icon name={icon} size={17} />
			{label}
		</button>
	);
}

function Button({
	children,
	primary = false,
	onClick,
	type = "button",
	disabled = false,
}: {
	children: ReactNode;
	primary?: boolean;
	onClick?: () => void;
	type?: "button" | "submit";
	disabled?: boolean;
}) {
	return (
		<button
			type={type}
			onClick={onClick}
			disabled={disabled}
			className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3.5 text-xs font-bold transition disabled:opacity-60 ${primary ? "border-emerald-800 bg-emerald-800 text-white hover:bg-emerald-900" : "border-stone-200 bg-white text-stone-600 hover:border-emerald-200 hover:bg-emerald-50/40"}`}
		>
			{children}
		</button>
	);
}

function PageHeading({
	eyebrow,
	title,
	subtitle,
	children,
}: {
	eyebrow: string;
	title: string;
	subtitle: string;
	children?: ReactNode;
}) {
	return (
		<div className="mb-6 flex flex-wrap items-start justify-between gap-4">
			<div>
				<div className="text-[10px] font-bold uppercase tracking-[.14em] text-emerald-700">
					{eyebrow}
				</div>
				<h1 className="mb-1 mt-2 text-3xl font-extrabold tracking-tight text-slate-800">
					{title}
				</h1>
				<p className="mb-0 max-w-2xl text-sm leading-6 text-stone-500">
					{subtitle}
				</p>
			</div>
			{children && (
				<div className="flex flex-wrap items-center gap-2">{children}</div>
			)}
		</div>
	);
}

function Stat({
	icon,
	number,
	label,
	tone,
}: {
	icon: IconName;
	number: number;
	label: string;
	tone: "green" | "blue" | "amber";
}) {
	const colors = {
		green: "bg-emerald-50 text-emerald-700",
		blue: "bg-blue-50 text-blue-700",
		amber: "bg-amber-50 text-amber-700",
	};
	return (
		<div className="flex min-h-[74px] items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3">
			<div
				className={`grid h-10 w-10 place-items-center rounded-xl ${colors[tone]}`}
			>
				<Icon name={icon} size={19} />
			</div>
			<div>
				<div className="font-mono text-xl font-bold tracking-tight text-slate-800">
					{number}
				</div>
				<div className="mt-0.5 text-[11px] text-stone-500">{label}</div>
			</div>
		</div>
	);
}

function SectionHeading({
	title,
	subtitle,
}: {
	title: string;
	subtitle?: string;
}) {
	return (
		<div className="mb-3">
			<h2 className="text-base font-bold text-slate-800">{title}</h2>
			{subtitle && (
				<p className="mb-0 mt-1 text-xs text-stone-500">{subtitle}</p>
			)}
		</div>
	);
}

function Panel({
	title,
	subtitle,
	children,
}: {
	title: string;
	subtitle: string;
	children: ReactNode;
}) {
	return (
		<section className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
			<header className="border-b border-stone-100 px-4 py-4">
				<h2 className="text-sm font-bold text-slate-800">{title}</h2>
				<p className="mb-0 mt-1 text-[11px] leading-5 text-stone-500">
					{subtitle}
				</p>
			</header>
			<div className="p-4">{children}</div>
		</section>
	);
}

function EmptyState({ children }: { children: ReactNode }) {
	return (
		<div className="rounded-lg border border-dashed border-stone-200 px-4 py-6 text-center text-xs leading-5 text-stone-500">
			{children}
		</div>
	);
}

function DayCard({
	date,
	weekday,
	today,
	plan,
	state,
	canManageAssignments,
	onComplete,
	onAssign,
}: {
	date: string;
	weekday: number;
	today: string;
	plan: PlannedOccurrence[];
	state: MaintenanceState;
	canManageAssignments: boolean;
	onComplete: (id: string) => void;
	onAssign: (id: string, memberId: string) => void;
}) {
	const entries = plan.filter((item) => item.date === date);
	return (
		<section
			aria-label={formatDate(date, {
				weekday: "long",
				month: "long",
				day: "numeric",
			})}
			className={`min-h-40 overflow-hidden rounded-xl border bg-white ${date === today ? "border-emerald-300 ring-1 ring-emerald-100" : "border-stone-200"}`}
		>
			<header className="flex items-center justify-between border-b border-stone-100 bg-stone-50/70 px-3 py-2.5">
				<div>
					<div className="text-[10px] font-bold uppercase tracking-[.08em] text-stone-600">
						{weekdayNames[weekday]}
					</div>
					<div className="mt-0.5 text-[11px] text-stone-400">
						{formatDate(date, { month: "short", day: "numeric" })}
					</div>
				</div>
				{date === today && (
					<span className="rounded-full bg-emerald-100 px-2 py-1 text-[9px] font-bold text-emerald-800">
						Today
					</span>
				)}
			</header>
			<div className="grid content-start gap-1.5 p-2">
				{entries.length ? (
					entries.map((entry) => (
						<OccurrenceCard
							key={entry.id}
							item={entry}
							state={state}
							canManageAssignments={canManageAssignments}
							onComplete={onComplete}
							onAssign={onAssign}
						/>
					))
				) : (
					<div className="px-2 py-4 text-center text-[10px] text-stone-400">
						No tasks scheduled
					</div>
				)}
			</div>
		</section>
	);
}

function OccurrenceCard({
	item,
	state,
	canManageAssignments,
	onComplete,
	onAssign,
}: {
	item: PlannedOccurrence;
	state: MaintenanceState;
	canManageAssignments: boolean;
	onComplete: (id: string) => void;
	onAssign: (id: string, value: string) => void;
}) {
	const record = state.occurrences[item.id];
	const away = memberName(state, item.unavailableMemberId);
	const badge =
		item.assignmentSource === "absence"
			? `Covering for ${away} · ${absenceTypeLabel(item.absenceType ?? "other")}`
			: item.assignmentSource === "non-working"
				? item.assignedMemberId === item.unavailableMemberId
					? `Outside working hours · ${memberName(state, item.assignedMemberId)}`
					: `Covering · ${away} is not scheduled to work`
				: item.assignmentSource === "manual"
					? "Manual assignment"
					: item.assignmentSource === "uncovered"
						? item.absenceType
							? `No available cover · ${away} is away (${absenceTypeLabel(item.absenceType)})`
							: "No available cover"
						: "";
	const badgeColor =
		item.assignmentSource === "absence" ||
		item.assignmentSource === "non-working"
			? "text-amber-700"
			: item.assignmentSource === "uncovered"
				? "text-red-700"
				: "text-blue-700";
	return (
		<article
			className={`grid grid-cols-[16px_minmax(0,1fr)] gap-2 rounded-lg border p-2 ${item.completed ? "border-emerald-100 bg-emerald-50/40" : "border-stone-100 bg-white"}`}
		>
			<button
				type="button"
				onClick={() => onComplete(item.id)}
				aria-label={item.completed ? "Mark incomplete" : "Mark complete"}
				className={`mt-0.5 grid h-4 w-4 place-items-center rounded border ${item.completed ? "border-emerald-700 bg-emerald-700 text-white" : "border-stone-300 bg-white text-transparent hover:border-emerald-500"}`}
			>
				<Icon name="check" size={12} />
			</button>
			<div className="min-w-0">
				<span
					className={`block text-[10px] font-bold leading-4 ${item.completed ? "text-stone-400 line-through" : "text-slate-700"}`}
				>
					{item.taskTitle}
				</span>
				{item.groupName && (
					<div className="mt-0.5 truncate text-[9px] text-stone-400">
						{item.groupName}
					</div>
				)}
				{item.taskDescription && (
					<p className="mb-0 mt-1 text-[9px] leading-4 text-stone-500">
						{item.taskDescription}
					</p>
				)}
				<select
					value={record?.assigneeOverrideId ?? "__auto"}
					onChange={(event) => onAssign(item.id, event.currentTarget.value)}
					aria-label={`Assignment for ${item.taskTitle}`}
					className="mt-1.5 h-7 w-full rounded-md border border-stone-200 bg-white px-2 text-[9px] text-stone-600"
					disabled={!canManageAssignments}
				>
					<option value="__auto">
						Automatic · {memberName(state, item.assignedMemberId)}
					</option>
					{activeMembers(state).map((member) => (
						<option key={member.id} value={member.id}>
							{member.name}
						</option>
					))}
				</select>
				{badge && (
					<div className={`mt-1 text-[9px] font-semibold ${badgeColor}`}>
						{badge}
					</div>
				)}
			</div>
		</article>
	);
}

function GroupCard({
	state,
	group,
	tasks,
	edit,
	deleteGroup,
	editTask,
	deleteTask,
}: {
	state: MaintenanceState;
	group: MaintenanceState["groups"][number];
	tasks: MaintenanceState["tasks"];
	edit: () => void;
	deleteGroup: () => void;
	editTask: (id: string) => void;
	deleteTask: (task: MaintenanceState["tasks"][number]) => void;
}) {
	return (
		<section className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm">
			<header className="flex items-start justify-between gap-3 border-b border-stone-100 px-4 py-4">
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<h2 className="text-sm font-bold text-slate-800">{group.name}</h2>
						<span className="rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-bold text-emerald-800">
							{tasks.length} task{tasks.length === 1 ? "" : "s"}
						</span>
					</div>
					<div className="mt-2 flex flex-wrap gap-1.5">
						<span className="rounded-full bg-stone-100 px-2 py-1 text-[9px] font-semibold text-stone-500">
							{group.policy.mode === "fixed"
								? "Fixed owner"
								: group.policy.rotationCycle === "week"
									? "Weekly rotation"
									: "Per-task rotation"}
						</span>
						<span className="rounded-full bg-stone-100 px-2 py-1 text-[9px] font-semibold text-stone-500">
							{policyDescription(state, group.policy)}
						</span>
					</div>
				</div>
				<div className="flex gap-1.5">
					<IconButton icon="edit" label="Edit group" onClick={edit} />
					<IconButton
						icon="trash"
						label="Delete group"
						onClick={deleteGroup}
						danger
					/>
				</div>
			</header>
			<div className="grid gap-0 px-4 py-2">
				{tasks.length ? (
					tasks.map((task) => (
						<ManageTask
							key={task.id}
							task={task}
							edit={() => editTask(task.id)}
							remove={() => deleteTask(task)}
						/>
					))
				) : (
					<div className="py-5 text-center text-xs text-stone-400">
						No tasks in this group yet.
					</div>
				)}
			</div>
		</section>
	);
}

function ManageTask({
	task,
	edit,
	remove,
}: {
	task: MaintenanceState["tasks"][number];
	edit: () => void;
	remove: () => void;
}) {
	return (
		<div className="flex items-center justify-between gap-3 border-b border-stone-100 py-3 last:border-0 last:pb-2">
			<div className="min-w-0">
				<div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
					{task.title}
					{task.weekdays.length === 0 && (
						<span className="rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-semibold text-amber-800">
							Unscheduled
						</span>
					)}
				</div>
				<div className="mt-1 text-[10px] text-stone-400">
					{taskSchedule(task)}
					{task.description ? ` · ${task.description}` : ""}
				</div>
			</div>
			<div className="flex shrink-0 gap-1.5">
				<IconButton icon="edit" label="Edit task" onClick={edit} />
				<IconButton icon="trash" label="Delete task" onClick={remove} danger />
			</div>
		</div>
	);
}

function StandaloneTask({
	state,
	task,
	edit,
	remove,
}: {
	state: MaintenanceState;
	task: MaintenanceState["tasks"][number];
	edit: () => void;
	remove: () => void;
}) {
	return (
		<article className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-700">
						{task.title}
						{task.weekdays.length === 0 && (
							<span className="rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-semibold text-amber-800">
								Unscheduled
							</span>
						)}
					</div>
					<div className="mt-1 text-[10px] text-stone-400">
						{taskSchedule(task)}
					</div>
				</div>
				<div className="flex shrink-0 gap-1.5">
					<IconButton icon="edit" label="Edit task" onClick={edit} />
					<IconButton
						icon="trash"
						label="Delete task"
						onClick={remove}
						danger
					/>
				</div>
			</div>
			{task.policy && (
				<div className="mt-3 rounded-lg bg-stone-50 px-3 py-2 text-[10px] text-stone-500">
					{policyDescription(state, task.policy)}
				</div>
			)}
			{task.description && (
				<p className="mb-0 mt-2 text-[11px] leading-5 text-stone-500">
					{task.description}
				</p>
			)}
		</article>
	);
}

interface MemberDetails {
	name: string;
	email: string;
	active: boolean;
	weeklyHours: number | null;
	vacationDays: number | null;
}

function MemberRow({
	person,
	today,
	vacationUsed,
	onSave,
	readOnly,
	onUnlink,
	onEditSchedule,
	onChangeRole,
}: {
	person: MaintenanceState["team"][number];
	today: string;
	/** Holiday days taken in the current calendar year. */
	vacationUsed: number;
	onSave: (details: MemberDetails) => void;
	readOnly: boolean;
	onUnlink?: () => void;
	onEditSchedule?: () => void;
	/** Absent for the owner and for viewers who may not change roles. */
	onChangeRole?: (role: Exclude<OrgRole, "owner">) => void;
}) {
	const role = person.role ?? "member";
	const isOwner = role === "owner";
	const year = today.slice(0, 4);
	const scheduled = scheduledWeeklyHours(person.schedule, today);
	const hoursDiffer =
		person.weeklyHours !== null &&
		scheduled !== null &&
		Math.abs(scheduled - person.weeklyHours) >= 0.01;
	const overLimit =
		person.vacationDays !== null && vacationUsed > person.vacationDays;
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				const data = new FormData(event.currentTarget);
				onSave({
					name: String(data.get("name") ?? "").trim(),
					email: String(data.get("email") ?? "").trim(),
					// The owner's checkbox is disabled and so missing from the form data.
					active: isOwner || data.has("active"),
					weeklyHours: readAmount(data, "weeklyHours"),
					vacationDays: readAmount(data, "vacationDays"),
				});
			}}
			className={`grid gap-2 rounded-lg border p-2.5 ${person.active ? "border-stone-100" : "border-stone-100 bg-stone-50/70"}`}
		>
			<div className="member-row grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
				<input
					name="name"
					required
					maxLength={80}
					aria-label={`${person.name} name`}
					defaultValue={person.name}
					disabled={readOnly}
					className="h-9 min-w-0 rounded-md border border-stone-200 px-2.5 text-xs font-semibold text-slate-700"
				/>
				<input
					name="email"
					type="email"
					aria-label={`${person.name} email`}
					defaultValue={person.email ?? ""}
					placeholder="Email"
					disabled={readOnly}
					className="h-9 min-w-0 rounded-md border border-stone-200 px-2.5 text-xs"
				/>
				<button
					type="submit"
					disabled={readOnly}
					className="rounded-md border border-stone-200 px-2.5 py-2 text-[10px] font-bold text-stone-600 hover:bg-stone-50"
				>
					Save
				</button>
			</div>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px] text-stone-500">
				<label className="flex items-center gap-1.5">
					Hours/week
					<input
						name="weeklyHours"
						type="number"
						min={0}
						max={100}
						step={0.25}
						aria-label={`${person.name} weekly hours`}
						defaultValue={person.weeklyHours ?? ""}
						disabled={readOnly}
						className="h-7 w-16 rounded-md border border-stone-200 px-1.5 text-[11px] text-slate-700"
					/>
				</label>
				<label className="flex items-center gap-1.5">
					Holiday days/year
					<input
						name="vacationDays"
						type="number"
						min={0}
						max={365}
						step={0.5}
						aria-label={`${person.name} holiday days per year`}
						defaultValue={person.vacationDays ?? ""}
						disabled={readOnly}
						className="h-7 w-16 rounded-md border border-stone-200 px-1.5 text-[11px] text-slate-700"
					/>
				</label>
				<span className={overLimit ? "font-semibold text-red-700" : undefined}>
					Holiday {year}: {formatAmount(vacationUsed)}
					{person.vacationDays !== null
						? ` of ${formatAmount(person.vacationDays)} days used · ${
								overLimit
									? `${formatAmount(vacationUsed - person.vacationDays)} over`
									: `${formatAmount(person.vacationDays - vacationUsed)} left`
							}`
						: ` day${vacationUsed === 1 ? "" : "s"} taken`}
				</span>
				{scheduled !== null && (
					<span
						className={hoursDiffer ? "font-semibold text-amber-700" : undefined}
						title={
							hoursDiffer
								? "The working patterns add up to different hours than the contract."
								: undefined
						}
					>
						Schedule: {formatAmount(scheduled)} h/week
						{hoursDiffer &&
							` (contract ${formatAmount(person.weeklyHours ?? 0)} h)`}
					</span>
				)}
			</div>
			<div className="flex flex-wrap items-center gap-3">
				<button
					type="button"
					onClick={onEditSchedule}
					disabled={!onEditSchedule}
					aria-label={`Working schedule for ${person.name}`}
					className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-stone-200 px-2.5 py-1.5 text-left text-[10px] text-stone-600 enabled:hover:border-emerald-200 enabled:hover:bg-emerald-50/40 disabled:cursor-default"
				>
					<Icon name="clock" size={13} />
					<span className="truncate">{describeSchedule(person.schedule)}</span>
				</button>
				{onChangeRole ? (
					<select
						aria-label={`${person.name} role`}
						value={role}
						onChange={(event) =>
							onChangeRole(event.currentTarget.value as "admin" | "member")
						}
						className="h-7 rounded-md border border-stone-200 bg-white px-1.5 text-[10px] text-stone-600"
					>
						<option value="member">{roleLabels.member}</option>
						<option value="admin">{roleLabels.admin}</option>
					</select>
				) : (
					<span
						className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${role === "member" ? "bg-stone-100 text-stone-500" : "bg-emerald-50 text-emerald-800"}`}
					>
						{roleLabels[role]}
					</span>
				)}
				<div className="text-[10px] text-stone-500">
					{person.accountLinked ? "Account linked" : "Not linked"}
				</div>
				{person.accountLinked && onUnlink && (
					<button
						type="button"
						onClick={onUnlink}
						className="text-[10px] font-semibold text-red-700"
					>
						Unlink
					</button>
				)}
				<label className="flex items-center gap-1.5 whitespace-nowrap text-[10px] text-stone-500">
					<input
						name="active"
						type="checkbox"
						defaultChecked={person.active}
						disabled={readOnly || isOwner}
						title={isOwner ? "The owner is always active." : undefined}
						className="accent-emerald-700"
					/>
					Active
				</label>
			</div>
		</form>
	);
}

function readAbsenceForm(
	data: FormData,
	id: string,
	viewer: Viewer,
): Absence | string {
	const startDate = String(data.get("startDate") ?? "");
	const startTime = String(data.get("startTime") ?? "") || null;
	const endTime = String(data.get("endTime") ?? "") || null;
	// A partial-day absence covers a single date.
	const endDate = startTime ? startDate : String(data.get("endDate") ?? "");
	if (startTime && endTime && endTime <= startTime)
		return "The absence must end after it starts.";
	if (endDate < startDate)
		return "The absence end date must be on or after its start date.";
	const memberId = viewer.isAdmin
		? String(data.get("memberId") ?? "")
		: viewer.teamMemberId;
	if (!memberId)
		return "Link a team member account before recording an absence.";
	return {
		id,
		memberId,
		type: String(data.get("type") ?? "other") as AbsenceType,
		startDate,
		endDate,
		startTime,
		endTime,
		note: String(data.get("note") ?? "").trim(),
	};
}

function AbsenceFields({
	members,
	viewer,
	today,
	absence,
}: {
	members: MaintenanceState["team"];
	viewer: Viewer;
	today: string;
	absence?: Absence;
}) {
	const [hours, setHours] = useState({
		startTime: absence?.startTime ?? null,
		endTime: absence?.endTime ?? null,
	});
	const partial = hours.startTime !== null || hours.endTime !== null;
	const options =
		absence && !members.some((person) => person.id === absence.memberId)
			? [
					...members,
					{
						id: absence.memberId,
						name: "Inactive member",
					} as (typeof members)[number],
				]
			: members;
	return (
		<>
			<Field label="Person">
				{viewer.isAdmin ? (
					<select
						name="memberId"
						required
						defaultValue={absence?.memberId}
						className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
					>
						{options.map((person) => (
							<option key={person.id} value={person.id}>
								{person.name}
							</option>
						))}
					</select>
				) : (
					<div className="flex h-10 items-center rounded-lg border border-stone-200 bg-stone-50 px-3 text-sm text-stone-600">
						{viewer.name}
						<input type="hidden" name="memberId" value={viewer.teamMemberId} />
					</div>
				)}
			</Field>
			<Field label="Reason">
				<select
					name="type"
					required
					defaultValue={absence?.type ?? "vacation"}
					className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
				>
					{absenceTypes.map((option) => (
						<option key={option.value} value={option.value}>
							{option.label}
						</option>
					))}
				</select>
			</Field>
			<Field label="From">
				<input
					name="startDate"
					type="date"
					required
					defaultValue={absence?.startDate ?? today}
					className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
				/>
			</Field>
			{partial ? (
				<div />
			) : (
				<Field label="Through">
					<input
						name="endDate"
						type="date"
						required
						defaultValue={absence?.endDate ?? today}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
			)}
			<div className="full-on-mobile col-span-2">
				<TimeRangeFields
					startTime={hours.startTime}
					endTime={hours.endTime}
					startLabel="Away from"
					endLabel="Back at"
					allDayLabel="All day"
					onChange={setHours}
				/>
				<input type="hidden" name="startTime" value={hours.startTime ?? ""} />
				<input type="hidden" name="endTime" value={hours.endTime ?? ""} />
			</div>
			<div className="full-on-mobile col-span-2">
				<Field label="Note (optional)">
					<input
						name="note"
						maxLength={180}
						defaultValue={absence?.note ?? ""}
						placeholder="Destination, doctor's note received…"
						className="h-10 w-full rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
			</div>
		</>
	);
}

const absenceTypeTone: Record<AbsenceType, string> = {
	vacation: "bg-emerald-100 text-emerald-800",
	sick: "bg-red-100 text-red-800",
	accident: "bg-red-100 text-red-800",
	military: "bg-blue-100 text-blue-800",
	training: "bg-violet-100 text-violet-800",
	parental: "bg-amber-100 text-amber-800",
	compensation: "bg-stone-100 text-stone-700",
	other: "bg-stone-100 text-stone-700",
};

function AbsenceRow({
	state,
	absence,
	today,
	plan,
	onEdit,
	onDelete,
}: {
	state: MaintenanceState;
	absence: Absence;
	today: string;
	plan: PlannedOccurrence[];
	onEdit?: () => void;
	onDelete?: () => void;
}) {
	const impacts = plan.filter(
		(item) =>
			item.unavailableMemberId === absence.memberId &&
			item.absenceType !== null &&
			item.date >= absence.startDate &&
			item.date <= absence.endDate,
	).length;
	const past = absence.endDate < today;
	return (
		<article
			aria-label={`${memberName(state, absence.memberId)} · ${absenceTypeLabel(absence.type)} · ${dateRange(absence.startDate, absence.endDate)}${absenceHours(absence) ? ` · ${absenceHours(absence)}` : ""}`}
			className={`flex items-start justify-between gap-3 rounded-lg border border-amber-100 bg-amber-50/40 p-3 ${past ? "opacity-55" : ""}`}
		>
			<div>
				<div className="flex flex-wrap items-center gap-2 text-xs font-bold text-stone-700">
					{memberName(state, absence.memberId)}
					<span
						className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${absenceTypeTone[absence.type]}`}
					>
						{absenceTypeLabel(absence.type)}
					</span>
					{past && (
						<span className="rounded-full bg-stone-100 px-2 py-0.5 text-[9px] text-stone-500">
							Past
						</span>
					)}
				</div>
				<div className="mt-1 text-[10px] text-stone-500">
					{dateRange(absence.startDate, absence.endDate)}
					{absenceHours(absence) && ` · ${absenceHours(absence)}`}
				</div>
				{absence.note && (
					<div className="mt-1 text-[10px] text-stone-500">{absence.note}</div>
				)}
				{impacts > 0 && (
					<div className="mt-1.5 text-[9px] font-semibold text-amber-800">
						{impacts} scheduled task{impacts === 1 ? "" : "s"} covered in the
						12-week plan
					</div>
				)}
			</div>
			<div className="flex gap-1">
				{onEdit && (
					<IconButton icon="edit" label="Edit absence" onClick={onEdit} />
				)}
				{onDelete && (
					<IconButton
						icon="trash"
						label="Remove absence"
						onClick={onDelete}
						danger
					/>
				)}
			</div>
		</article>
	);
}

function addMonthsISO(month: string, months: number): string {
	const [year, monthIndex] = month.split("-").map(Number);
	return new Date(Date.UTC(year, monthIndex - 1 + months, 1))
		.toISOString()
		.slice(0, 10);
}

function longDate(date: string): string {
	return formatDate(date, {
		weekday: "long",
		month: "long",
		day: "numeric",
		year: "numeric",
	});
}

function TimeRangeFields({
	startTime,
	endTime,
	startLabel = "From",
	endLabel = "To",
	allDayLabel = "All day",
	onChange,
}: {
	startTime: string | null;
	endTime: string | null;
	startLabel?: string;
	endLabel?: string;
	allDayLabel?: string;
	onChange: (range: {
		startTime: string | null;
		endTime: string | null;
	}) => void;
}) {
	const allDay = startTime === null && endTime === null;
	return (
		<div className="flex flex-wrap items-end gap-3">
			<label className="flex h-10 items-center gap-2 text-xs font-semibold text-stone-600">
				<input
					type="checkbox"
					checked={allDay}
					onChange={(event) =>
						onChange(
							event.currentTarget.checked
								? { startTime: null, endTime: null }
								: { startTime: "08:00", endTime: "17:00" },
						)
					}
					className="accent-emerald-700"
				/>
				{allDayLabel}
			</label>
			{!allDay && (
				<>
					<Field label={startLabel}>
						<input
							type="time"
							required
							value={startTime ?? ""}
							onChange={(event) =>
								onChange({
									startTime: event.currentTarget.value || null,
									endTime,
								})
							}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
					<Field label={endLabel}>
						<input
							type="time"
							required
							value={endTime ?? ""}
							onChange={(event) =>
								onChange({
									startTime,
									endTime: event.currentTarget.value || null,
								})
							}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
				</>
			)}
		</div>
	);
}

function RuleFields({
	rule,
	index,
	onChange,
	onRemove,
}: {
	rule: WorkRule;
	index: number;
	onChange: (patch: Partial<WorkRule>) => void;
	onRemove: () => void;
}) {
	return (
		<fieldset className="grid gap-3 rounded-lg border border-stone-200 p-3">
			<legend className="px-1 text-[11px] font-bold text-stone-600">
				Pattern {index + 1} · {describeRule(rule)}
			</legend>
			<div className="flex flex-wrap gap-1.5">
				{weekdayShort.map((label, day) => (
					<label key={label} className="cursor-pointer">
						<input
							className="peer sr-only"
							type="checkbox"
							checked={rule.weekdays.includes(day as Weekday)}
							onChange={(event) =>
								onChange({
									weekdays: event.currentTarget.checked
										? ([...rule.weekdays, day].sort(
												(left, right) => left - right,
											) as Weekday[])
										: rule.weekdays.filter((candidate) => candidate !== day),
								})
							}
						/>
						<span className="grid h-8 min-w-11 place-items-center rounded-lg border border-stone-200 bg-white px-2 text-xs font-medium text-stone-500 peer-checked:border-emerald-300 peer-checked:bg-emerald-50 peer-checked:text-emerald-800 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-emerald-600">
							{label}
						</span>
					</label>
				))}
			</div>
			<TimeRangeFields
				startTime={rule.startTime}
				endTime={rule.endTime}
				onChange={onChange}
			/>
			<div className="grid grid-cols-3 gap-3">
				<Field label="Repeat every (weeks)">
					<input
						type="number"
						min={1}
						max={52}
						required
						value={rule.intervalWeeks}
						onChange={(event) =>
							onChange({ intervalWeeks: Number(event.currentTarget.value) })
						}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				<Field label="Valid from">
					<input
						type="date"
						required
						value={rule.startDate}
						onChange={(event) =>
							onChange({ startDate: event.currentTarget.value })
						}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				<Field label="Valid until (optional)">
					<input
						type="date"
						value={rule.endDate ?? ""}
						onChange={(event) =>
							onChange({ endDate: event.currentTarget.value || null })
						}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
			</div>
			<div className="flex items-center justify-between gap-3">
				<span className="text-[11px] leading-5 text-stone-400">
					{rule.intervalWeeks > 1
						? `Works in the week of ${formatDate(getMondayISO(rule.startDate))} and every ${rule.intervalWeeks} weeks after it.`
						: "Repeats every week."}
				</span>
				<button
					type="button"
					onClick={onRemove}
					className="text-[11px] font-semibold text-red-700"
				>
					Remove pattern
				</button>
			</div>
		</fieldset>
	);
}

function ScheduleCalendar({
	schedule,
	absences,
	today,
	onChange,
}: {
	schedule: WorkSchedule;
	absences: Absence[];
	today: string;
	onChange: (date: string, exception: WorkException | null) => void;
}) {
	const [month, setMonth] = useState(`${today.slice(0, 7)}-01`);
	const [selected, setSelected] = useState<string | null>(null);
	const nextMonth = addMonthsISO(month, 1);
	const days: string[] = [];
	for (
		let date = getMondayISO(month);
		date < nextMonth || getWeekdayIndex(date) !== 0;
		date = addDaysISO(date, 1)
	)
		days.push(date);
	const absenceFor = (date: string) =>
		absences.find(
			(absence) => absence.startDate <= date && absence.endDate >= date,
		);
	const selectedException = selected
		? exceptionOn(schedule, selected)
		: undefined;
	const selectedAbsence = selected ? absenceFor(selected) : undefined;
	const patternWindows = selected
		? workingWindowsOn({ ...schedule, exceptions: [] }, selected)
		: [];
	const selectedMode = selectedException
		? selectedException.working
			? "working"
			: "off"
		: "pattern";

	return (
		<section aria-labelledby="schedule-calendar-heading" className="grid gap-3">
			<div className="flex items-center justify-between gap-3">
				<div>
					<h3
						id="schedule-calendar-heading"
						className="text-sm font-bold text-slate-800"
					>
						Calendar
					</h3>
					<p className="mt-0.5 text-[11px] text-stone-500">
						Select a day to add a working day, a day off or different hours.
					</p>
				</div>
				<div className="flex items-center gap-2">
					<IconButton
						icon="left"
						label="Previous month"
						onClick={() => setMonth(addMonthsISO(month, -1))}
					/>
					<strong
						aria-live="polite"
						className="min-w-32 text-center text-xs font-bold text-slate-700"
					>
						{formatDate(month, { month: "long", year: "numeric" })}
					</strong>
					<IconButton
						icon="right"
						label="Next month"
						onClick={() => setMonth(nextMonth)}
					/>
				</div>
			</div>
			<div className="grid grid-cols-7 gap-1">
				{weekdayShort.map((label) => (
					<div
						key={label}
						className="text-center text-[9px] font-bold uppercase tracking-[.08em] text-stone-400"
					>
						{label}
					</div>
				))}
				{days.map((date) => {
					const absence = absenceFor(date);
					const windows = workingWindowsOn(schedule, date);
					const changed = Boolean(exceptionOn(schedule, date));
					const status = absence
						? [absenceTypeLabel(absence.type), absenceHours(absence)]
								.filter(Boolean)
								.join(" ")
						: windows.length
							? windows.map(formatWindow).join(", ")
							: "Off";
					const tone = absence
						? "border-amber-200 bg-amber-50 text-amber-800"
						: windows.length
							? "border-emerald-100 bg-emerald-50/60 text-emerald-800"
							: "border-stone-100 bg-stone-50 text-stone-400";
					return (
						<button
							key={date}
							type="button"
							aria-label={longDate(date)}
							aria-pressed={selected === date}
							onClick={() => setSelected(date)}
							className={`grid min-h-12 content-start gap-0.5 rounded-md border px-1.5 py-1 text-left ${tone} ${date.startsWith(month.slice(0, 7)) ? "" : "opacity-40"} ${selected === date ? "ring-2 ring-emerald-600" : ""} ${changed ? "border-dashed border-blue-400" : ""}`}
						>
							<span className="flex items-center justify-between text-[10px] font-bold">
								{Number(date.slice(8))}
								{changed && (
									<span
										title="Changed in calendar"
										className="h-1.5 w-1.5 rounded-full bg-blue-500"
									/>
								)}
							</span>
							<span className="truncate text-[9px]">{status}</span>
						</button>
					);
				})}
			</div>
			{selected && (
				<fieldset className="grid gap-3 rounded-lg border border-stone-200 p-3">
					<legend className="px-1 text-[11px] font-bold text-stone-600">
						{longDate(selected)}
					</legend>
					{selectedAbsence && (
						<p className="text-[11px] font-semibold text-amber-800">
							Absent · {absenceTypeLabel(selectedAbsence.type)}
							{absenceHours(selectedAbsence)
								? ` ${absenceHours(selectedAbsence)}`
								: ""}
							. Absences always take precedence over the working schedule.
						</p>
					)}
					<div className="flex flex-wrap gap-4 text-xs text-stone-600">
						<label className="flex items-center gap-1.5">
							<input
								type="radio"
								name="calendar-day-mode"
								checked={selectedMode === "pattern"}
								onChange={() => onChange(selected, null)}
								className="accent-emerald-700"
							/>
							Follow pattern (
							{patternWindows.length
								? patternWindows.map(formatWindow).join(", ")
								: "off"}
							)
						</label>
						<label className="flex items-center gap-1.5">
							<input
								type="radio"
								name="calendar-day-mode"
								checked={selectedMode === "working"}
								onChange={() =>
									onChange(selected, {
										date: selected,
										working: true,
										startTime: null,
										endTime: null,
									})
								}
								className="accent-emerald-700"
							/>
							Working
						</label>
						<label className="flex items-center gap-1.5">
							<input
								type="radio"
								name="calendar-day-mode"
								checked={selectedMode === "off"}
								onChange={() =>
									onChange(selected, {
										date: selected,
										working: false,
										startTime: null,
										endTime: null,
									})
								}
								className="accent-emerald-700"
							/>
							Day off
						</label>
					</div>
					{selectedException?.working && (
						<TimeRangeFields
							startTime={selectedException.startTime}
							endTime={selectedException.endTime}
							onChange={(range) =>
								onChange(selected, { ...selectedException, ...range })
							}
						/>
					)}
				</fieldset>
			)}
		</section>
	);
}

function ScheduleEditor({
	person,
	absences,
	today,
	saving,
	onCancel,
	onSave,
}: {
	person: MaintenanceState["team"][number];
	absences: Absence[];
	today: string;
	saving: boolean;
	onCancel: () => void;
	onSave: (schedule: WorkSchedule) => void;
}) {
	const [draft, setDraft] = useState<WorkSchedule>(() =>
		structuredClone(person.schedule),
	);
	const [error, setError] = useState("");

	function updateRule(id: string, patch: Partial<WorkRule>) {
		setDraft((current) => ({
			...current,
			rules: current.rules.map((rule) =>
				rule.id === id ? { ...rule, ...patch } : rule,
			),
		}));
	}

	function setException(date: string, exception: WorkException | null) {
		setDraft((current) => ({
			...current,
			exceptions: [
				...current.exceptions.filter((entry) => entry.date !== date),
				...(exception ? [exception] : []),
			].sort((left, right) => left.date.localeCompare(right.date)),
		}));
	}

	return (
		<Modal
			title={`Working schedule · ${person.name}`}
			eyebrow="Availability"
			description="Repeating patterns set the usual working days and hours. Calendar changes replace them on single dates."
			onClose={onCancel}
			wide
		>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					const validationError = validateWorkSchedule(draft, person.name);
					setError(validationError ?? "");
					if (!validationError) onSave(draft);
				}}
				className="grid gap-5"
			>
				<section
					aria-labelledby="schedule-patterns-heading"
					className="grid gap-3"
				>
					<div className="flex items-center justify-between gap-3">
						<div>
							<h3
								id="schedule-patterns-heading"
								className="text-sm font-bold text-slate-800"
							>
								Repeating patterns
							</h3>
							<p className="mt-0.5 text-[11px] leading-5 text-stone-500">
								For alternating weeks, add two patterns that repeat every 2
								weeks and start one week apart.
							</p>
						</div>
						<Button
							onClick={() =>
								setDraft((current) => ({
									...current,
									rules: [
										...current.rules,
										{
											id: idFor("rule"),
											weekdays: [0, 1, 2, 3, 4],
											startTime: null,
											endTime: null,
											intervalWeeks: 1,
											startDate: getMondayISO(today),
											endDate: null,
										},
									],
								}))
							}
						>
							<Icon name="plus" size={14} />
							Add pattern
						</Button>
					</div>
					{draft.rules.length ? (
						draft.rules.map((rule, index) => (
							<RuleFields
								key={rule.id}
								rule={rule}
								index={index}
								onChange={(patch) => updateRule(rule.id, patch)}
								onRemove={() =>
									setDraft((current) => ({
										...current,
										rules: current.rules.filter(
											(candidate) => candidate.id !== rule.id,
										),
									}))
								}
							/>
						))
					) : (
						<EmptyState>
							No repeating pattern. Only working days added in the calendar
							count.
						</EmptyState>
					)}
				</section>
				<ScheduleCalendar
					schedule={draft}
					absences={absences}
					today={today}
					onChange={setException}
				/>
				{error && (
					<p role="alert" className="text-xs font-semibold text-red-700">
						{error}
					</p>
				)}
				<div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
					<Button onClick={onCancel}>Cancel</Button>
					<Button primary type="submit" disabled={saving}>
						Save schedule
					</Button>
				</div>
			</form>
		</Modal>
	);
}

export function App(props: AppProps) {
	return <MaintenanceApp {...props} />;
}
