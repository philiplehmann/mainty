import {
  createFormHook,
  createFormHookContexts,
  useStore,
} from "@tanstack/react-form";
import {
  type ComponentProps,
  type FormEvent,
  type ReactNode,
  useId,
} from "react";
import {
  Button,
  Checkbox,
  Field,
  FormError,
  Input,
  Select,
  Textarea,
  TimeInput,
} from "../components/ui";
import type { SchemaPick } from "./api";

/*
 * Forms are TanStack Form forms built with `useAppForm`. Values live in the
 * form as typed; `schemaValidator` turns them into the request body and checks
 * it against the route's shared schema, so each field shows the server's rules
 * under it while the user types (once they left the field or tried to submit).
 */

const { fieldContext, formContext, useFieldContext, useFormContext } =
  createFormHookContexts();

/**
 * A field's first error, once the user changed or left it, or tried to
 * submit. Custom controls wired with `form.Field` use it to show errors like
 * the built-in field components.
 */
export function shownError(
  meta: { isTouched: boolean; isBlurred: boolean; errors: unknown[] },
  submitted: boolean,
): string | undefined {
  const [first] = meta.errors;
  return (meta.isTouched || meta.isBlurred || submitted) &&
    typeof first === "string"
    ? first
    : undefined;
}

/**
 * The field's first error, once the user left it or tried to submit, and the
 * props that tie it to the control.
 */
function useVisibleError() {
  const field = useFieldContext<unknown>();
  const submitted = useStore(
    field.form.store,
    (state) => state.submissionAttempts > 0,
  );
  const errorId = `${useId()}-error`;
  const { isBlurred, errors } = field.state.meta;
  // Typed text shows its error only after leaving the field, not mid-word.
  const error = shownError({ isTouched: false, isBlurred, errors }, submitted);
  return {
    error,
    errorId,
    controlProps: error
      ? { "aria-invalid": true, "aria-describedby": errorId }
      : {},
    /**
     * Leaving a field checks the form as a change would, so an untouched
     * empty field gets its error too, kept with the change errors that
     * typing a fix clears.
     */
    onBlur: () => {
      field.handleBlur();
      void field.form.validate("change");
    },
  };
}

type LabelProps = {
  label: string;
  hint?: ReactNode;
  wide?: boolean;
  /**
   * The field's `data-testid`, for end-to-end tests; the control gets
   * `<testId>-input` and the error `<testId>-error`.
   */
  testId?: string;
};

function TextField({
  label,
  hint,
  wide,
  testId,
  ...props
}: LabelProps &
  Omit<ComponentProps<typeof Input>, "value" | "onChange" | "name">) {
  const field = useFieldContext<string>();
  const { error, errorId, controlProps, onBlur } = useVisibleError();
  return (
    <Field
      label={label}
      hint={hint}
      wide={wide}
      error={error}
      errorId={errorId}
      testId={testId}
    >
      <Input
        data-testid={testId && `${testId}-input`}
        {...props}
        name={field.name}
        value={field.state.value}
        {...controlProps}
        onChange={(event) => field.handleChange(event.currentTarget.value)}
        onBlur={onBlur}
      />
    </Field>
  );
}

/** A time of day ("HH:MM") in the person's 24-hour or AM/PM format. */
function TimeField({
  label,
  hint,
  wide,
  testId,
  ...props
}: LabelProps &
  Omit<ComponentProps<typeof TimeInput>, "value" | "onValueChange" | "name">) {
  const field = useFieldContext<string>();
  const { error, errorId, controlProps, onBlur } = useVisibleError();
  return (
    <Field
      label={label}
      hint={hint}
      wide={wide}
      error={error}
      errorId={errorId}
      testId={testId}
    >
      <TimeInput
        data-testid={testId && `${testId}-input`}
        {...props}
        name={field.name}
        value={field.state.value}
        {...controlProps}
        onValueChange={(value) => field.handleChange(value)}
        onBlur={onBlur}
      />
    </Field>
  );
}

function TextareaField({
  label,
  hint,
  wide,
  testId,
  ...props
}: LabelProps &
  Omit<ComponentProps<typeof Textarea>, "value" | "onChange" | "name">) {
  const field = useFieldContext<string>();
  const { error, errorId, controlProps, onBlur } = useVisibleError();
  return (
    <Field
      label={label}
      hint={hint}
      wide={wide}
      error={error}
      errorId={errorId}
      testId={testId}
    >
      <Textarea
        data-testid={testId && `${testId}-input`}
        {...props}
        name={field.name}
        value={field.state.value}
        {...controlProps}
        onChange={(event) => field.handleChange(event.currentTarget.value)}
        onBlur={onBlur}
      />
    </Field>
  );
}

