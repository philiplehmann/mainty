import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import { type ExchangeRates, previewInBase } from "../../shared/currency";
import type {
  Expense,
  ExpenseRequestKind,
  ExpenseStatus,
  MaintenanceState,
} from "../../shared/types";
import { CurrencySelect } from "../components/CurrencySelect";
import {
  ChangeRequestDialog,
  claimedCents,
  DeclineRequestDialog,
  PendingRequest,
  Repayments,
} from "../components/expense-requests";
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
  FormError,
  FormGrid,
  formatDate,
  Hint,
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
  decideExpenseRequest,
  deleteExpense,
  type ExpenseReportFormat,
  fetchExchangeRates,
  fetchExpenseReport,
  fetchExpenses,
  fileUrl,
  markRepaymentRepaid,
  requestExpenseChange,
  reviewExpense,
  saveExpense,
  withdrawExpenseRequest,
} from "../lib/api";
import { downloadBlob } from "../lib/csv";
import { useDirtyForm } from "../lib/unsaved";
import { formatMoney } from "../org/format";
import { errorMessage, nameOf, type ViewProps } from "./shared";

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
  defaultCurrency,
  currencies,
  today,
}: {
  expense?: Expense;
  members: MaintenanceState["team"];
  viewerIsAdmin: boolean;
  viewerMemberId: string;
  defaultCurrency: string;
  /** The organization's expense currencies. */
  currencies: readonly string[];
  today: string;
}) {
  // The default first; an expense keeps a currency the organization dropped.
  const codes = [
    ...new Set([defaultCurrency, ...currencies, expense?.currency ?? ""]),
  ].filter(Boolean);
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
          <CurrencySelect
            name="currency"
            className="max-w-48"
            codes={codes}
            defaultValue={expense?.currency ?? defaultCurrency}
          />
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
  onReview: (
    status: ExpenseStatus,
    note: string,
    onError: (message: string) => void,
  ) => void;
}) {
  const [note, setNote] = useState(expense.reviewNote);
  const [error, setError] = useState("");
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
          setError("");
          onReview("rejected", note.trim(), setError);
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
          {error && <FormError>{error}</FormError>}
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

const reportFormats: {
  value: ExpenseReportFormat;
  label: string;
  hint: string;
  finance?: boolean;
}[] = [
  {
    value: "xlsx",
    label: "Excel (.xlsx)",
    hint: "One row per expense, plus totals per currency and status.",
  },
  {
    value: "pdf",
    label: "PDF",
    hint: "A printable list with totals, for approval or filing.",
  },
  {
    value: "csv",
    label: "CSV",
    hint: "One row per expense, for spreadsheets and other systems.",
  },
  {
    value: "pain001",
    label: "Bank payment file (ISO 20022 pain.001)",
    hint: "Pays approved expenses: one transfer per person and currency, to the IBAN on their member page. Upload it to e-banking; then mark the expenses reimbursed.",
    finance: true,
  },
  {
    value: "datev",
    label: "DATEV posting batch (EXTF)",
    hint: "Approved and reimbursed expenses as DATEV postings, within one fiscal year and currency.",
    finance: true,
  },
  {
    value: "xbrl-gl",
    label: "XBRL Global Ledger",
    hint: "Approved and reimbursed expenses as journal entries in the XBRL GL 2016 standard.",
    finance: true,
  },
  {
    value: "journal",
    label: "Accounting journal CSV (bexio, Abacus, Banana)",
    hint: "Approved and reimbursed expenses with debit and credit account, for your accounting software's import.",
    finance: true,
  },
];

/** First and last day of the month that contains `date`. */
function monthOf(date: string): { from: string; to: string } {
  const [year, month] = date.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = date.slice(0, 7);
  return {
    from: `${prefix}-01`,
    to: `${prefix}-${String(last).padStart(2, "0")}`,
  };
}

function ReportDialog({
  org,
  members,
  viewerIsAdmin,
  today,
  status,
  onClose,
}: {
  org: string;
  members: MaintenanceState["team"];
  viewerIsAdmin: boolean;
  today: string;
  status: ExpenseStatus | "all";
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [format, setFormat] = useState<ExpenseReportFormat>("xlsx");
  const month = monthOf(today);
  const chosen = reportFormats.find((option) => option.value === format);
  return (
    <Modal
      title="Create expense report"
      eyebrow="Expenses"
      description={
        viewerIsAdmin
          ? "Reports for a period, or files for your bank and accounting. Bank and bookkeeping details are set under Settings and on each member page."
          : "A report of your own expenses, with totals per currency and status."
      }
      onClose={onClose}
    >
      <form
        aria-label="Create expense report"
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          const data = new FormData(event.currentTarget);
          const value = (key: string) =>
            String(data.get(key) ?? "") || undefined;
          const from = value("from");
          const to = value("to");
          if (from && to && from > to) {
            setError("The start date must not be after the end date.");
            return;
          }
          setBusy(true);
          fetchExpenseReport(org, {
            format,
            executionDate:
              format === "pain001" ? value("executionDate") : undefined,
            from,
            to,
            status: value("status") as ExpenseStatus | undefined,
            memberId: value("memberId"),
          })
            .then(({ blob, name }) => {
              downloadBlob(name, blob);
              onClose();
            })
            .catch((failure: unknown) => setError(errorMessage(failure)))
            .finally(() => setBusy(false));
        }}
      >
        <FormGrid columns={2}>
          <Field label="From">
            <Input name="from" type="date" defaultValue={month.from} />
          </Field>
          <Field label="To">
            <Input name="to" type="date" defaultValue={month.to} />
          </Field>
          <Field label="Status">
            <Select name="status" defaultValue={status === "all" ? "" : status}>
              <option value="">All statuses</option>
              {(Object.keys(statusLabels) as ExpenseStatus[]).map((value) => (
                <option key={value} value={value}>
                  {statusLabels[value]}
                </option>
              ))}
            </Select>
          </Field>
          {viewerIsAdmin && (
            <Field label="Person">
              <Select name="memberId" defaultValue="">
                <option value="">Everyone</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                    {member.active ? "" : " (inactive)"}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Format" wide hint={chosen?.hint}>
            <Select
              name="format"
              value={format}
              onChange={(event) =>
                setFormat(event.currentTarget.value as ExpenseReportFormat)
              }
            >
              <optgroup label="Reports">
                {reportFormats
                  .filter((option) => !option.finance)
                  .map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
              </optgroup>
              {viewerIsAdmin && (
                <optgroup label="Payment and accounting">
                  {reportFormats
                    .filter((option) => option.finance)
                    .map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                </optgroup>
              )}
            </Select>
          </Field>
          {format === "pain001" && (
            <Field label="Pay on" hint="The requested execution date.">
              <Input
                name="executionDate"
                type="date"
                required
                min={today}
                defaultValue={today}
              />
            </Field>
          )}
          {error && <FormError>{error}</FormError>}
          <FormActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {busy ? "Creating…" : "Download report"}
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

/** Rough conversions into the organization's currency, never exact amounts. */
function previewer(exchange: ExchangeRates | null, base: string) {
  return {
    one(expense: Expense): string | null {
      if (!exchange || expense.currency === base) return null;
      const cents = previewInBase(
        expense.amountCents,
        expense.currency,
        exchange,
      );
      return cents === null ? null : `≈ ${formatMoney(cents, base)}`;
    },
    total(expenses: Expense[]): string | null {
      if (!exchange || expenses.every((expense) => expense.currency === base))
        return null;
      let cents = 0;
      const missing = new Set<string>();
      for (const expense of expenses) {
        const converted = previewInBase(
          expense.amountCents,
          expense.currency,
          exchange,
        );
        if (converted === null) missing.add(expense.currency);
        else cents += converted;
      }
      return `≈ ${formatMoney(cents, base)} in total${missing.size ? ` (without ${[...missing].join(", ")})` : ""}`;
    },
  };
}

const previewNote =
  "Preview only: converted at reference rates, not the amount to reimburse.";

function ExpenseCard({
  expense,
  preview,
  name,
  showName,
  receiptHref,
  canChange,
  canRemove,
  canReview,
  onEdit,
  onRemove,
  onReview,
  details,
  requestActions,
}: {
  expense: Expense;
  /** "≈ CHF 10.00" for an expense in another currency. */
  preview: string | null;
  name: string;
  showName: boolean;
  /** Null when there is no receipt, or the viewer may not open it. */
  receiptHref: string | null;
  canChange: boolean;
  /** Team members can withdraw an expense only until it is approved. */
  canRemove: boolean;
  canReview: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onReview: (status: ExpenseStatus) => void;
  /** A pending request and amounts owed back. */
  details?: ReactNode;
  /** Buttons for asking to remove or lower the expense. */
  requestActions?: ReactNode;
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
              {canRemove && (
                <IconButton
                  icon="trash"
                  label="Remove expense"
                  danger
                  onClick={onRemove}
                />
              )}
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
        {preview && (
          <span className="text-[11px] text-stone-500" title={previewNote}>
            {preview} (preview)
          </span>
        )}
        <span className="whitespace-pre-line text-slate-700">
          {expense.comment}
        </span>
        {expense.reviewNote && (
          <span className="text-[11px] font-semibold text-red-700">
            {expense.reviewNote}
          </span>
        )}
        {expense.receipt && receiptHref ? (
          <a
            href={receiptHref}
            target="_blank"
            rel="noreferrer"
            className="text-[11px] font-semibold text-emerald-800 underline"
          >
            Receipt: {expense.receipt.name} ({formatBytes(expense.receipt.size)}
            )
          </a>
        ) : expense.receipt ? (
          <span className="text-[11px] text-stone-500">
            Receipt: {expense.receipt.name} (expenses are turned off for you, so
            you can't open it)
          </span>
        ) : (
          <span className="text-[11px] text-amber-700">No receipt</span>
        )}
        {details}
      </CardHeader>
      {(canReview || requestActions) && (
        <CardFooter>
          {requestActions}
          {canReview && status !== "approved" && status !== "reimbursed" && (
            <Button size="sm" icon="check" onClick={() => onReview("approved")}>
              Approve
            </Button>
          )}
          {canReview && status === "approved" && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onReview("reimbursed")}
            >
              Mark reimbursed
            </Button>
          )}
          {canReview && status !== "rejected" && status !== "reimbursed" && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => onReview("rejected")}
            >
              Reject…
            </Button>
          )}
          {canReview && status !== "pending" && (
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
  const [reporting, setReporting] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [rejecting, setRejecting] = useState<Expense | null>(null);
  const [asking, setAsking] = useState<{
    expense: Expense;
    kind: ExpenseRequestKind;
  } | null>(null);
  const [declining, setDeclining] = useState<Expense | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [editError, setEditError] = useState("");
  const submitForm = useDirtyForm();
  const query = useQuery({
    queryKey: ["expenses", org],
    queryFn: () => fetchExpenses(org),
  });
  const expenses = query.data?.expenses ?? [];
  const base = viewer.organizationCurrency;
  const ratesQuery = useQuery({
    queryKey: ["exchange-rates", org, base],
    queryFn: () => fetchExchangeRates(org),
    staleTime: 60 * 60 * 1000,
    enabled: expenses.some((expense) => expense.currency !== base),
  });
  const exchange = ratesQuery.data?.exchangeRates ?? null;
  const preview = previewer(exchange, base);
  const members = state.team.filter((member) => member.active);
  const shown =
    filter === "all"
      ? expenses
      : expenses.filter((expense) => expense.status === filter);

  async function act(
    action: () => Promise<unknown>,
    message: string,
    onError?: (message: string) => void,
  ) {
    setBusy(true);
    try {
      await action();
      notify(message);
      await queryClient.invalidateQueries({ queryKey: ["expenses", org] });
      await queryClient.invalidateQueries({ queryKey: ["audit", org] });
      return true;
    } catch (error) {
      if (onError) onError(errorMessage(error));
      else notify(errorMessage(error), true);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function canChange(expense: Expense): boolean {
    return (
      viewer.isAdmin ||
      (expense.memberId === viewer.teamMemberId &&
        expense.status !== "reimbursed")
    );
  }

  /** What the viewer may ask for: approved ones removed, paid ones also lowered. */
  function requestKinds(expense: Expense): ExpenseRequestKind[] {
    if (expense.changeRequest || claimedCents(expense) <= 0) return [];
    const own = expense.memberId === viewer.teamMemberId;
    if (expense.status === "reimbursed" && (own || viewer.isAdmin))
      return ["remove", "reduce"];
    // Administrators remove an unpaid expense directly.
    if (expense.status === "approved" && own && !viewer.isAdmin)
      return ["remove"];
    return [];
  }

  function canRemove(expense: Expense): boolean {
    return (
      viewer.isAdmin ||
      (expense.memberId === viewer.teamMemberId &&
        (expense.status === "pending" || expense.status === "rejected"))
    );
  }

  /** "CHF 12.50 · EUR 3.00" for the expenses with this status, with a preview total. */
  function totalsFor(status: ExpenseStatus): ReactNode {
    const matching = expenses.filter((expense) => expense.status === status);
    const sums = new Map<string, number>();
    for (const expense of matching)
      sums.set(
        expense.currency,
        (sums.get(expense.currency) ?? 0) + expense.amountCents,
      );
    if (!sums.size) return "–";
    const total = preview.total(matching);
    return (
      <>
        {[...sums]
          .map(([currency, cents]) => formatMoney(cents, currency))
          .join(" · ")}
        {total && (
          <span
            className="block text-[11px] font-normal text-stone-500"
            title={previewNote}
          >
            {total} (preview)
          </span>
        )}
      </>
    );
  }

  const foreign = expenses.some((expense) => expense.currency !== base);

  return (
    <>
      <PageHeader
        eyebrow="Records · Expenses"
        title="Expenses"
        actions={
          <Button icon="receipt" onClick={() => setReporting(true)}>
            Create report
          </Button>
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
          value={totalsFor("reimbursed")}
        />
      </StatGrid>
      {foreign && !ratesQuery.isPending && (
        <div className="mt-2">
          <Hint>
            {exchange
              ? `Amounts marked ≈ are a rough preview in ${base}, converted at reference rates from ${formatDate(exchange.date, { month: "short", day: "numeric", year: "numeric" })}. They are not an exact exchange: reimburse the amount actually paid.`
              : `A preview in ${base} isn't available right now.`}
          </Hint>
        </div>
      )}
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
                    preview={preview.one(expense)}
                    name={nameOf(state, expense.memberId)}
                    showName={viewer.isAdmin}
                    receiptHref={
                      // Receipts need the viewer's own expenses feature, which
                      // administrators may lack while reviewing others.
                      viewer.ownFeatures.includes("expenses")
                        ? fileUrl(org, expense.receipt?.fileId)
                        : null
                    }
                    canChange={canChange(expense)}
                    canRemove={canRemove(expense)}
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
                    details={
                      <>
                        <PendingRequest
                          expense={expense}
                          canDecide={viewer.isAdmin}
                          canWithdraw={
                            expense.memberId === viewer.teamMemberId ||
                            viewer.isAdmin
                          }
                          onAccept={() => {
                            const request = expense.changeRequest;
                            if (!request) return;
                            void act(
                              () =>
                                decideExpenseRequest(
                                  org,
                                  expense.id,
                                  request.id,
                                  {
                                    accept: true,
                                    note: "",
                                  },
                                ),
                              "Request accepted.",
                            );
                          }}
                          onDecline={() => setDeclining(expense)}
                          onWithdraw={() => {
                            const request = expense.changeRequest;
                            if (!request) return;
                            void act(
                              () =>
                                withdrawExpenseRequest(
                                  org,
                                  expense.id,
                                  request.id,
                                ),
                              "Request withdrawn.",
                            );
                          }}
                        />
                        <Repayments
                          expense={expense}
                          canSettle={viewer.isAdmin}
                          onRepaid={(repayment) =>
                            void act(
                              () =>
                                markRepaymentRepaid(
                                  org,
                                  expense.id,
                                  repayment.id,
                                ),
                              "Marked as paid back.",
                            )
                          }
                        />
                      </>
                    }
                    requestActions={requestKinds(expense).map((kind) => (
                      <Button
                        key={kind}
                        size="sm"
                        variant="ghost"
                        onClick={() => setAsking({ expense, kind })}
                      >
                        {kind === "remove"
                          ? "Request removal…"
                          : "Request lower amount…"}
                      </Button>
                    ))}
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
              {...submitForm.formProps}
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                const form = event.currentTarget;
                setSubmitError("");
                void act(
                  () => saveExpense(org, formDataWithoutEmptyFile(form)),
                  "Expense submitted.",
                  setSubmitError,
                ).then((saved) => {
                  if (!saved) return;
                  form.reset();
                  submitForm.reset();
                });
              }}
            >
              <FormGrid columns={2}>
                <ExpenseFields
                  members={members}
                  viewerIsAdmin={viewer.isAdmin}
                  viewerMemberId={viewer.teamMemberId}
                  defaultCurrency={viewer.organizationCurrency}
                  currencies={viewer.organizationCurrencies}
                  today={today}
                />
                {submitError && <FormError>{submitError}</FormError>}
                <FormActions divider={false}>
                  {submitForm.dirty && (
                    <Hint className="mr-auto self-center">
                      Not submitted yet
                    </Hint>
                  )}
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
              : !viewer.isAdmin && editing.status === "approved"
                ? "This expense is approved. Changing it sends it back for approval."
                : "Update the details or the receipt."
          }
          onClose={() => {
            setEditing(null);
            setEditError("");
          }}
        >
          <form
            aria-label="Edit expense"
            onSubmit={(event) => {
              event.preventDefault();
              setEditError("");
              const data = formDataWithoutEmptyFile(event.currentTarget);
              void act(
                () => saveExpense(org, data, editing.id),
                "Expense updated.",
                setEditError,
              ).then((saved) => saved && setEditing(null));
            }}
          >
            <FormGrid columns={2}>
              <ExpenseFields
                expense={editing}
                members={members}
                viewerIsAdmin={viewer.isAdmin}
                viewerMemberId={viewer.teamMemberId}
                defaultCurrency={viewer.organizationCurrency}
                currencies={viewer.organizationCurrencies}
                today={today}
              />
              {editError && <FormError>{editError}</FormError>}
              <FormActions>
                <Button
                  onClick={() => {
                    setEditing(null);
                    setEditError("");
                  }}
                >
                  Cancel
                </Button>
                <Button variant="primary" type="submit" disabled={busy}>
                  Save expense
                </Button>
              </FormActions>
            </FormGrid>
          </form>
        </Modal>
      )}
      {reporting && (
        <ReportDialog
          org={org}
          members={state.team}
          viewerIsAdmin={viewer.isAdmin}
          today={today}
          status={filter}
          onClose={() => setReporting(false)}
        />
      )}
      {asking && (
        <ChangeRequestDialog
          expense={asking.expense}
          kind={asking.kind}
          saving={busy}
          onCancel={() => setAsking(null)}
          onSubmit={(body, onError) =>
            void act(
              () => requestExpenseChange(org, asking.expense.id, body),
              "Request sent.",
              onError,
            ).then((saved) => saved && setAsking(null))
          }
        />
      )}
      {declining?.changeRequest && (
        <DeclineRequestDialog
          expense={declining}
          saving={busy}
          onCancel={() => setDeclining(null)}
          onDecline={(note, onError) => {
            const request = declining.changeRequest;
            if (!request) return;
            void act(
              () =>
                decideExpenseRequest(org, declining.id, request.id, {
                  accept: false,
                  note,
                }),
              "Request declined.",
              onError,
            ).then((saved) => saved && setDeclining(null));
          }}
        />
      )}
      {rejecting && (
        <ReviewDialog
          expense={rejecting}
          state={state}
          saving={busy}
          onCancel={() => setRejecting(null)}
          onReview={(status, note, onError) =>
            void act(
              () => reviewExpense(org, rejecting.id, { status, note }),
              "Expense rejected.",
              onError,
            ).then((saved) => saved && setRejecting(null))
          }
        />
      )}
    </>
  );
}
