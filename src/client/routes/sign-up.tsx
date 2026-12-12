import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../../shared/api/session";
import {
  CenteredCard,
  FormGrid,
  Hint,
  Notice,
  TextLink,
} from "../components/ui";
import { schemaValidator, submitForm, useAppForm } from "../lib/app-form";
import { completeSignUp, signInWithPassword } from "../lib/auth";

/** The page the sign-up email links to: choose a name and password. */
export const Route = createFileRoute("/sign-up")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { token?: string } =>
    typeof search.token === "string" ? { token: search.token } : {},
  component: SignUpPage,
});

const passwordHint = `${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`;

function SignUpPage() {
  const { token } = Route.useSearch();
  const [error, setError] = useState<string | undefined>();
  const toBody = (values: { name: string; password: string }) => ({
    token: token ?? "",
    name: values.name.trim(),
    password: values.password,
  });
  const form = useAppForm({
    defaultValues: { name: "", password: "" },
    validators: {
      onChangeAsync: schemaValidator((m) => m.SignUpModel.complete, toBody, {
        check: ({ password }) => ({
          password:
            password && password.length < PASSWORD_MIN_LENGTH
              ? `Use at least ${PASSWORD_MIN_LENGTH} characters.`
              : undefined,
        }),
      }),
      onChangeAsyncDebounceMs: 250,
    },
    onSubmit: async ({ value }) => {
      setError(undefined);
      try {
        const body = toBody(value);
        const { email } = await completeSignUp(body);
        await signInWithPassword(email, body.password);
        window.location.assign("/");
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not sign you up.",
        );
      }
    },
  });
  if (!token)
    return (
      <CenteredCard title="Finish signing up">
        <Notice tone="warning" testId="sign-up-incomplete">
          This link is incomplete. Open the link from your email again.
        </Notice>
        <TextLink to="/" data-testid="sign-up-back">
          Back to sign in
        </TextLink>
      </CenteredCard>
    );
  return (
    <CenteredCard title="Finish signing up">
      <form
        aria-label="Finish signing up"
        data-testid="sign-up-form"
        onSubmit={submitForm(form)}
        noValidate
      >
        <FormGrid>
          <Hint>
            Colleagues see this name in plans and the audit log, and you can't
            change it yourself later.
          </Hint>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Your name"
                testId="sign-up-name"
                autoComplete="name"
                required
              />
            )}
          </form.AppField>
          <form.AppField name="password">
            {(field) => (
              <field.TextField
                label="Password"
                testId="sign-up-password"
                type="password"
                autoComplete="new-password"
                hint={passwordHint}
                required
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} testId="sign-up-error" />
            <form.SubmitButton testId="sign-up-submit">
              Create account
            </form.SubmitButton>
          </form.AppForm>
        </FormGrid>
      </form>
    </CenteredCard>
  );
}
