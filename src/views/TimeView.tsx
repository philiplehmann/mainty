import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import {
	Button,
	EmptyState,
	Field,
	formatDate,
	Icon,
	IconButton,
	Modal,
	PageHeading,
	Panel,
} from "../components/ui";
import { addDaysISO } from "../dates";
import {
	deleteTimeEntry,
	fetchTime,
	saveTimeEntry,
	startTimer,
	stopTimer,
} from "../lib/api";
import {
	entryMinutes,
	formatMinutes,
	summarizeTime,
	targetMinutes,
} from "../timesheet";
import type { MaintenanceState, TimeEntry } from "../types";
import { errorMessage, localNow, nameOf, type ViewProps } from "./shared";

type Member = MaintenanceState["team"][number];

function lastDayOfMonth(month: string): string {
	const [year, index] = month.split("-").map(Number);
	return new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10);
}

/** Minutes since a running entry started, across midnight if needed. */
function runningMinutes(entry: TimeEntry, now: Date): number {
	const started = new Date(`${entry.date}T${entry.startTime}:00`);
	return Math.max(0, Math.floor((now.getTime() - started.getTime()) / 60_000));
}

interface Balances {
	monthWorked: number;
	monthTarget: number | null;
	monthBalance: number | null;
	yearBalance: number | null;
	trackingSince: string | null;
}

/**
 * Balances count from the first tracked day of the year through yesterday, so
 * days before someone started tracking and today's unfinished work don't count.
 */
function balancesFor(
	member: Member,
	state: MaintenanceState,
	entries: TimeEntry[],
	month: string,
	today: string,
): Balances {
	const own = entries.filter((entry) => entry.memberId === member.id);
	const year = month.slice(0, 4);
	const monthStart = `${month}-01`;
	const monthEnd = lastDayOfMonth(month);
	const monthWorked = own
		.filter((entry) => entry.date >= monthStart && entry.date <= monthEnd)
		.reduce((total, entry) => total + entryMinutes(entry), 0);
	const trackingSince = own.length
		? own.map((entry) => entry.date).sort()[0]
		: null;
	const yesterday = addDaysISO(today, -1);
	if (!trackingSince)
		return {
			monthWorked,
			monthTarget: null,
			monthBalance: null,
			yearBalance: null,
			trackingSince,
		};
	const clip = (from: string, to: string) => {
		const start = from > trackingSince ? from : trackingSince;
		const end = to < yesterday ? to : yesterday;
		return summarizeTime(member, state.absences, entries, start, end);
	};
	const monthSummary = clip(monthStart, monthEnd);
	const yearSummary = clip(`${year}-01-01`, `${year}-12-31`);
	return {
		monthWorked,
		monthTarget: monthSummary.targetMinutes,
		monthBalance: monthSummary.balanceMinutes,
		yearBalance: yearSummary.balanceMinutes,
		trackingSince,
	};
}

function signed(minutes: number | null): string {
	if (minutes === null) return "–";
	return `${minutes > 0 ? "+" : ""}${formatMinutes(minutes)} h`;
}

function balanceTone(minutes: number | null): string {
	if (!minutes) return "text-stone-600";
	return minutes > 0 ? "text-emerald-700" : "text-red-700";
}

function Metric({ label, value }: { label: string; value: string }) {
	return (
		<section
			aria-label={label}
			className="rounded-xl border border-stone-100 bg-stone-50/60 p-3"
		>
			<div className="text-[10px] font-bold uppercase tracking-[.1em] text-stone-400">
				{label}
			</div>
			<div className="mt-1 text-lg font-bold tracking-tight text-slate-800">
				{value}
			</div>
		</section>
	);
}

