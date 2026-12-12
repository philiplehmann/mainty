import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CurrencyChange } from "../../shared/api/finance";
import { currencyCodes } from "../../shared/currency";
import {
  BIC_PATTERN,
  formatIban,
  isQrIban,
  isValidIban,
  normalizeIban,
} from "../../shared/iban";
import type { FinanceSettings, PaymentDetails } from "../../shared/types";
import {
  deletePaymentDetails,
  fetchFinanceSettings,
  fetchPaymentDetails,
  saveCurrencySettings,
  saveFinanceSettings,
  savePaymentDetails,
} from "../lib/api";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { keys } from "../lib/queries";
import { useDirtyForm } from "../lib/unsaved";
import { useOrg } from "../org/context";
import { errorMessage } from "../views/shared";
import { CurrencySelect, currencyLabel } from "./CurrencySelect";
import {
  Badge,
  Button,
  EmptyState,
  FieldWithAction,
  FormActions,
  FormGrid,
  Hint,
  IconButton,
  Item,
  ItemList,
  Panel,
} from "./ui";

const months = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat("en", { month: "long" }).format(
    new Date(Date.UTC(2026, index, 1)),
  ),
);

/** Text where empty means "not set". */
function optional(value: string): string | null {
  return value.trim() || null;
}

/** A number field where empty means "not set". */
function optionalNumber(value: string): number | null {
  return value.trim() ? Number(value) : null;
}

/** `owner` names whose account it is, as the server's message does. */
function ibanError(value: string, owner: string): string | undefined {
  const iban = normalizeIban(value);
  if (!iban) return undefined;
  if (!isValidIban(iban)) return `Enter a valid IBAN for ${owner}.`;
  if (isQrIban(iban))
    return "A QR-IBAN only takes QR-bill payments; enter the ordinary IBAN of the account.";
  return undefined;
}

function bicError(value: string): string | undefined {
  const bic = value.trim().toUpperCase();
  return bic && !BIC_PATTERN.test(bic)
    ? "Enter a valid BIC with 8 or 11 characters."
    : undefined;
}

/**
 * Runs a form's save with a busy flag: a confirmation on success, the error
 * next to the form on failure, and a warning when leaving with unsaved edits.
 */
function useSaving() {
  const { notify } = useOrg();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { dirty, reset, formProps } = useDirtyForm();
  async function save(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      notify(message);
      reset();
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, dirty, formProps, save };
}

/**
 * The default expense currency and the currencies members choose from;
 * administrators only. Other currencies are previewed in the default.
 */
export function ExpenseCurrenciesPanel() {
  const { org, viewer, saving, state, runMembershipChange } = useOrg();
  const enabled = viewer.organizationCurrencies;
  const addable = currencyCodes.filter((code) => !enabled.includes(code));
  // Reloads the viewer, which carries the currencies for every page.
  const change = (next: CurrencyChange, message: string) =>
    void runMembershipChange(async () => {
      await saveCurrencySettings(org, next);
      return { state };
    }, message);
  return (
    <Panel
      title="Expense currencies"
      subtitle="Members choose from these when they submit an expense. Existing expenses keep their currency."
    >
      <div className="grid gap-5">
        <DefaultCurrencyForm
          key={viewer.organizationCurrency}
          codes={enabled}
          current={viewer.organizationCurrency}
          saving={saving}
          onChange={change}
        />
        <ItemList label="Expense currencies" testId="currency-list">
          {enabled.map((code) => (
            <Item
              key={code}
              testId={`currency-item-${code}`}
              meta={
                code === viewer.organizationCurrency ? (
                  <Badge tone="green">Default</Badge>
                ) : (
                  <IconButton
                    icon="trash"
                    label={`Remove ${code}`}
                    testId="currency-item-remove"
                    danger
                    disabled={saving}
                    onClick={() =>
                      change(
                        {
                          currencies: enabled.filter(
                            (currency) => currency !== code,
                          ),
                        },
                        `${code} removed.`,
                      )
                    }
                  />
                )
              }
            >
              {currencyLabel(code)}
            </Item>
          ))}
        </ItemList>
        <AddCurrencyForm
          key={enabled.join()}
          enabled={enabled}
          codes={addable}
          saving={saving}
          onChange={change}
        />
      </div>
    </Panel>
  );
}

