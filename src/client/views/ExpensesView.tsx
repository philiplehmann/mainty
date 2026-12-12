import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { expenseStatusLabels } from "../../shared/expenses";
import type {
  Expense,
  ExpenseRequestKind,
  ExpenseStatus,
} from "../../shared/types";
import {
  ChangeRequestDialog,
  DeclineRequestDialog,
} from "../components/expense-requests";
import {
  Button,
  Columns,
  EmptyState,
  FilterTabs,
  Hint,
  Modal,
  PageHeader,
  Panel,
  Stack,
} from "../components/ui";
import {
  decideExpenseRequest,
  fetchExchangeRates,
  fetchExpenses,
  requestExpenseChange,
  reviewExpense,
  saveExpense,
} from "../lib/api";
import { keys } from "../lib/queries";
import { useDirtyForm } from "../lib/unsaved";
import { useAction } from "../lib/use-action";
import { activeMembers } from "../org/format";
import { ExpenseForm } from "./expenses/ExpenseForm";
import { ExpenseItem } from "./expenses/ExpenseItem";
import { ExpenseTotals } from "./expenses/ExpenseTotals";
import { previewer } from "./expenses/preview";
import { ReportDialog } from "./expenses/ReportDialog";
import { ReviewDialog } from "./expenses/ReviewDialog";
import type { ViewProps } from "./shared";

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
      <ExpenseTotals
        expenses={expenses}
        preview={preview}
        exchange={exchange}
        base={base}
        ratesPending={ratesQuery.isPending}
      />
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
                  <ExpenseItem
                    key={expense.id}
                    org={org}
                    viewer={viewer}
                    state={state}
                    expense={expense}
                    preview={preview.one(expense)}
                    act={act}
                    onEdit={() => setEditing(expense)}
                    onReject={() => setRejecting(expense)}
                    onAsk={(kind) => setAsking({ expense, kind })}
                    onDecline={() => setDeclining(expense)}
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
