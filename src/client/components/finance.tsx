import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { currencyCodes } from "../../shared/currency";
import { formatIban } from "../../shared/iban";
import type { FinanceSettings, PaymentDetails } from "../../shared/types";
import {
  deletePaymentDetails,
  fetchFinanceSettings,
  fetchPaymentDetails,
  saveCurrencySettings,
  saveFinanceSettings,
  savePaymentDetails,
} from "../lib/api";
import { useDirtyForm } from "../lib/unsaved";
import { useOrg } from "../org/context";
import { errorMessage } from "../views/shared";
import { CurrencySelect, currencyLabel } from "./CurrencySelect";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  FieldWithAction,
  FormActions,
  FormError,
  FormGrid,
  Hint,
  IconButton,
  Input,
  Item,
  ItemList,
  Panel,
  Select,
} from "./ui";

const months = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat("en", { month: "long" }).format(
    new Date(Date.UTC(2026, index, 1)),
  ),
);

/** Reads a text field; empty means "not set". */
function textValue(data: FormData, name: string): string | null {
  const value = String(data.get(name) ?? "").trim();
  return value || null;
}

function numberValue(data: FormData, name: string): number | null {
  const value = textValue(data, name);
  return value === null ? null : Number(value);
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
  const change = (
    next: { currency?: string; currencies?: string[] },
    message: string,
  ) =>
    void runMembershipChange(async () => {
      await saveCurrencySettings(org, next);
      return { state };
    }, message);
  const formValue = (form: HTMLFormElement, name: string) =>
    String(new FormData(form).get(name) ?? "");
  return (
    <Panel
      title="Expense currencies"
      subtitle="Members choose from these when they submit an expense. Existing expenses keep their currency."
    >
      <div className="grid gap-5">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const currency = formValue(event.currentTarget, "currency");
            if (currency && currency !== viewer.organizationCurrency)
              change({ currency }, `New expenses now default to ${currency}.`);
          }}
        >
          <FieldWithAction
            label="Default currency"
            hint="Pre-selected for new expenses. Other amounts are previewed in it."
            action={
              <Button type="submit" disabled={saving}>
                Change default
              </Button>
            }
          >
            <CurrencySelect
              name="currency"
              codes={enabled}
              defaultValue={viewer.organizationCurrency}
              key={viewer.organizationCurrency}
            />
          </FieldWithAction>
        </form>
        <ItemList label="Expense currencies">
          {enabled.map((code) => (
            <Item
              key={code}
              meta={
                code === viewer.organizationCurrency ? (
                  <Badge tone="green">Default</Badge>
                ) : (
                  <IconButton
                    icon="trash"
                    label={`Remove ${code}`}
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
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const code = formValue(event.currentTarget, "add");
            if (code && !enabled.includes(code))
              change({ currencies: [...enabled, code] }, `${code} added.`);
          }}
        >
          <FieldWithAction
            label="Add a currency"
            action={
              <Button type="submit" disabled={saving}>
                Add currency
              </Button>
            }
          >
            <CurrencySelect name="add" codes={addable} key={enabled.join()} />
          </FieldWithAction>
        </form>
      </div>
    </Panel>
  );
}

/** The organization's paying account and bookkeeping settings; administrators only. */
export function FinanceSettingsPanel() {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["finance", org],
    queryFn: () => fetchFinanceSettings(org),
  });
  const { busy, error, dirty, formProps, save } = useSaving();
  const settings = query.data?.settings;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next: FinanceSettings = {
      iban: textValue(data, "iban"),
      bic: textValue(data, "bic"),
      expenseAccount: textValue(data, "expenseAccount"),
      payableAccount: textValue(data, "payableAccount"),
      datevConsultant: numberValue(data, "datevConsultant"),
      datevClient: numberValue(data, "datevClient"),
      fiscalYearStartMonth: Number(data.get("fiscalYearStartMonth")),
      accountLength: Number(data.get("accountLength")),
    };
    void save(async () => {
      const saved = await saveFinanceSettings(org, next);
      queryClient.setQueryData(["finance", org], saved);
      await queryClient.invalidateQueries({ queryKey: ["audit", org] });
    }, "Finance settings saved.");
  }

  return (
    <Panel
      title="Finance"
      subtitle="Used for bank payment files (ISO 20022 pain.001) and for exports to accounting: DATEV, XBRL GL and the journal CSV."
    >
      {!settings ? (
        <EmptyState>Loading finance settings…</EmptyState>
      ) : (
        <form aria-label="Finance settings" onSubmit={submit} {...formProps}>
          <FormGrid columns={2}>
            <Field
              label="Organization IBAN"
              hint="The account reimbursements are paid from."
            >
              <Input
                name="iban"
                defaultValue={settings.iban ? formatIban(settings.iban) : ""}
                placeholder="CH93 0076 2011 6238 5295 7"
                autoComplete="off"
              />
            </Field>
            <Field
              label="Bank BIC"
              hint="Recommended. Required for accounts outside Switzerland and Liechtenstein."
            >
              <Input
                name="bic"
                defaultValue={settings.bic ?? ""}
                placeholder="UBSWCHZH80A"
                maxLength={11}
                autoComplete="off"
              />
            </Field>
            <Field
              label="Expense account"
              hint="Debited with each expense, e.g. 6500 (Swiss KMU) or 4660 (SKR03)."
            >
              <Input
                name="expenseAccount"
                defaultValue={settings.expenseAccount ?? ""}
                maxLength={20}
              />
            </Field>
            <Field
              label="Payable account"
              hint="Credited: what the organization owes its people, e.g. 2030 or 1755."
            >
              <Input
                name="payableAccount"
                defaultValue={settings.payableAccount ?? ""}
                maxLength={20}
              />
            </Field>
            <Field label="Fiscal year starts in">
              <Select
                name="fiscalYearStartMonth"
                defaultValue={settings.fiscalYearStartMonth}
              >
                {months.map((month, index) => (
                  <option key={month} value={index + 1}>
                    {month}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Account number length" hint="DATEV Sachkontenlänge.">
              <Select
                name="accountLength"
                defaultValue={settings.accountLength}
              >
                {[4, 5, 6, 7, 8].map((length) => (
                  <option key={length} value={length}>
                    {length} digits
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="DATEV consultant number" hint="Beraternummer.">
              <Input
                name="datevConsultant"
                type="number"
                min={1001}
                max={9999999}
                defaultValue={settings.datevConsultant ?? ""}
              />
            </Field>
            <Field label="DATEV client number" hint="Mandantennummer.">
              <Input
                name="datevClient"
                type="number"
                min={1}
                max={99999}
                defaultValue={settings.datevClient ?? ""}
              />
            </Field>
            {error && <FormError>{error}</FormError>}
            <FormActions>
              {dirty && (
                <Hint className="mr-auto self-center">Unsaved changes</Hint>
              )}
              <Button variant="primary" type="submit" disabled={busy}>
                Save finance settings
              </Button>
            </FormActions>
          </FormGrid>
        </form>
      )}
    </Panel>
  );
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
  const queryClient = useQueryClient();
  const key = ["payment-details", org, memberId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchPaymentDetails(org, memberId),
  });
  const { busy, error, formProps, save } = useSaving();
  const details = query.data?.details;
  const own = memberId === viewer.teamMemberId;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next: PaymentDetails = {
      iban: textValue(data, "iban") ?? "",
      bic: textValue(data, "bic"),
      street: textValue(data, "street"),
      postalCode: textValue(data, "postalCode"),
      town: textValue(data, "town") ?? "",
      country: (textValue(data, "country") ?? "").toUpperCase(),
    };
    void save(async () => {
      const saved = await savePaymentDetails(org, memberId, next);
      queryClient.setQueryData(key, saved);
      await queryClient.invalidateQueries({ queryKey: ["audit", org] });
    }, "Bank details saved.");
  }

  return (
    <Panel
      title="Bank details"
      subtitle={`Where ${own ? "your" : `${name}'s`} expense reimbursements are paid. Only ${own ? "you" : name} and administrators can see them.`}
    >
      {query.isLoading ? (
        <EmptyState>Loading bank details…</EmptyState>
      ) : (
        <form
          aria-label="Bank details"
          onSubmit={submit}
          {...formProps}
          key={details?.iban ?? "new"}
        >
          <FormGrid columns={2}>
            <Field label="IBAN" wide>
              <Input
                name="iban"
                required
                defaultValue={details ? formatIban(details.iban) : ""}
                autoComplete="off"
              />
            </Field>
            <Field label="Street and number" wide>
              <Input
                name="street"
                maxLength={70}
                defaultValue={details?.street ?? ""}
                autoComplete="street-address"
              />
            </Field>
            <Field label="Postal code">
              <Input
                name="postalCode"
                maxLength={16}
                defaultValue={details?.postalCode ?? ""}
                autoComplete="postal-code"
              />
            </Field>
            <Field label="Town">
              <Input
                name="town"
                required
                maxLength={35}
                defaultValue={details?.town ?? ""}
                autoComplete="address-level2"
              />
            </Field>
            <Field label="Country code" hint="Two letters, e.g. CH or DE.">
              <Input
                name="country"
                required
                pattern="[A-Za-z]{2}"
                maxLength={2}
                defaultValue={details?.country ?? "CH"}
                autoComplete="country"
              />
            </Field>
            <Field
              label="BIC"
              hint="Only for accounts abroad in other currencies."
            >
              <Input
                name="bic"
                maxLength={11}
                defaultValue={details?.bic ?? ""}
                autoComplete="off"
              />
            </Field>
            {error && <FormError>{error}</FormError>}
            <FormActions>
              <Hint className="mr-auto self-center">
                Swiss payment files need at least the town and country.
              </Hint>
              {details && (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    window.confirm(
                      `Remove ${own ? "your" : `${name}'s`} bank details?`,
                    ) &&
                    void save(async () => {
                      await deletePaymentDetails(org, memberId);
                      queryClient.setQueryData(key, { details: null });
                    }, "Bank details removed.")
                  }
                >
                  Remove
                </Button>
              )}
              <Button variant="primary" type="submit" disabled={busy}>
                Save bank details
              </Button>
            </FormActions>
          </FormGrid>
        </form>
      )}
    </Panel>
  );
}