interface CurrencyFormProps {
  codes: readonly string[];
  saving: boolean;
  onChange: (next: CurrencyChange, message: string) => void;
}

function defaultCurrencyFromForm(values: { currency: string }): CurrencyChange {
  return { currency: values.currency };
}

function DefaultCurrencyForm({
  codes,
  current,
  saving,
  onChange,
}: CurrencyFormProps & { current: string }) {
  const form = useAppForm({
    defaultValues: { currency: current },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.FinanceModel.currencies,
        defaultCurrencyFromForm,
        { fields: { currency: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      if (value.currency !== current)
        onChange(
          defaultCurrencyFromForm(value),
          `New expenses now default to ${value.currency}.`,
        );
    },
  });
  return (
    <form noValidate onSubmit={submitForm(form)}>
      <form.Field name="currency">
        {(field) => (
          <FieldWithAction
            label="Default currency"
            hint="Pre-selected for new expenses. Other amounts are previewed in it."
            action={
              <Button
                type="submit"
                disabled={saving}
                data-testid="currency-default-save"
              >
                Change default
              </Button>
            }
          >
            <CurrencySelect
              name={field.name}
              data-testid="currency-default"
              codes={codes}
              value={field.state.value}
              onChange={(event) =>
                field.handleChange(event.currentTarget.value)
              }
              onBlur={field.handleBlur}
            />
          </FieldWithAction>
        )}
      </form.Field>
      <div className="mt-2 empty:hidden">
        <form.AppForm>
          <form.FormErrors />
        </form.AppForm>
      </div>
    </form>
  );
}

function AddCurrencyForm({
  enabled,
  codes,
  saving,
  onChange,
}: CurrencyFormProps & { enabled: readonly string[] }) {
  const addFromForm = (values: { add: string }): CurrencyChange => ({
    currencies: values.add ? [...enabled, values.add] : [...enabled],
  });
  const form = useAppForm({
    defaultValues: { add: codes[0] ?? "" },
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.FinanceModel.currencies,
        addFromForm,
        { fields: { currencies: "" } },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) => {
      if (value.add && !enabled.includes(value.add))
        onChange(addFromForm(value), `${value.add} added.`);
    },
  });
  return (
    <form noValidate onSubmit={submitForm(form)}>
      <form.Field name="add">
        {(field) => (
          <FieldWithAction
            label="Add a currency"
            action={
              <Button
                type="submit"
                disabled={saving}
                data-testid="currency-add-save"
              >
                Add currency
              </Button>
            }
          >
            <CurrencySelect
              name={field.name}
              data-testid="currency-add"
              codes={codes}
              value={field.state.value}
              onChange={(event) =>
                field.handleChange(event.currentTarget.value)
              }
              onBlur={field.handleBlur}
            />
          </FieldWithAction>
        )}
      </form.Field>
      <div className="mt-2 empty:hidden">
        <form.AppForm>
          <form.FormErrors />
        </form.AppForm>
      </div>
    </form>
  );
}

interface FinanceFormValues {
  iban: string;
  bic: string;
  expenseAccount: string;
  payableAccount: string;
  fiscalYearStartMonth: string;
  accountLength: string;
  datevConsultant: string;
  datevClient: string;
}

function financeValues(settings: FinanceSettings): FinanceFormValues {
  return {
    iban: settings.iban ? formatIban(settings.iban) : "",
    bic: settings.bic ?? "",
    expenseAccount: settings.expenseAccount ?? "",
    payableAccount: settings.payableAccount ?? "",
    fiscalYearStartMonth: String(settings.fiscalYearStartMonth),
    accountLength: String(settings.accountLength),
    datevConsultant: settings.datevConsultant?.toString() ?? "",
    datevClient: settings.datevClient?.toString() ?? "",
  };
}

function financeFromForm(values: FinanceFormValues): FinanceSettings {
  return {
    iban: optional(values.iban),
    bic: optional(values.bic),
    expenseAccount: optional(values.expenseAccount),
    payableAccount: optional(values.payableAccount),
    datevConsultant: optionalNumber(values.datevConsultant),
    datevClient: optionalNumber(values.datevClient),
    fiscalYearStartMonth: Number(values.fiscalYearStartMonth),
    accountLength: Number(values.accountLength),
  };
}