function EntryEditor({
	entry,
	members,
	canChooseMember,
	saving,
	onCancel,
	onSave,
}: {
	entry: TimeEntry;
	members: Member[];
	canChooseMember: boolean;
	saving: boolean;
	onCancel: () => void;
	onSave: (entry: TimeEntry) => void;
}) {
	const running = entry.endTime === null && entry.startTime !== "";
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		onSave({
			...entry,
			memberId: String(data.get("memberId") ?? entry.memberId),
			date: String(data.get("date")),
			startTime: String(data.get("startTime")),
			endTime: running ? null : String(data.get("endTime")),
			comment: String(data.get("comment") ?? "").trim(),
		});
	}
	return (
		<Modal
			title={entry.startTime ? "Edit time" : "Add time"}
			eyebrow="Time tracking"
			description={
				running
					? "The timer is still running; stop it to set the end time."
					: "Record a block of working time. Split the day into several entries around breaks."
			}
			onClose={onCancel}
		>
			<form className="grid grid-cols-2 gap-3" onSubmit={submit}>
				{canChooseMember && (
					<div className="col-span-2">
						<Field label="Person">
							<select
								name="memberId"
								defaultValue={entry.memberId}
								className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
							>
								{members.map((member) => (
									<option key={member.id} value={member.id}>
										{member.name}
									</option>
								))}
							</select>
						</Field>
					</div>
				)}
				<div className="col-span-2">
					<Field label="Date">
						<input
							name="date"
							type="date"
							required
							defaultValue={entry.date}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
				</div>
				<Field label="Start">
					<input
						name="startTime"
						type="time"
						required
						defaultValue={entry.startTime}
						className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				{!running && (
					<Field label="End">
						<input
							name="endTime"
							type="time"
							required
							defaultValue={entry.endTime ?? ""}
							className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
						/>
					</Field>
				)}
				<div className="col-span-2">
					<Field label="What was done (optional)">
						<textarea
							name="comment"
							maxLength={500}
							rows={3}
							defaultValue={entry.comment}
							className="rounded-lg border border-stone-200 px-3 py-2 text-sm"
						/>
					</Field>
				</div>
				<div className="col-span-2 flex justify-end gap-2 border-t border-stone-100 pt-3">
					<Button onClick={onCancel}>Cancel</Button>
					<Button primary type="submit" disabled={saving}>
						Save time
					</Button>
				</div>
			</form>
		</Modal>
	);
}

