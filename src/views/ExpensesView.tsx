import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import {
	Button,
	EmptyState,
	Field,
	formatDate,
	IconButton,
	Modal,
	PageHeading,
	Panel,
} from "../components/ui";
import {
	deleteExpense,
	fetchExpenses,
	receiptUrl,
	reviewExpense,
	saveExpense,
} from "../lib/api";
import type { Expense, ExpenseStatus, MaintenanceState } from "../types";
import { errorMessage, nameOf, type ViewProps } from "./shared";

const currencies = ["CHF", "EUR", "USD", "GBP"];

const statusLabels: Record<ExpenseStatus, string> = {
	pending: "Pending",
	approved: "Approved",
	rejected: "Rejected",
	reimbursed: "Reimbursed",
};

const statusTone: Record<ExpenseStatus, string> = {
	pending: "bg-amber-100 text-amber-800",
	approved: "bg-blue-100 text-blue-800",
	rejected: "bg-red-100 text-red-800",
	reimbursed: "bg-emerald-100 text-emerald-800",
};

function formatMoney(cents: number, currency: string): string {
	return new Intl.NumberFormat("de-CH", {
		style: "currency",
		currency,
	}).format(cents / 100);
}

function formatBytes(bytes: number): string {
	return bytes < 1024 * 1024
		? `${Math.max(1, Math.round(bytes / 1024))} KB`
		: `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Drops an empty file input so the server doesn't see an empty upload. */
function formDataWithoutEmptyFile(form: HTMLFormElement): FormData {
	const data = new FormData(form);
	const file = data.get("receipt");
	if (!(file instanceof File) || file.size === 0) data.delete("receipt");
	return data;
}

function ExpenseFields({
	expense,
	members,
	viewerIsAdmin,
	viewerMemberId,
	today,
}: {
	expense?: Expense;
	members: MaintenanceState["team"];
	viewerIsAdmin: boolean;
	viewerMemberId: string;
	today: string;
}) {
	return (
		<>
			{viewerIsAdmin && !expense && (
				<div className="col-span-2">
					<Field label="Person">
						<select
							name="memberId"
							defaultValue={viewerMemberId}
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
			<Field label="Date">
				<input
					name="date"
					type="date"
					required
					defaultValue={expense?.date ?? today}
					className="h-10 rounded-lg border border-stone-200 px-3 text-sm"
				/>
			</Field>
			<div className="grid grid-cols-[1fr_auto] gap-2">
				<Field label="Amount">
					<input
						name="amount"
						required
						inputMode="decimal"
						pattern="\d{1,7}([.,]\d{1,2})?"
						placeholder="0.00"
						defaultValue={
							expense ? (expense.amountCents / 100).toFixed(2) : undefined
						}
						className="h-10 min-w-0 rounded-lg border border-stone-200 px-3 text-sm"
					/>
				</Field>
				<Field label="Currency">
					<select
						name="currency"
						defaultValue={expense?.currency ?? "CHF"}
						className="h-10 rounded-lg border border-stone-200 bg-white px-2 text-sm"
					>
						{currencies.map((currency) => (
							<option key={currency}>{currency}</option>
						))}
					</select>
				</Field>
			</div>
			<div className="col-span-2">
				<Field label="Comment">
					<textarea
						name="comment"
						required
						maxLength={500}
						rows={2}
						defaultValue={expense?.comment}
						placeholder="What was it for?"
						className="rounded-lg border border-stone-200 px-3 py-2 text-sm"
					/>
				</Field>
			</div>
			<div className="col-span-2">
				<Field
					label={expense?.receipt ? "Replace receipt" : "Receipt"}
					hint="PDF, JPEG, PNG, WebP or HEIC, up to 10 MB."
				>
					<input
						name="receipt"
						type="file"
						accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic"
						className="text-xs text-stone-600 file:mr-3 file:rounded-md file:border file:border-stone-200 file:bg-white file:px-2.5 file:py-1.5 file:text-xs file:font-semibold"
					/>
				</Field>
				{expense?.receipt && (
					<label className="mt-2 flex items-center gap-1.5 text-xs text-stone-600">
						<input
							type="checkbox"
							name="removeReceipt"
							value="true"
							className="accent-emerald-700"
						/>
						Remove {expense.receipt.name}
					</label>
				)}
			</div>
		</>
	);
}

function ReviewDialog({
	expense,
	state,
	saving,
	onCancel,
	onReview,
}: {
	expense: Expense;
	state: MaintenanceState;
	saving: boolean;
	onCancel: () => void;
	onReview: (status: ExpenseStatus, note: string) => void;
}) {
	const [note, setNote] = useState(expense.reviewNote);
	return (
		<Modal
			title="Reject expense"
			eyebrow="Expenses"
			description={`${nameOf(state, expense.memberId)} · ${formatMoney(expense.amountCents, expense.currency)} · ${expense.comment}`}
			onClose={onCancel}
		>
			<form
				className="grid gap-3"
				onSubmit={(event) => {
					event.preventDefault();
					onReview("rejected", note.trim());
				}}
			>
				<Field label="Reason">
					<textarea
						required
						maxLength={500}
						rows={3}
						value={note}
						onChange={(event) => setNote(event.currentTarget.value)}
						className="rounded-lg border border-stone-200 px-3 py-2 text-sm"
					/>
				</Field>
				<div className="flex justify-end gap-2 border-t border-stone-100 pt-3">
					<Button onClick={onCancel}>Cancel</Button>
					<Button primary type="submit" disabled={saving}>
						Reject expense
					</Button>
				</div>
			</form>
		</Modal>
	);
}

export function ExpensesView({
	orgId,
	viewer,
	state,
	today,
	notify,
}: ViewProps) {
	const queryClient = useQueryClient();
	const [filter, setFilter] = useState<ExpenseStatus | "all">("all");
	const [editing, setEditing] = useState<Expense | null>(null);
	const [rejecting, setRejecting] = useState<Expense | null>(null);
	const [busy, setBusy] = useState(false);
	const query = useQuery({
		queryKey: ["expenses", orgId],
		queryFn: () => fetchExpenses(orgId),
	});
	const expenses = query.data?.expenses ?? [];
	const members = state.team.filter((member) => member.active);
	const shown =
		filter === "all"
			? expenses
			: expenses.filter((expense) => expense.status === filter);

	async function act(action: () => Promise<unknown>, message: string) {
		setBusy(true);
		try {
			await action();
			notify(message);
			await queryClient.invalidateQueries({ queryKey: ["expenses", orgId] });
			await queryClient.invalidateQueries({ queryKey: ["audit", orgId] });
			return true;
		} catch (error) {
			notify(errorMessage(error), true);
			return false;
		} finally {
			setBusy(false);
		}
	}

	function canChange(expense: Expense): boolean {
		return (
			viewer.isAdmin ||
			(expense.memberId === viewer.teamMemberId &&
				(expense.status === "pending" || expense.status === "rejected"))
		);
	}

	const totals = new Map<string, number>();
	for (const expense of expenses)
		if (expense.status === "pending" || expense.status === "approved") {
			const key = `${statusLabels[expense.status]} · ${expense.currency}`;
			totals.set(key, (totals.get(key) ?? 0) + expense.amountCents);
		}

	return (
		<>
			<PageHeading
				eyebrow="People · Expenses"
				title="Expenses"
				subtitle="Submit out-of-pocket costs with a receipt. Administrators approve or reject them and mark them reimbursed once paid."
			/>
			<div className="team-columns grid grid-cols-[minmax(0,.9fr)_minmax(0,1.1fr)] items-start gap-4">
				<Panel
					title="Submit an expense"
					subtitle="Receipts are stored privately."
				>
					<form
						aria-label="Submit an expense"
						className="grid grid-cols-2 gap-3"
						onSubmit={(event: FormEvent<HTMLFormElement>) => {
							event.preventDefault();
							const form = event.currentTarget;
							void act(
								() => saveExpense(orgId, formDataWithoutEmptyFile(form)),
								"Expense submitted.",
							).then((saved) => saved && form.reset());
						}}
					>
						<ExpenseFields
							members={members}
							viewerIsAdmin={viewer.isAdmin}
							viewerMemberId={viewer.teamMemberId}
							today={today}
						/>
						<div className="col-span-2 flex justify-end">
							<Button primary type="submit" disabled={busy}>
								Submit expense
							</Button>
						</div>
					</form>
				</Panel>
				<Panel
					title={viewer.isAdmin ? "All expenses" : "Your expenses"}
					subtitle={
						totals.size
							? [...totals]
									.map(
										([key, cents]) =>
											`${key.split(" · ")[0]}: ${formatMoney(cents, key.split(" · ")[1])}`,
									)
									.join(" · ")
							: "Nothing waiting for review or payment."
					}
				>
					<fieldset className="mb-3 flex flex-wrap gap-1.5 border-0 p-0">
						<legend className="sr-only">Filter by status</legend>
						{(["all", ...Object.keys(statusLabels)] as const).map((status) => (
							<button
								key={status}
								type="button"
								aria-pressed={filter === status}
								onClick={() => setFilter(status as ExpenseStatus | "all")}
								className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${filter === status ? "border-emerald-700 bg-emerald-700 text-white" : "border-stone-200 text-stone-600 hover:bg-stone-50"}`}
							>
								{status === "all"
									? "All"
									: statusLabels[status as ExpenseStatus]}
							</button>
						))}
					</fieldset>
					{query.isLoading ? (
						<EmptyState>Loading expenses…</EmptyState>
					) : shown.length ? (
						<div className="grid gap-2">
							{shown.map((expense) => (
								<article
									key={expense.id}
									aria-label={`${nameOf(state, expense.memberId)} · ${formatMoney(expense.amountCents, expense.currency)} · ${expense.date}`}
									className="grid gap-2 rounded-lg border border-stone-100 bg-white p-3"
								>
									<div className="flex items-start justify-between gap-3">
										<div className="min-w-0">
											<div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-700">
												{formatMoney(expense.amountCents, expense.currency)}
												<span
													className={`rounded-full px-2 py-0.5 text-[9px] font-bold ${statusTone[expense.status]}`}
												>
													{statusLabels[expense.status]}
												</span>
											</div>
											<div className="mt-1 text-[11px] text-stone-500">
												{formatDate(expense.date, {
													month: "short",
													day: "numeric",
													year: "numeric",
												})}
												{viewer.isAdmin &&
													` · ${nameOf(state, expense.memberId)}`}
											</div>
											<p className="mt-1 whitespace-pre-line text-xs text-stone-600">
												{expense.comment}
											</p>
											{expense.reviewNote && (
												<p className="mt-1 text-[11px] font-semibold text-red-700">
													{expense.reviewNote}
												</p>
											)}
											{expense.receipt ? (
												<a
													href={receiptUrl(orgId, expense.id)}
													target="_blank"
													rel="noreferrer"
													className="mt-1.5 inline-block text-[11px] font-semibold text-emerald-700 underline"
												>
													Receipt: {expense.receipt.name} (
													{formatBytes(expense.receipt.size)})
												</a>
											) : (
												<p className="mt-1.5 text-[11px] text-amber-700">
													No receipt
												</p>
											)}
										</div>
										{canChange(expense) && (
											<div className="flex gap-1">
												<IconButton
													icon="edit"
													label="Edit expense"
													onClick={() => setEditing(expense)}
												/>
												<IconButton
													icon="trash"
													label="Remove expense"
													danger
													onClick={() => {
														if (
															!window.confirm(
																"Remove this expense and its receipt?",
															)
														)
															return;
														void act(
															() => deleteExpense(orgId, expense.id),
															"Expense removed.",
														);
													}}
												/>
											</div>
										)}
									</div>
									{viewer.isAdmin && (
										<div className="flex flex-wrap gap-1.5 border-t border-stone-100 pt-2">
											{expense.status !== "approved" &&
												expense.status !== "reimbursed" && (
													<Button
														onClick={() =>
															void act(
																() =>
																	reviewExpense(orgId, expense.id, {
																		status: "approved",
																		note: "",
																	}),
																"Expense approved.",
															)
														}
													>
														Approve
													</Button>
												)}
											{expense.status === "approved" && (
												<Button
													primary
													onClick={() =>
														void act(
															() =>
																reviewExpense(orgId, expense.id, {
																	status: "reimbursed",
																	note: "",
																}),
															"Expense marked as reimbursed.",
														)
													}
												>
													Mark reimbursed
												</Button>
											)}
											{expense.status !== "rejected" &&
												expense.status !== "reimbursed" && (
													<Button onClick={() => setRejecting(expense)}>
														Reject…
													</Button>
												)}
											{expense.status !== "pending" && (
												<Button
													onClick={() =>
														void act(
															() =>
																reviewExpense(orgId, expense.id, {
																	status: "pending",
																	note: "",
																}),
															"Expense set back to pending.",
														)
													}
												>
													Reset to pending
												</Button>
											)}
										</div>
									)}
								</article>
							))}
						</div>
					) : (
						<EmptyState>No expenses here yet.</EmptyState>
					)}
				</Panel>
			</div>
			{editing && (
				<Modal
					title="Edit expense"
					eyebrow="Expenses"
					description={
						!viewer.isAdmin && editing.status === "rejected"
							? "Saving sends the expense back for review."
							: "Update the details or the receipt."
					}
					onClose={() => setEditing(null)}
				>
					<form
						aria-label="Edit expense"
						className="grid grid-cols-2 gap-3"
						onSubmit={(event) => {
							event.preventDefault();
							const data = formDataWithoutEmptyFile(event.currentTarget);
							void act(
								() => saveExpense(orgId, data, editing.id),
								"Expense updated.",
							).then((saved) => saved && setEditing(null));
						}}
					>
						<ExpenseFields
							expense={editing}
							members={members}
							viewerIsAdmin={viewer.isAdmin}
							viewerMemberId={viewer.teamMemberId}
							today={today}
						/>
						<div className="col-span-2 flex justify-end gap-2 border-t border-stone-100 pt-3">
							<Button onClick={() => setEditing(null)}>Cancel</Button>
							<Button primary type="submit" disabled={busy}>
								Save expense
							</Button>
						</div>
					</form>
				</Modal>
			)}
			{rejecting && (
				<ReviewDialog
					expense={rejecting}
					state={state}
					saving={busy}
					onCancel={() => setRejecting(null)}
					onReview={(status, note) =>
						void act(
							() => reviewExpense(orgId, rejecting.id, { status, note }),
							"Expense rejected.",
						).then((saved) => saved && setRejecting(null))
					}
				/>
			)}
		</>
	);
}