/** The organization's paying account and bookkeeping settings; administrators only. */
export function FinanceSettingsPanel() {
  const { org } = useOrg();
  const query = useQuery({
    queryKey: ["finance", org],
    queryFn: () => fetchFinanceSettings(org),
  });
  const settings = query.data?.settings;
  return (
    <Panel
      title="Finance"
      subtitle="Used for bank payment files (ISO 20022 pain.001) and for exports to accounting: DATEV, XBRL GL and the journal CSV."
    >
      {!settings ? (
        <EmptyState>Loading finance settings…</EmptyState>
      ) : (
        <FinanceSettingsForm settings={settings} />
      )}
    </Panel>
  );
}

function FinanceSettingsForm({ settings }: { settings: FinanceSettings }) {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  const { busy, error, dirty, formProps, save } = useSaving();
  const form = useAppForm({
    defaultValues: financeValues(settings),
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.FinanceModel.settings,
        financeFromForm,
        {
          check: (values) => ({
            iban: ibanError(values.iban, "the organization's account"),
            bic: bicError(values.bic),
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) =>
      save(async () => {
        const saved = await saveFinanceSettings(org, financeFromForm(value));
        queryClient.setQueryData(["finance", org], saved);
        form.reset(financeValues(saved.settings));
        await queryClient.invalidateQueries({ queryKey: keys.audit(org) });
      }, "Finance settings saved."),
  });

  return (
    <form
      aria-label="Finance settings"
      data-testid="finance-form"
      noValidate
      onSubmit={submitForm(form)}
      {...formProps}
    >
      <FormGrid columns={2}>
        <form.AppField name="iban">
          {(field) => (
            <field.TextField
              label="Organization IBAN"
              testId="finance-iban"
              hint="The account reimbursements are paid from."
              placeholder="CH93 0076 2011 6238 5295 7"
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="bic">
          {(field) => (
            <field.TextField
              label="Bank BIC"
              hint="Recommended. Required for accounts outside Switzerland and Liechtenstein."
              placeholder="UBSWCHZH80A"
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppField name="expenseAccount">
          {(field) => (
            <field.TextField
              label="Expense account"
              testId="finance-expense-account"
              hint="Debited with each expense, e.g. 6500 (Swiss KMU) or 4660 (SKR03)."
            />
          )}
        </form.AppField>
        <form.AppField name="payableAccount">
          {(field) => (
            <field.TextField
              label="Payable account"
              testId="finance-payable-account"
              hint="Credited: what the organization owes its people, e.g. 2030 or 1755."
            />
          )}
        </form.AppField>
        <form.AppField name="fiscalYearStartMonth">
          {(field) => (
            <field.SelectField label="Fiscal year starts in">
              {months.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </field.SelectField>
          )}
        </form.AppField>
        <form.AppField name="accountLength">
          {(field) => (
            <field.SelectField
              label="Account number length"
              hint="DATEV Sachkontenlänge."
            >
              {[4, 5, 6, 7, 8].map((length) => (
                <option key={length} value={length}>
                  {length} digits
                </option>
              ))}
            </field.SelectField>
          )}
        </form.AppField>
        <form.AppField name="datevConsultant">
          {(field) => (
            <field.TextField
              label="DATEV consultant number"
              testId="finance-datev-consultant"
              hint="Beraternummer."
              type="number"
            />
          )}
        </form.AppField>
        <form.AppField name="datevClient">
          {(field) => (
            <field.TextField
              label="DATEV client number"
              testId="finance-datev-client"
              hint="Mandantennummer."
              type="number"
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.FormErrors error={error} />
          <FormActions>
            {dirty && (
              <Hint className="mr-auto self-center">Unsaved changes</Hint>
            )}
            <form.SubmitButton disabled={busy} testId="finance-save">
              Save finance settings
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </FormGrid>
    </form>
  );
}

interface PaymentFormValues {
  iban: string;
  street: string;
  postalCode: string;
  town: string;
  country: string;
  bic: string;
}

function paymentValues(details: PaymentDetails | null): PaymentFormValues {
  return {
    iban: details ? formatIban(details.iban) : "",
    street: details?.street ?? "",
    postalCode: details?.postalCode ?? "",
    town: details?.town ?? "",
    country: details?.country ?? "CH",
    bic: details?.bic ?? "",
  };
}

function paymentFromForm(values: PaymentFormValues): PaymentDetails {
  return {
    iban: values.iban.trim(),
    bic: optional(values.bic),
    street: optional(values.street),
    postalCode: optional(values.postalCode),
    town: values.town.trim(),
    country: values.country.trim().toUpperCase(),
  };
}

/** Where a member's reimbursements go; the member and administrators only. */
export function PaymentDetailsPanel({
  memberId,
  name,
}: {
  memberId: string;
  name: string;
}) {
  const { org, viewer } = useOrg();
  const query = useQuery({
    queryKey: ["payment-details", org, memberId],
    queryFn: () => fetchPaymentDetails(org, memberId),
  });
  const own = memberId === viewer.teamMemberId;
  return (
    <Panel
      title="Bank details"
      subtitle={`Where ${own ? "your" : `${name}'s`} expense reimbursements are paid. Only ${own ? "you" : name} and administrators can see them.`}
    >
      {query.isLoading ? (
        <EmptyState>Loading bank details…</EmptyState>
      ) : (
        <PaymentDetailsForm
          key={memberId}
          memberId={memberId}
          name={name}
          own={own}
          details={query.data?.details ?? null}
        />
      )}
    </Panel>
  );
}

function PaymentDetailsForm({
  memberId,
  name,
  own,
  details,
}: {
  memberId: string;
  name: string;
  own: boolean;
  details: PaymentDetails | null;
}) {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  const key = ["payment-details", org, memberId];
  const { busy, error, formProps, save } = useSaving();
  const form = useAppForm({
    defaultValues: paymentValues(details),
    validators: {
      onChangeAsync: schemaValidator(
        (m) => m.FinanceModel.paymentDetails,
        paymentFromForm,
        {
          check: (values) => ({
            iban: values.iban.trim()
              ? ibanError(values.iban, name)
              : "The IBAN is required.",
            town: values.town.trim()
              ? undefined
              : "Enter the town: Swiss payment files require it from November 2026.",
            bic: bicError(values.bic),
          }),
        },
      ),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: ({ value }) =>
      save(async () => {
        const saved = await savePaymentDetails(
          org,
          memberId,
          paymentFromForm(value),
        );
        queryClient.setQueryData(key, saved);
        form.reset(paymentValues(saved.details));
        await queryClient.invalidateQueries({ queryKey: keys.audit(org) });
      }, "Bank details saved."),
  });

  return (
    <form
      aria-label="Bank details"
      data-testid="bank-form"
      noValidate
      onSubmit={submitForm(form)}
      {...formProps}
    >
      <FormGrid columns={2}>
        <form.AppField name="iban">
          {(field) => (
            <field.TextField
              label="IBAN"
              wide
              autoComplete="off"
              testId="bank-iban"
            />
          )}
        </form.AppField>
        <form.AppField name="street">
          {(field) => (
            <field.TextField
              label="Street and number"
              wide
              testId="bank-street"
              autoComplete="street-address"
            />
          )}
        </form.AppField>
        <form.AppField name="postalCode">
          {(field) => (
            <field.TextField
              label="Postal code"
              autoComplete="postal-code"
              testId="bank-postal-code"
            />
          )}
        </form.AppField>
        <form.AppField name="town">
          {(field) => (
            <field.TextField
              label="Town"
              autoComplete="address-level2"
              testId="bank-town"
            />
          )}
        </form.AppField>
        <form.AppField name="country">
          {(field) => (
            <field.TextField
              label="Country code"
              hint="Two letters, e.g. CH or DE."
              autoComplete="country"
            />
          )}
        </form.AppField>
        <form.AppField name="bic">
          {(field) => (
            <field.TextField
              label="BIC"
              hint="Only for accounts abroad in other currencies."
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.FormErrors error={error} />
          <FormActions>
            <Hint className="mr-auto self-center">
              Swiss payment files need at least the town and country.
            </Hint>
            {details && (
              <Button
                variant="ghost"
                disabled={busy}
                data-testid="bank-remove"
                onClick={() =>
                  window.confirm(
                    `Remove ${own ? "your" : `${name}'s`} bank details?`,
                  ) &&
                  void save(async () => {
                    await deletePaymentDetails(org, memberId);
                    queryClient.setQueryData(key, { details: null });
                    form.reset(paymentValues(null));
                  }, "Bank details removed.")
                }
              >
                Remove
              </Button>
            )}
            <form.SubmitButton disabled={busy} testId="bank-save">
              Save bank details
            </form.SubmitButton>
          </FormActions>
        </form.AppForm>
      </FormGrid>
    </form>
  );
}