export function TimeView({ orgId, viewer, state, notify }: ViewProps) {
	// The timer records the browser's local date, so "today" must match it.
	const today = localNow().date;
	const queryClient = useQueryClient();
	const [month, setMonth] = useState(today.slice(0, 7));
	const [memberId, setMemberId] = useState(viewer.teamMemberId);
	const [editing, setEditing] = useState<TimeEntry | null>(null);
	const [busy, setBusy] = useState(false);
	const [comment, setComment] = useState("");
	const [now, setNow] = useState(() => new Date());
	const year = month.slice(0, 4);
	const query = useQuery({
		queryKey: ["time", orgId, year],
		queryFn: () =>
			fetchTime(orgId, { from: `${year}-01-01`, to: `${year}-12-31` }),
		refetchInterval: 60_000,
	});

	useEffect(() => {
		const timer = window.setInterval(() => setNow(new Date()), 15_000);
		return () => window.clearInterval(timer);
	}, []);

	const entries = query.data?.entries ?? [];
	const running = query.data?.running ?? null;
	const members = state.team.filter(
		(member) =>
			member.active || entries.some((entry) => entry.memberId === member.id),
	);
	const member = state.team.find((candidate) => candidate.id === memberId);
	const self = state.team.find(
		(candidate) => candidate.id === viewer.teamMemberId,
	);

	async function act(action: () => Promise<unknown>, message: string | null) {
		setBusy(true);
		try {
			const result = await action();
			const notice =
				result && typeof result === "object" && "notice" in result
					? (result.notice as string | null)
					: null;
			if (notice || message) notify(notice ?? message ?? "");
			await queryClient.invalidateQueries({ queryKey: ["time", orgId] });
			return true;
		} catch (error) {
			notify(errorMessage(error), true);
			return false;
		} finally {
			setBusy(false);
		}
	}

	const todayEntries = entries.filter(
		(entry) => entry.memberId === viewer.teamMemberId && entry.date === today,
	);
	const todayWorked =
		todayEntries.reduce((total, entry) => total + entryMinutes(entry), 0) +
		(running ? runningMinutes(running, now) : 0);
	const todayTarget = self ? targetMinutes(self, state.absences, today) : null;

	const monthStart = `${month}-01`;
	const monthEnd = lastDayOfMonth(month);
	const shown = entries
		.filter(
			(entry) =>
				entry.memberId === memberId &&
				entry.date >= monthStart &&
				entry.date <= monthEnd,
		)
		.sort(
			(left, right) =>
				right.date.localeCompare(left.date) ||
				left.startTime.localeCompare(right.startTime),
		);
	const days = [...new Set(shown.map((entry) => entry.date))];
	const balances = member
		? balancesFor(member, state, entries, month, today)
		: null;

	return (
		<>
			<PageHeading
				eyebrow="People · Time"
				title="Time tracking"
				subtitle="Start and stop the timer as you work, or add and correct time by hand. Overtime is measured against the weekly hours in each person's contract."
			/>
			<div className="grid gap-4">
				<Panel
					title="Timer"
					subtitle={`Today, ${formatDate(today, { weekday: "long", month: "long", day: "numeric" })}`}
				>
					<div className="flex flex-wrap items-center gap-4">
						<section aria-label="Today" className="min-w-[180px]">
							<div className="text-3xl font-bold tracking-tight text-slate-800">
								{formatMinutes(todayWorked)} h
							</div>
							<div className="mt-1 text-xs text-stone-500">
								{todayTarget === null
									? "No contract hours set"
									: `of ${formatMinutes(todayTarget)} h expected today`}
							</div>
						</section>
						{running ? (
							<div className="flex flex-1 flex-wrap items-center justify-end gap-3">
								<div
									role="status"
									aria-label="Timer running"
									className="flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800"
								>
									<span className="h-2 w-2 animate-pulse rounded-full bg-emerald-600" />
									Running since {running.startTime}
									{running.date !== today && ` on ${formatDate(running.date)}`}{" "}
									· {formatMinutes(runningMinutes(running, now))} h
								</div>
								<Button onClick={() => setEditing(running)}>Edit</Button>
								<Button
									primary
									disabled={busy}
									onClick={() =>
										void act(
											() => stopTimer(orgId, localNow()),
											"Timer stopped.",
										)
									}
								>
									Stop timer
								</Button>
							</div>
						) : (
							<form
								className="flex flex-1 flex-wrap items-center justify-end gap-2"
								onSubmit={(event) => {
									event.preventDefault();
									void act(
										() =>
											startTimer(orgId, {
												...localNow(),
												comment: comment.trim(),
											}),
										"Timer started.",
									).then((started) => started && setComment(""));
								}}
							>
								<input
									value={comment}
									onChange={(event) => setComment(event.currentTarget.value)}
									maxLength={500}
									aria-label="What are you working on? (optional)"
									placeholder="What are you working on? (optional)"
									className="h-10 min-w-[220px] flex-1 rounded-lg border border-stone-200 px-3 text-sm"
								/>
								<Button primary type="submit" disabled={busy}>
									<Icon name="timer" size={14} />
									Start timer
								</Button>
							</form>
						)}
					</div>
				</Panel>

				<Panel
					title="Overview"
					subtitle="Balances run from the first tracked day of the year through yesterday. Absences count as worked for the share of the day they cover."
				>
					<div className="mb-4 flex flex-wrap items-end gap-3">
						<Field label="Month">
							<input
								type="month"
								value={month}
								onChange={(event) =>
									event.currentTarget.value &&
									setMonth(event.currentTarget.value)
								}
								className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
							/>
						</Field>
						{viewer.isAdmin && (
							<Field label="Person">
								<select
									value={memberId}
									onChange={(event) => setMemberId(event.currentTarget.value)}
									className="h-10 rounded-lg border border-stone-200 bg-white px-3 text-sm"
								>
									{members.map((candidate) => (
										<option key={candidate.id} value={candidate.id}>
											{candidate.name}
										</option>
									))}
								</select>
							</Field>
						)}
					</div>
					{balances && member && (
						<>
							<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
								<Metric
									label="Worked this month"
									value={`${formatMinutes(balances.monthWorked)} h`}
								/>
								<Metric
									label="Expected to date"
									value={
										balances.monthTarget === null
											? "–"
											: `${formatMinutes(balances.monthTarget)} h`
									}
								/>
								<Metric
									label="Month balance"
									value={signed(balances.monthBalance)}
								/>
								<Metric
									label={`Overtime ${year}`}
									value={signed(balances.yearBalance)}
								/>
							</div>
							{member.weeklyHours === null && (
								<p className="mt-3 text-xs text-amber-800">
									{member.name} has no weekly hours yet. Set them on the Team &
									absences page to calculate overtime.
								</p>
							)}
						</>
					)}
					{viewer.isAdmin && (
						<div className="mt-5 overflow-x-auto">
							<table className="w-full min-w-[560px] text-left text-xs">
								<caption className="mb-2 text-left text-[11px] font-bold uppercase tracking-[.12em] text-stone-500">
									Team ·{" "}
									{formatDate(monthStart, { month: "long", year: "numeric" })}
								</caption>
								<thead className="text-[10px] uppercase tracking-wide text-stone-400">
									<tr>
										<th className="py-2 font-semibold">Person</th>
										<th className="py-2 font-semibold">Contract</th>
										<th className="py-2 font-semibold">Worked</th>
										<th className="py-2 font-semibold">Expected</th>
										<th className="py-2 font-semibold">Month</th>
										<th className="py-2 font-semibold">Overtime {year}</th>
									</tr>
								</thead>
								<tbody>
									{members.map((candidate) => {
										const row = balancesFor(
											candidate,
											state,
											entries,
											month,
											today,
										);
										return (
											<tr
												key={candidate.id}
												className="border-t border-stone-100"
											>
												<td className="py-2 font-semibold text-slate-700">
													{candidate.name}
												</td>
												<td className="py-2 text-stone-500">
													{candidate.weeklyHours === null
														? "–"
														: `${candidate.weeklyHours} h/week`}
												</td>
												<td className="py-2">
													{formatMinutes(row.monthWorked)} h
												</td>
												<td className="py-2">
													{row.monthTarget === null
														? "–"
														: `${formatMinutes(row.monthTarget)} h`}
												</td>
												<td
													className={`py-2 font-semibold ${balanceTone(row.monthBalance)}`}
												>
													{signed(row.monthBalance)}
												</td>
												<td
													className={`py-2 font-semibold ${balanceTone(row.yearBalance)}`}
												>
													{signed(row.yearBalance)}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					)}
				</Panel>

				<Panel
					title={`Entries · ${member?.name ?? ""}`}
					subtitle={formatDate(monthStart, { month: "long", year: "numeric" })}
				>
					<div className="mb-3 flex justify-end">
						<Button
							primary
							onClick={() =>
								setEditing({
									id: "",
									memberId,
									date: month === today.slice(0, 7) ? today : monthStart,
									startTime: "",
									endTime: "",
									comment: "",
								})
							}
						>
							<Icon name="plus" size={14} />
							Add time
						</Button>
					</div>
					{query.isLoading ? (
						<EmptyState>Loading time entries…</EmptyState>
					) : days.length ? (
						<div className="grid gap-3">
							{days.map((date) => {
								const dayEntries = shown.filter((entry) => entry.date === date);
								const worked = dayEntries.reduce(
									(total, entry) => total + entryMinutes(entry),
									0,
								);
								const target = member
									? targetMinutes(member, state.absences, date)
									: null;
								return (
									<section
										key={date}
										aria-label={formatDate(date, {
											weekday: "long",
											month: "long",
											day: "numeric",
										})}
									>
										<div className="mb-1.5 flex items-baseline justify-between text-xs">
											<h3 className="font-bold text-slate-700">
												{formatDate(date, {
													weekday: "short",
													month: "short",
													day: "numeric",
												})}
											</h3>
											<span className="text-stone-500">
												{formatMinutes(worked)} h
												{target !== null && ` of ${formatMinutes(target)} h`}
											</span>
										</div>
										<div className="grid gap-1.5">
											{dayEntries.map((entry) => (
												<article
													key={entry.id}
													aria-label={`${entry.date} ${entry.startTime}–${entry.endTime ?? "running"}`}
													className="flex items-start justify-between gap-3 rounded-lg border border-stone-100 bg-white p-2.5"
												>
													<div className="min-w-0">
														<div className="text-xs font-semibold text-slate-700">
															{entry.startTime}–{entry.endTime ?? "running"}
															<span className="ml-2 font-normal text-stone-500">
																{entry.endTime
																	? `${formatMinutes(entryMinutes(entry))} h`
																	: "Timer running"}
															</span>
														</div>
														{entry.comment && (
															<p className="mt-1 whitespace-pre-line text-[11px] text-stone-500">
																{entry.comment}
															</p>
														)}
													</div>
													<div className="flex gap-1">
														<IconButton
															icon="edit"
															label="Edit time"
															onClick={() => setEditing(entry)}
														/>
														<IconButton
															icon="trash"
															label="Remove time"
															danger
															onClick={() => {
																if (!window.confirm("Remove this time entry?"))
																	return;
																void act(
																	() => deleteTimeEntry(orgId, entry.id),
																	"Time entry removed.",
																);
															}}
														/>
													</div>
												</article>
											))}
										</div>
									</section>
								);
							})}
						</div>
					) : (
						<EmptyState>
							No time recorded for {nameOf(state, memberId)} in this month.
						</EmptyState>
					)}
				</Panel>
			</div>
			{editing && (
				<EntryEditor
					key={editing.id || "new"}
					entry={editing}
					members={members}
					canChooseMember={viewer.isAdmin && !editing.id}
					saving={busy}
					onCancel={() => setEditing(null)}
					onSave={(entry) => {
						const isNew = !entry.id;
						void act(
							() =>
								saveTimeEntry(
									orgId,
									{ ...entry, id: entry.id || `time-${crypto.randomUUID()}` },
									isNew,
								),
							isNew ? "Time added." : "Time updated.",
						).then((saved) => saved && setEditing(null));
					}}
				/>
			)}
		</>
	);
}
