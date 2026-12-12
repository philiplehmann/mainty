import { useState } from "react";
import type { ExpenseReview } from "../../../shared/api/expenses";
import type { Expense, MaintenanceState } from "../../../shared/types";
import { Button, FormActions, FormGrid, Modal } from "../../components/ui";
import { schemaValidator, submitForm, useAppForm } from "../../lib/app-form";
import { formatMoney, plainName } from "../../org/format";

interface RejectFormValues {
  note: string;
}

function rejectionFromForm(values: RejectFormValues): ExpenseReview {
  return { status: "rejected", note: values.note.trim() };
}

export function ReviewDialog({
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