function SelectField({
  label,
  hint,
  wide,
  testId,
  children,
  ...props
}: LabelProps &
  Omit<ComponentProps<typeof Select>, "value" | "onChange" | "name">) {
  const field = useFieldContext<string>();
  const { error, errorId, controlProps, onBlur } = useVisibleError();
  return (
    <Field
      label={label}
      hint={hint}
      wide={wide}
      error={error}
      errorId={errorId}
      testId={testId}
    >
      <Select
        data-testid={testId && `${testId}-input`}
        {...props}
        name={field.name}
        value={field.state.value}
        {...controlProps}
        onChange={(event) => field.handleChange(event.currentTarget.value)}
        onBlur={onBlur}
      >
        {children}
      </Select>
    </Field>
  );
}

function CheckboxField(
  props: Omit<
    ComponentProps<typeof Checkbox>,
    "checked" | "onChange" | "name" | "value"
  >,
) {
  const field = useFieldContext<boolean>();
  return (
    <Checkbox
      {...props}
      name={field.name}
      checked={field.state.value}
      onChange={(event) => field.handleChange(event.currentTarget.checked)}
      onBlur={field.handleBlur}
    />
  );
}

/** The submit button (primary unless `variant` says otherwise); disabled while the form submits. */
function SubmitButton({
  children,
  disabled,
  icon,
  variant = "primary",
  testId,
}: {
  children: ReactNode;
  disabled?: boolean;
  icon?: ComponentProps<typeof Button>["icon"];
  variant?: ComponentProps<typeof Button>["variant"];
  /** The element's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  const form = useFormContext();
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  return (
    <Button
      variant={variant}
      type="submit"
      icon={icon}
      disabled={disabled || submitting}
      data-testid={testId}
    >
      {children}
    </Button>
  );
}

/**
 * The form's error line: `error` from the server, else a validation error
 * about the whole form, once the user tried to submit.
 */
function FormErrors({
  error,
  testId,
}: {
  error?: string;
  /** The error line's `data-testid`, for end-to-end tests. */
  testId?: string;
}) {
  const form = useFormContext();
  const formError = useStore(form.store, (state) =>
    state.submissionAttempts > 0
      ? state.errors.find((value) => typeof value === "string")
      : undefined,
  );
  const message = error || formError;
  return message ? <FormError testId={testId}>{message}</FormError> : null;
}

/**
 * The `<form onSubmit>` handler. TanStack Form checks the fields' errors
 * before it re-runs the form's validators, so an error the user just fixed
 * (still waiting for the debounced check) would block the submit; check the
 * form first.
 */
export function submitForm(form: {
  validate: (cause: "change") => unknown;
  handleSubmit: () => Promise<unknown>;
}) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    event.stopPropagation();
    // The check waits out the debounce before the form counts as submitting,
    // so a double-click would otherwise submit twice.
    if (pendingSubmits.has(form)) return;
    pendingSubmits.add(form);
    void (async () => {
      try {
        await form.validate("change");
        await form.handleSubmit();
      } finally {
        pendingSubmits.delete(form);
      }
    })();
  };
}

const pendingSubmits = new WeakSet<object>();

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: {
    TextField,
    TimeField,
    TextareaField,
    SelectField,
    CheckboxField,
  },
  formComponents: { SubmitButton, FormErrors },
});

type Errors = Record<string, string | undefined>;

/**
 * A form validator that checks the request body built from the form's values
 * against the route's shared schema, plus `check` for rules about the form
 * itself (like "ends after it starts"). Errors land on the fields with the
 * same name as the body property, or as `fields` maps them; errors keyed ""
 * are about the whole form. Use it as `onChangeAsync`: submitting runs it too.
 */
export function schemaValidator<V>(
  pick: SchemaPick,
  toBody: (values: V) => unknown,
  options: {
    fields?: Record<string, string>;
    check?: (values: V) => Errors;
  } = {},
) {
  return async ({
    value,
    formApi,
  }: {
    value: V;
    formApi?: { fieldInfo: Partial<Record<string, { instance: unknown }>> };
  }): Promise<
    { form: string | undefined; fields: Record<string, string> } | undefined
  > => {
    let schemaErrors: Record<string, string> = {};
    try {
      const { fieldErrors, models } = await import("./validation");
      schemaErrors = fieldErrors(pick(models), toBody(value), options.fields);
    } catch {
      // The chunk can't load after a deploy; the server still validates.
    }
    // A check that finds nothing wrong (undefined) keeps the schema's error.
    const checked = Object.entries(options.check?.(value) ?? {}).filter(
      (entry): entry is [string, string] => Boolean(entry[1]),
    );
    const merged: Record<string, string> = {
      ...schemaErrors,
      ...Object.fromEntries(checked),
    };
    // An error on a property the form doesn't render (like a member's
    // schedule on the details form) would block saving with nothing shown;
    // it goes on the form's error line instead.
    const fields: Record<string, string> = {};
    let form: string | undefined = merged[""];
    for (const [name, error] of Object.entries(merged)) {
      if (!name) continue;
      if (!formApi || formApi.fieldInfo[name]?.instance) fields[name] = error;
      else form ??= error;
    }
    if (!form && Object.keys(fields).length === 0) return undefined;
    return { form, fields };
  };
}
