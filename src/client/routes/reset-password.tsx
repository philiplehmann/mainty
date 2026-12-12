import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "../../shared/api/session";
import { CenteredCard, FormGrid, Notice, TextLink } from "../components/ui";
import { submitForm, useAppForm } from "../lib/app-form";
import { resetPassword } from "../lib/auth";

/**
 * Where the password reset email lands, through Better Auth's redirect: with
 * `?token=`, or `?error=INVALID_TOKEN` for an expired or used link.
 */
export const Route = createFileRoute("/reset-password")({
  ssr: false,
  validateSearch: (
    search: Record<string, unknown>,
  ): { token?: string; error?: string } => ({
    ...(typeof search.token === "string" && { token: search.token }),
    ...(typeof search.error === "string" && { error: search.error }),
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const { token, error: linkError } = Route.useSearch();
  const [error, setError] = useState<string | undefined>();
  const [done, setDone] = useState(false);
  const form = useAppForm({
    defaultValues: { password: "" },
    validators: {
      onChange: ({ value }) =>
        value.password.length < PASSWORD_MIN_LENGTH ||
        value.password.length > PASSWORD_MAX_LENGTH
          ? {
              fields: {
                password: `Use ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`,
              },
            }
          : undefined,
    },
    onSubmit: async ({ value }) => {
      setError(undefined);
      try {
        await resetPassword(token ?? "", value.password);
        setDone(true);
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not set the password.",
        );
      }
    },
  });
  return (
    <CenteredCard title="Set a new password">
      {done ? (
        <Notice testId="reset-done">
          Your password is set. Sign in with it now.
        </Notice>
      ) : !token || linkError ? (
        <Notice tone="warning" testId="reset-expired">
          This link has expired or was already used. Ask for a new one from the
          sign-in page.
        </Notice>
      ) : (
        <form
          aria-label="Set a new password"
          data-testid="reset-form"
          onSubmit={submitForm(form)}
          noValidate
        >
          <FormGrid>
            <form.AppField name="password">
              {(field) => (
                <field.TextField
                  label="New password"
                  testId="reset-password"
                  type="password"
                  autoComplete="new-password"
                  hint={`${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters.`}
                  required
                />
              )}
            </form.AppField>
            <form.AppForm>
              <form.FormErrors error={error} testId="reset-error" />
              <form.SubmitButton testId="reset-submit">
                Set password
              </form.SubmitButton>
            </form.AppForm>
          </FormGrid>
        </form>
      )}
      <TextLink to="/" data-testid="reset-back">
        Back to sign in
      </TextLink>
    </CenteredCard>
  );
}
