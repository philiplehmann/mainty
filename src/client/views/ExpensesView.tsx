import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import type {
  Expense,
  ExpenseStatus,
  MaintenanceState,
} from "../../shared/types";
import {
  Badge,
  Button,
  Card,
  CardFooter,
  CardHeader,
  Checkbox,
  Columns,
  EmptyState,
  Field,
  FileInput,
  FilterTabs,
  FormActions,
  FormGrid,
  formatDate,
  IconButton,
  Input,
  Modal,
  PageHeader,
  Panel,
  Select,
  Stack,
  Stat,
  StatGrid,
  Textarea,
  type Tone,
} from "../components/ui";
import {
  deleteExpense,
  fetchExpenses,
  receiptUrl,
  reviewExpense,
  saveExpense,
} from "../lib/api";
import { downloadCsv } from "../lib/csv";
import { errorMessage, nameOf, type ViewProps } from "./shared";

const currencies = ["CHF", "EUR", "USD", "GBP"];

const statusLabels: Record<ExpenseStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  reimbursed: "Reimbursed",
};

const statusTone: Record<ExpenseStatus, Tone> = {
  pending: "amber",
  approved: "blue",
  rejected: "red",
  reimbursed: "green",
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
        <Field label="Person" wide>
          <Select name="memberId" defaultValue={viewerMemberId}>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Date">
        <Input
          name="date"
          type="date"
          required
          defaultValue={expense?.date ?? today}
        />
      </Field>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Field label="Amount">
          <Input
            name="amount"
            required
            inputMode="decimal"
            pattern="\d{1,7}([.,]\d{1,2})?"
            placeholder="0.00"
            defaultValue={
              expense ? (expense.amountCents / 100).toFixed(2) : undefined
            }
          />
        </Field>
        <Field label="Currency">
          <Select name="currency" defaultValue={expense?.currency ?? "CHF"}>
            {currencies.map((currency) => (
              <option key={currency}>{currency}</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Comment" wide>
        <Textarea
          name="comment"
          required
          maxLength={500}
          rows={2}
          defaultValue={expense?.comment}
          placeholder="What was it for?"
        />
      </Field>
      <Field
        wide
        label={expense?.receipt ? "Replace receipt" : "Receipt"}
        hint="PDF, JPEG, PNG, WebP or HEIC, up to 10 MB."
      >
        <FileInput
          name="receipt"
          accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic"
        />
      </Field>
      {expense?.receipt && (
        <Checkbox
          name="removeReceipt"
          value="true"
          label={`Remove ${expense.receipt.name}`}
          className="col-span-full"
        />
      )}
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
        onSubmit={(event) => {
          event.preventDefault();
          onReview("rejected", note.trim());
        }}
      >
        <FormGrid>
          <Field label="Reason">
            <Textarea
              required
              maxLength={500}
              rows={3}
              value={note}
              onChange={(event) => setNote(event.currentTarget.value)}
            />
          </Field>
          <FormActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button variant="danger" type="submit" disabled={saving}>
              Reject expense
            </Button>
          </FormActions>
        </FormGrid>
      </form>
    </Modal>
  );
}

const reviewMessages: Record<ExpenseStatus, string> = {
  pending: "Expense set back to pending.",
  approved: "Expense approved.",
  rejected: "Expense rejected.",
  reimbursed: "Expense marked as reimbursed.",
};

function ExpenseCard({
  expense,
  name,
  showName,
  receiptHref,
  canChange,
  canReview,
  onEdit,
  onRemove,
  onReview,
}: {
  expense: Expense;
  name: string;
  showName: boolean;
  receiptHref: string;
  canChange: boolean;
  canReview: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onReview: (status: ExpenseStatus) => void;
}) {
  const { status } = expense;
  return (
    <Card
      as="article"
      aria-label={`${name} · ${formatMoney(expense.amountCents, expense.currency)} · ${expense.date}`}
      tone={status === "pending" ? "attention" : "default"}
    >
      <CardHeader
        title={formatMoney(expense.amountCents, expense.currency)}
        badges={<Badge tone={statusTone[status]}>{statusLabels[status]}</Badge>}
        actions={
          canChange && (
            <>
              <IconButton icon="edit" label="Edit expense" onClick={onEdit} />
              <IconButton
                icon="trash"
                label="Remove expense"
                danger
                onClick={onRemove}
              />
            </>
          )
        }
      >
        <span className="text-[11px]">
          {formatDate(expense.date, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
          {showName && ` · ${name}`}
        </span>
        <span className="whitespace-pre-line text-slate-700">
          {expense.comment}
        </span>
        {expense.reviewNote && (
          <span className="text-[11px] font-semibold text-red-700">
            {expense.reviewNote}
          </span>
        )}
        {expense.receipt ? (
          <a
            href={receiptHref}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] font-semibold text-emerald-800 underline"
          >
            Receipt: {expense.receipt.name} ({formatBytes(expense.receipt.size)}
            )
          </a>
        ) : (
          <span className="text-[11px] text-amber-700">No receipt</span>
        )}
      </CardHeader>
      {canReview && (
        <CardFooter>
          {status !== "approved" && status !== "reimbursed" && (
            <Button size="sm" icon="check" onClick={() => onReview("approved")}>
              Approve
            </Button>
          )}
          {status === "approved" && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onReview("reimbursed")}
            >
              Mark reimbursed
            </Button>
          )}
          {status !== "rejected" && status !== "reimbursed" && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => onReview("rejected")}
            >
              Reject…
            </Button>
          )}
          {status !== "pending" && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onReview("pending")}
            >
              Reset to pending
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  );
}

const route = getRouteApi("/o/$slug/expenses");

export function ExpensesView({ org, viewer, state, today, notify }: ViewProps) {
  const queryClient = useQueryClient();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const filter = search.status ?? "all";
  const setFilter = (value: ExpenseStatus | "all") =>
    void navigate({
      search: { status: value === "all" ? undefined : value },
      replace: true,
    });
  const [exportMonth, setExportMonth] = useState(today.slice(0, 7));
  const [editing, setEditing] = useState<Expense | null>(null);
  const [rejecting, setRejecting] = useState<Expense | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ["expenses", org],
    queryFn: () => fetchExpenses(org),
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
      await queryClient.invalidateQueries({ queryKey: ["expenses", org] });
      await queryClient.invalidateQueries({ queryKey: ["audit", org] });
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

  /** "CHF 12.50 · EUR 3.00" for the expenses with this status. */
  function totalsFor(status: ExpenseStatus): string {
    const sums = new Map<string, number>();
    for (const expense of expenses)
      if (expense.status === status)
        sums.set(
          expense.currency,
          (sums.get(expense.currency) ?? 0) + expense.amountCents,
        );
    return sums.size
      ? [...sums]
          .map(([currency, cents]) => formatMoney(cents, currency))
          .join(" · ")
      : "–";
  }

  return (
    <>
      <PageHeader
        eyebrow="Records · Expenses"
        title="Expenses"
        actions={
          <>
            <Field label="Export month">
              <Input
                type="month"
                required
                value={exportMonth}
                onChange={(event) => setExportMonth(event.currentTarget.value)}
              />
            </Field>
            <Button
              disabled={!query.isSuccess || !exportMonth}
              onClick={() => {
                const records = shown.filter((expense) =>
                  expense.date.startsWith(`${exportMonth}-`),
                );
                const totals = new Map<string, number>();
                for (const expense of records)
                  totals.set(
                    expense.currency,
                    (totals.get(expense.currency) ?? 0) + expense.amountCents,
                  );
                downloadCsv(`expenses-${exportMonth}-${filter}.csv`, [
                  ["Member", "Date", "Amount", "Currency", "Status", "Comment"],
                  ...records.map((expense) => [
                    nameOf(state, expense.memberId),
                    expense.date,
                    (expense.amountCents / 100).toFixed(2),
                    expense.currency,
                    expense.status,
                    expense.comment,
                  ]),
                  ...[...totals].map(([currency, cents]) => [
                    "Total",
                    "",
                    (cents / 100).toFixed(2),
                    currency,
                    "",
                    "",
                  ]),
                ]);
              }}
            >
              Export CSV
            </Button>
          </>
        }
        subtitle="Submit out-of-pocket costs with a receipt. Administrators approve or reject them and mark them reimbursed once paid."
      />
      <StatGrid>
        <Stat
          icon="receipt"
          tone="amber"
          label="waiting for review"
          value={totalsFor("pending")}
        />
        <Stat
          icon="check"
          tone="blue"
          label="approved, not yet paid"
          value={totalsFor("approved")}
        />
        <Stat
          icon="repeat"
          tone="green"
          label="reimbursed"
          value={
            expenses.filter((expense) => expense.status === "reimbursed").length
          }
        />
      </StatGrid>
      <Columns
        main={
          <Panel
            title={viewer.isAdmin ? "All expenses" : "Your expenses"}
            subtitle="Newest first."
          >
            <div className="mb-3">
              <FilterTabs
                label="Filter by status"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all" as const, label: "All" },
                  ...(Object.keys(statusLabels) as ExpenseStatus[]).map(
                    (status) => ({
                      value: status,
                      label: statusLabels[status],
                      count: expenses.filter(
                        (expense) => expense.status === status,
                      ).length,
                    }),
                  ),
                ]}
              />
            </div>
            {query.isLoading ? (
              <EmptyState>Loading expenses…</EmptyState>
            ) : shown.length ? (
              <Stack gap="sm">
                {shown.map((expense) => (
                  <ExpenseCard
                    key={expense.id}
                    expense={expense}
                    name={nameOf(state, expense.memberId)}
                    showName={viewer.isAdmin}
                    receiptHref={receiptUrl(org, expense.id)}
                    canChange={canChange(expense)}
                    canReview={viewer.isAdmin}
                    onEdit={() => setEditing(expense)}
                    onRemove={() => {
                      if (
                        !window.confirm("Remove this expense and its receipt?")
                      )
                        return;
                      void act(
                        () => deleteExpense(org, expense.id),
                        "Expense removed.",
                      );
                    }}
                    onReview={(status) =>
                      status === "rejected"
                        ? setRejecting(expense)
                        : void act(
                            () =>
                              reviewExpense(org, expense.id, {
                                status,
                                note: "",
                              }),
                            reviewMessages[status],
                          )
                    }
                  />
                ))}
              </Stack>
            ) : (
              <EmptyState>No expenses here yet.</EmptyState>
            )}
          </Panel>
        }
        aside={
          <Panel
            title="Submit an expense"
            subtitle="Receipts are stored privately."
          >
            <form
              aria-label="Submit an expense"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                const form = event.currentTarget;
                void act(
                  () => saveExpense(org, formDataWithoutEmptyFile(form)),
                  "Expense submitted.",
                ).then((saved) => saved && form.reset());
              }}
            >
              <FormGrid columns={2}>
                <ExpenseFields
                  members={members}
                  viewerIsAdmin={viewer.isAdmin}
                  viewerMemberId={viewer.teamMemberId}
                  today={today}
                />
                <FormActions divider={false}>
                  <Button variant="primary" type="submit" disabled={busy}>
                    Submit expense
                  </Button>
                </FormActions>
              </FormGrid>
            </form>
          </Panel>
        }
      />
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
            onSubmit={(event) => {
              event.preventDefault();
              const data = formDataWithoutEmptyFile(event.currentTarget);
              void act(
                () => saveExpense(org, data, editing.id),
                "Expense updated.",
              ).then((saved) => saved && setEditing(null));
            }}
          >
            <FormGrid columns={2}>
              <ExpenseFields
                expense={editing}
                members={members}
                viewerIsAdmin={viewer.isAdmin}
                viewerMemberId={viewer.teamMemberId}
                today={today}
              />
              <FormActions>
                <Button onClick={() => setEditing(null)}>Cancel</Button>
                <Button variant="primary" type="submit" disabled={busy}>
                  Save expense
                </Button>
              </FormActions>
            </FormGrid>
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
              () => reviewExpense(org, rejecting.id, { status, note }),
              "Expense rejected.",
            ).then((saved) => saved && setRejecting(null))
          }
        />
      )}
    </>
  );
}
