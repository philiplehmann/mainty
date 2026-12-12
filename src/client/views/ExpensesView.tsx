import { useStore } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import type {
  ExpenseReportQuery,
  ExpenseReview,
} from "../../shared/api/expenses";
import {
  claimedCents,
  type ExchangeRates,
  previewInBase,
} from "../../shared/currency";
import { monthBounds } from "../../shared/dates";
import {
  canChangeExpense,
  canRemoveExpense,
  canReviewTo,
  expenseStatusLabels,
  financeFormats,
  type ReportFormat,
  reportFormats,
  requestableKinds,
} from "../../shared/expenses";
import { canManageMember } from "../../shared/permissions";
import type {
  Expense,
  ExpenseRequestKind,
  ExpenseStatus,
  MaintenanceState,
} from "../../shared/types";
import { CurrencySelect } from "../components/CurrencySelect";
import {
  ChangeRequestDialog,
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
  Columns,
  EmptyState,
  Field,
  FileInput,
  FilterTabs,
  FormActions,
  FormGrid,
  formatDate,
  Hint,
  IconButton,
  Modal,
  PageHeader,
  Panel,
  Stack,
  Stat,
  StatGrid,
  type Tone,
} from "../components/ui";
import {
  decideExpenseRequest,
  deleteExpense,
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
import {
  schemaValidator,
  shownError,
  submitForm,
  useAppForm,
} from "../lib/app-form";
import { downloadBlob } from "../lib/csv";
import { keys } from "../lib/queries";
import { useDirtyForm } from "../lib/unsaved";
import { useAction } from "../lib/use-action";
import { activeMembers, formatMoney, plainName } from "../org/format";
import { errorMessage, type ViewProps } from "./shared";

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

interface ExpenseFormValues {
  memberId: string;
  date: string;
  amount: string;
  currency: string;
  comment: string;
  receipt: File | null;
  removeReceipt: boolean;
}

/** The form's text fields, which the shared form schema checks. */
function expenseFromForm(values: ExpenseFormValues): Record<string, string> {
  return {
    ...(values.memberId ? { memberId: values.memberId } : {}),
    date: values.date,
    amount: values.amount.trim(),
    currency: values.currency,
    comment: values.comment.trim(),
    ...(values.removeReceipt ? { removeReceipt: "true" } : {}),
  };
}

/** The multipart body: the text fields plus the receipt, unless it's empty. */
function expenseData(values: ExpenseFormValues): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(expenseFromForm(values)))
    data.set(key, value);
  if (values.receipt && values.receipt.size > 0)
    data.set("receipt", values.receipt);
  return data;
}

