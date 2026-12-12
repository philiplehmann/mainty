import { useStore } from "@tanstack/react-form";
import { type ReactNode, useState } from "react";
import type { Expense, MaintenanceState } from "../../../shared/types";
import { CurrencySelect } from "../../components/CurrencySelect";
import { Field, FileInput, FormActions, FormGrid } from "../../components/ui";
import {
  schemaValidator,
  shownError,
  submitForm,
  useAppForm,
} from "../../lib/app-form";
import type { useDirtyForm } from "../../lib/unsaved";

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

export function ExpenseForm({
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
