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
  const [first] = errors;
  const error =
    (isBlurred || submitted) && typeof first === "string" ? first : undefined;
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

type LabelProps = { label: string; hint?: ReactNode; wide?: boolean };

function TextField({
  label,
  hint,
  wide,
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
    >
      <Input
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

function TextareaField({
  label,
  hint,
  wide,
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
    >
      <Textarea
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
    >
      <Select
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

/** The primary button; disabled while the form submits. */
function SubmitButton({
  children,
  disabled,
  icon,
}: {
  children: ReactNode;
  disabled?: boolean;
  icon?: ComponentProps<typeof Button>["icon"];
}) {
  const form = useFormContext();
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  return (
    <Button
      variant="primary"
      type="submit"
      icon={icon}
      disabled={disabled || submitting}
    >
      {children}
    </Button>
  );
}

/**
 * The form's error line: `error` from the server, else a validation error
 * about the whole form, once the user tried to submit.
 */
function FormErrors({ error }: { error?: string }) {
  const form = useFormContext();
  const formError = useStore(form.store, (state) =>
    state.submissionAttempts > 0
      ? state.errors.find((value) => typeof value === "string")
      : undefined,
  );
  const message = error || formError;
  return message ? <FormError>{message}</FormError> : null;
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
    void (async () => {
      await form.validate("change");
      await form.handleSubmit();
    })();
  };
}

export const { useAppForm } = createFormHook({
  fieldContext,
  formContext,
  fieldComponents: { TextField, TextareaField, SelectField, CheckboxField },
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
  return async ({ value }: { value: V }) => {
    let schemaErrors: Errors = {};
    try {
      const { fieldErrors, models } = await import("./validation");
      schemaErrors = fieldErrors(pick(models), toBody(value), options.fields);
    } catch {
      // The chunk can't load after a deploy; the server still validates.
    }
    const errors = { ...schemaErrors, ...options.check?.(value) };
    const { "": form, ...fields } = Object.fromEntries(
      Object.entries(errors).filter((entry): entry is [string, string] =>
        Boolean(entry[1]),
      ),
    );
    if (!form && Object.keys(fields).length === 0) return undefined;
    return { form, fields };
  };
}