function ExpenseForm({
  label,
  testId,
  expense,
  members,
  viewerIsAdmin,
  viewerMemberId,
  defaultCurrency,
  currencies,
  today,
  saving,
  formProps,
  divider,
  actions,
  submitLabel,
  onSave,
  onSaved,
}: {
  label: string;
  /** The form's `data-testid`, for end-to-end tests. */
  testId: string;
  expense?: Expense;
  members: MaintenanceState["team"];
  viewerIsAdmin: boolean;
  viewerMemberId: string;
  defaultCurrency: string;
  /** The organization's expense currencies. */
  currencies: readonly string[];
  today: string;
  saving: boolean;
  formProps?: ReturnType<typeof useDirtyForm>["formProps"];
  divider?: boolean;
  /** Shown before the submit button. */
  actions?: ReactNode;
  submitLabel: string;
  /** Resolves to whether the expense was saved. */
  onSave: (
    data: FormData,
    onError: (message: string) => void,
  ) => Promise<boolean>;
  onSaved?: () => void;
}) {
  const receipt = expense?.receipt;
  const [error, setError] = useState("");
  /** A new key clears the file input, which React can't control. */
  const [receiptInput, setReceiptInput] = useState(0);
  const form = useAppForm({
    defaultValues: {
      memberId: viewerIsAdmin && !expense ? viewerMemberId : "",
      date: expense?.date ?? today,
      amount: expense ? (expense.amountCents / 100).toFixed(2) : "",
      currency: expense?.currency ?? defaultCurrency,
      comment: expense?.comment ?? "",
      receipt: null,
      removeReceipt: false,
    } as ExpenseFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ExpenseModel.form,
        expenseFromForm,
        {
          check: (values) => ({
            amount: values.amount.trim()
              ? undefined
              : "Enter an amount between 0.01 and 1,000,000.",
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value, formApi }) => {
      setError("");
      if (!(await onSave(expenseData(value), setError))) return;
      formApi.reset();
      setReceiptInput((key) => key + 1);
      onSaved?.();
    },
  });
  const submitted = useStore(
    form.store,
    (state) => state.submissionAttempts > 0,
  );
  // The default first; an expense keeps a currency the organization dropped.
  const codes = [
    ...new Set([defaultCurrency, ...currencies, expense?.currency ?? ""]),
  ].filter(Boolean);
  return (
    <form
      aria-label={label}
      data-testid={testId}
      {...formProps}
      noValidate
      onSubmit={submitForm(form)}
    >
      <FormGrid columns={2}>
        {viewerIsAdmin && !expense && (
          <form.AppField name="memberId">
            {(field) => (
              <field.SelectField label="Person" wide>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </field.SelectField>
            )}
          </form.AppField>
        )}
        <form.AppField name="date">
          {(field) => <field.TextField label="Date" type="date" />}
        </form.AppField>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <form.AppField name="amount">
            {(field) => (
              <field.TextField
                label="Amount"
                inputMode="decimal"
                placeholder="0.00"
                testId="expense-amount"
              />
            )}
          </form.AppField>
          <form.Field name="currency">
            {(field) => (
              <Field
                label="Currency"
                error={shownError(field.state.meta, submitted)}
              >
                <CurrencySelect
                  name="currency"
                  data-testid="expense-currency"
                  className="max-w-48"
                  codes={codes}
                  value={field.state.value}
                  onChange={(event) =>
                    field.handleChange(event.currentTarget.value)
                  }
                  onBlur={field.handleBlur}
                />
              </Field>
            )}
          </form.Field>
        </div>
        <form.AppField name="comment">
          {(field) => (
            <field.TextareaField
              label="Comment"
              wide
              rows={2}
              placeholder="What was it for?"
              testId="expense-comment"
            />
          )}
        </form.AppField>
        <form.Field name="receipt">
          {(field) => (
            <Field
              wide
              label={receipt ? "Replace receipt" : "Receipt"}
              hint="PDF, JPEG, PNG, WebP or HEIC, up to 10 MB."
            >
              <FileInput
                key={receiptInput}
                name="receipt"
                data-testid="expense-receipt"
                accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,.heic"
                onChange={(event) =>
                  field.handleChange(event.currentTarget.files?.[0] ?? null)
                }
                onBlur={field.handleBlur}
              />
            </Field>
          )}
        </form.Field>
        {receipt && (
          <form.AppField name="removeReceipt">
            {(field) => (
              <field.CheckboxField
                label={`Remove ${receipt.name}`}
                className="col-span-full"
              />
            )}
          </form.AppField>
        )}
        <form.AppForm>
          <form.FormErrors error={error} testId="expense-error" />
          <FormActions divider={divider}>
            {actions}
            <form.SubmitButton disabled={saving} testId="expense-save">
              {submitLabel}
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </FormGrid>
    </form>
  );
}

interface RejectFormValues {
  note: string;
}

function rejectionFromForm(values: RejectFormValues): ExpenseReview {
  return { status: "rejected", note: values.note.trim() };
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
  onReview: (review: ExpenseReview, onError: (message: string) => void) => void;
}) {
  const [error, setError] = useState("");
  const form = useAppForm({
    defaultValues: { note: expense.reviewNote } as RejectFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ExpenseModel.review,
        rejectionFromForm,
        {
          check: (values) => ({
            note: values.note.trim()
              ? undefined
              : "Say why the expense is rejected.",
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      onReview(rejectionFromForm(value), setError);
    },
  });
  return (
    <Modal
      title="Reject expense"
      eyebrow="Expenses"
      description={`${plainName(state, expense.memberId)} · ${formatMoney(expense.amountCents, expense.currency)} · ${expense.comment}`}
      onClose={onCancel}
    >
      <form noValidate onSubmit={submitForm(form)}>
        <FormGrid>
          <form.AppField name="note">
            {(field) => <field.TextareaField label="Reason" rows={3} />}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onCancel}>Cancel</Button>
              <Button variant="danger" type="submit" disabled={saving}>
                Reject expense
              </Button>
            </FormActions>
          </form.AppForm>
        </FormGrid>
      </form>
    </Modal>
  );
}

/** How each report format is offered; `financeFormats` are for administrators. */
const reportOptions: Record<ReportFormat, { label: string; hint: string }> = {
  xlsx: {
    label: "Excel (.xlsx)",
    hint: "One row per expense, plus totals per currency and status.",
  },
  pdf: {
    label: "PDF",
    hint: "A printable list with totals, for approval or filing.",
  },
  csv: {
    label: "CSV",
    hint: "One row per expense, for spreadsheets and other systems.",
  },
  pain001: {
    label: "Bank payment file (ISO 20022 pain.001)",
    hint: "Pays approved expenses: one transfer per person and currency, to the IBAN on their member page. Upload it to e-banking; then mark the expenses reimbursed.",
  },
  datev: {
    label: "DATEV posting batch (EXTF)",
    hint: "Approved and reimbursed expenses as DATEV postings, within one fiscal year and currency.",
  },
  "xbrl-gl": {
    label: "XBRL Global Ledger",
    hint: "Approved and reimbursed expenses as journal entries in the XBRL GL 2016 standard.",
  },
  journal: {
    label: "Accounting journal CSV (bexio, Abacus, Banana)",
    hint: "Approved and reimbursed expenses with debit and credit account, for your accounting software's import.",
  },
};

interface ReportFormValues {
  from: string;
  to: string;
  status: ExpenseStatus | "";
  memberId: string;
  format: ReportFormat;
  executionDate: string;
}

function reportFromForm(values: ReportFormValues): ExpenseReportQuery {
  return {
    format: values.format,
    executionDate:
      values.format === "pain001"
        ? values.executionDate || undefined
        : undefined,
    from: values.from || undefined,
    to: values.to || undefined,
    status: values.status || undefined,
    memberId: values.memberId || undefined,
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
  const [error, setError] = useState("");
  const month = monthBounds(today);
  const form = useAppForm({
    defaultValues: {
      from: month.from,
      to: month.to,
      status: status === "all" ? "" : status,
      memberId: "",
      format: "xlsx",
      executionDate: today,
    } as ReportFormValues,
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.ExpenseModel.report,
        reportFromForm,
        {
          check: (values) => ({
            to:
              values.from && values.to && values.from > values.to
                ? "The start date must not be after the end date."
                : undefined,
            executionDate:
              values.format !== "pain001"
                ? undefined
                : !values.executionDate
                  ? "Choose the day the bank should pay."
                  : values.executionDate < today
                    ? "The payment date must not be in the past."
                    : undefined,
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      setError("");
      return fetchExpenseReport(org, reportFromForm(value))
        .then(({ blob, name }) => {
          downloadBlob(name, blob);
          onClose();
        })
        .catch((failure: unknown) => setError(errorMessage(failure)));
    },
  });
  const format = useStore(form.store, (state) => state.values.format);
  const busy = useStore(form.store, (state) => state.isSubmitting);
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
        data-testid="expense-report-form"
        noValidate
        onSubmit={submitForm(form)}
      >
        <FormGrid columns={2}>
          <form.AppField name="from">
            {(field) => <field.TextField label="From" type="date" />}
          </form.AppField>
          <form.AppField name="to">
            {(field) => <field.TextField label="To" type="date" />}
          </form.AppField>
          <form.AppField name="status">
            {(field) => (
              <field.SelectField label="Status" testId="expense-report-status">
                <option value="">All statuses</option>
                {(Object.keys(expenseStatusLabels) as ExpenseStatus[]).map(
                  (value) => (
                    <option key={value} value={value}>
                      {expenseStatusLabels[value]}
                    </option>
                  ),
                )}
              </field.SelectField>
            )}
          </form.AppField>
          {viewerIsAdmin && (
            <form.AppField name="memberId">
              {(field) => (
                <field.SelectField
                  label="Person"
                  testId="expense-report-person"
                >
                  <option value="">Everyone</option>
                  {members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                      {member.active ? "" : " (inactive)"}
                    </option>
                  ))}
                </field.SelectField>
              )}
            </form.AppField>
          )}
          <form.AppField name="format">
            {(field) => (
              <field.SelectField
                label="Format"
                wide
                hint={reportOptions[format]?.hint}
                testId="expense-report-format"
              >
                <optgroup label="Reports">
                  {reportFormats
                    .filter((value) => !financeFormats.has(value))
                    .map((value) => (
                      <option key={value} value={value}>
                        {reportOptions[value].label}
                      </option>
                    ))}
                </optgroup>
                {viewerIsAdmin && (
                  <optgroup
                    label="Payment and accounting"
                    data-testid="expense-report-finance-formats"
                  >
                    {reportFormats
                      .filter((value) => financeFormats.has(value))
                      .map((value) => (
                        <option key={value} value={value}>
                          {reportOptions[value].label}
                        </option>
                      ))}
                  </optgroup>
                )}
              </field.SelectField>
            )}
          </form.AppField>
          {format === "pain001" && (
            <form.AppField name="executionDate">
              {(field) => (
                <field.TextField
                  label="Pay on"
                  hint="The requested execution date."
                  type="date"
                  testId="expense-report-pay-on"
                />
              )}
            </form.AppField>
          )}
          <form.AppForm>
            <form.FormErrors error={error} />
            <FormActions>
              <Button onClick={onClose}>Cancel</Button>
              <form.SubmitButton testId="expense-report-download">
                {busy ? "Creating…" : "Download report"}
              </form.SubmitButton>
            </FormActions>
          </form.AppForm>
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
      // Keyed by the comment, which tests choose and keep unique.
      testId={`expense-card-${expense.comment}`}
      tone={status === "pending" ? "attention" : "default"}
    >
      <CardHeader
        title={formatMoney(expense.amountCents, expense.currency)}
        badges={
          <Badge tone={statusTone[status]}>{expenseStatusLabels[status]}</Badge>
        }
        actions={
          canChange && (
            <>
              <IconButton
                icon="edit"
                label="Edit expense"
                onClick={onEdit}
                testId="expense-edit"
              />
              {canRemove && (
                <IconButton
                  icon="trash"
                  label="Remove expense"
                  danger
                  onClick={onRemove}
                  testId="expense-remove"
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
            data-testid="expense-receipt-link"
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
          {canReview && canReviewTo(status, "approved") && (
            <Button
              size="sm"
              icon="check"
              data-testid="expense-approve"
              onClick={() => onReview("approved")}
            >
              Approve
            </Button>
          )}
          {canReview && canReviewTo(status, "reimbursed") && (
            <Button
              size="sm"
              variant="primary"
              data-testid="expense-reimburse"
              onClick={() => onReview("reimbursed")}
            >
              Mark reimbursed
            </Button>
          )}
          {canReview && canReviewTo(status, "rejected") && (
            <Button
              size="sm"
              variant="danger"
              onClick={() => onReview("rejected")}
            >
              Reject…
            </Button>
          )}
          {canReview && canReviewTo(status, "pending") && (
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
  const dirtyForm = useDirtyForm();
  const query = useQuery({
    queryKey: keys.expenses(org),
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
  const members = activeMembers(state);
  const shown =
    filter === "all"
      ? expenses
      : expenses.filter((expense) => expense.status === filter);

  const { busy, act } = useAction(notify, [
    keys.expenses(org),
    keys.audit(org),
  ]);

  /** What the viewer may ask for: approved ones removed, paid ones also lowered. */
  function requestKinds(expense: Expense): ExpenseRequestKind[] {
    if (
      expense.changeRequest ||
      claimedCents(expense.amountCents, expense.repayments) <= 0 ||
      !canManageMember(viewer, expense.memberId)
    )
      return [];
    // Administrators remove an unpaid expense directly.
    if (viewer.isAdmin && expense.status === "approved") return [];
    return requestableKinds(expense.status);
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
          <Button
            icon="receipt"
            data-testid="expense-report-create"
            onClick={() => setReporting(true)}
          >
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
          testId="expense-total-pending"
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
        <div className="mt-2" data-testid="expense-preview-hint">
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
                testId="expense-status"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all" as const, label: "All" },
                  ...(Object.keys(expenseStatusLabels) as ExpenseStatus[]).map(
                    (status) => ({
                      value: status,
                      label: expenseStatusLabels[status],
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
                    name={plainName(state, expense.memberId)}
                    showName={viewer.isAdmin}
                    receiptHref={
                      // Receipts need the viewer's own expenses feature, which
                      // administrators may lack while reviewing others.
                      viewer.ownFeatures.includes("expenses")
                        ? fileUrl(org, expense.receipt?.fileId)
                        : null
                    }
                    canChange={canChangeExpense(viewer, expense)}
                    canRemove={canRemoveExpense(viewer, expense)}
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
                        data-testid={`expense-request-${kind}`}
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
            <ExpenseForm
              label="Submit an expense"
              testId="expense-form"
              members={members}
              viewerIsAdmin={viewer.isAdmin}
              viewerMemberId={viewer.teamMemberId}
              defaultCurrency={viewer.organizationCurrency}
              currencies={viewer.organizationCurrencies}
              today={today}
              saving={busy}
              formProps={dirtyForm.formProps}
              divider={false}
              actions={
                dirtyForm.dirty && (
                  <Hint className="mr-auto self-center">Not submitted yet</Hint>
                )
              }
              submitLabel="Submit expense"
              onSave={(data, onError) =>
                act(() => saveExpense(org, data), "Expense submitted.", onError)
              }
              onSaved={dirtyForm.reset}
            />
          </Panel>
        }
      />
      {editing && (
        <Modal
          title="Edit expense"
          eyebrow="Expenses"
          testId="expense-edit-dialog"
          description={
            !viewer.isAdmin && editing.status === "rejected"
              ? "Saving sends the expense back for review."
              : !viewer.isAdmin && editing.status === "approved"
                ? "This expense is approved. Changing it sends it back for approval."
                : "Update the details or the receipt."
          }
          onClose={() => setEditing(null)}
        >
          <ExpenseForm
            label="Edit expense"
            testId="expense-edit-form"
            expense={editing}
            members={members}
            viewerIsAdmin={viewer.isAdmin}
            viewerMemberId={viewer.teamMemberId}
            defaultCurrency={viewer.organizationCurrency}
            currencies={viewer.organizationCurrencies}
            today={today}
            saving={busy}
            actions={<Button onClick={() => setEditing(null)}>Cancel</Button>}
            submitLabel="Save expense"
            onSave={(data, onError) =>
              act(
                () => saveExpense(org, data, editing.id),
                "Expense updated.",
                onError,
              )
            }
            onSaved={() => setEditing(null)}
          />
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
          onDecline={(decision, onError) => {
            const request = declining.changeRequest;
            if (!request) return;
            void act(
              () =>
                decideExpenseRequest(org, declining.id, request.id, decision),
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
          onReview={(review, onError) =>
            void act(
              () => reviewExpense(org, rejecting.id, review),
              "Expense rejected.",
              onError,
            ).then((saved) => saved && setRejecting(null))
          }
        />
      )}
    </>
  );
}
