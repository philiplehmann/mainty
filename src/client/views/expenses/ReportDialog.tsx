import { useStore } from "@tanstack/react-form";
import { useState } from "react";
import type { ExpenseReportQuery } from "../../../shared/api/expenses";
import { monthBounds } from "../../../shared/dates";
import {
  expenseStatusLabels,
  financeFormats,
  type ReportFormat,
  reportFormats,
} from "../../../shared/expenses";
import type { ExpenseStatus, MaintenanceState } from "../../../shared/types";
import { Button, FormActions, FormGrid, Modal } from "../../components/ui";
import { fetchExpenseReport } from "../../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { downloadBlob } from "../../lib/csv";
import { errorMessage } from "../shared";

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

export function ReportDialog({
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
