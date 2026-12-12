import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { ConfigResponse, SocialProvider } from "../shared/api/session";
import {
  Button,
  CenteredCard,
  FormError,
  FormGrid,
  Hint,
  Notice,
  PageMessage,
} from "./components/ui";
import { schemaValidator, submitForm, useAppForm } from "./lib/app-form";
import {
  fetchAuthConfig,
  requestPasswordReset,
  requestSignUp,
  signInErrorMessage,
  signInWithPassword,
  startSocial,
  startSso,
  verifyPasskey,
} from "./lib/auth";

const socialLabels: Record<SocialProvider, string> = {
  google: "Continue with Google",
  microsoft: "Continue with Microsoft",
  github: "Continue with GitHub",
};

const ssoLabels: Record<ConfigResponse["sso"][number]["protocol"], string> = {
  oidc: "Continue with organization SSO",
  saml: "Continue with SAML SSO",
};

/** The `?error=` a failed provider sign-in redirects back with, once. */
function redirectError(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  const code = params.get("error");
  return code ? signInErrorMessage(code) : undefined;
}

type Mode = "sign-in" | "sign-up" | "forgot" | "passkey";

export function SignInPage() {
  const config = useQuery({
    queryKey: ["auth-config"],
    queryFn: fetchAuthConfig,
  });
  const [error, setError] = useState(redirectError);
  const [mode, setMode] = useState<Mode>("sign-in");

  if (config.isPending) return <PageMessage>Loading…</PageMessage>;
  if (!config.data)
    return (
      <PageMessage tone="error">
        {config.error instanceof Error
          ? config.error.message
          : "Could not load the sign-in options."}
      </PageMessage>
    );
  const { sso, social, password } = config.data;

  if (mode === "sign-up")
    return <SignUpRequest onBack={() => setMode("sign-in")} />;
  if (mode === "forgot")
    return <ForgotPassword onBack={() => setMode("sign-in")} />;
  if (mode === "passkey")
    return <PasskeyStep onBack={() => setMode("sign-in")} />;

  const start = (run: () => Promise<void>) => async () => {
    setError(undefined);
    try {
      await run();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not start sign-in.",
      );
    }
  };
  const providers = sso.length + social.length;

  return (
    <CenteredCard title="Sign in to continue">
      <div className="grid gap-3">
        {error && <FormError testId="sign-in-error">{error}</FormError>}
        {sso.map((provider) => (
          <Button
            key={provider.providerId}
            // OIDC keeps the ID the other e2e tests sign in with.
            data-testid={
              provider.protocol === "oidc" ? "sign-in-sso" : "sign-in-saml"
            }
            variant="primary"
            size="lg"
            className="w-full"
            onClick={start(() => startSso(provider.providerId))}
          >
            {ssoLabels[provider.protocol]}
          </Button>
        ))}
        {social.map((provider) => (
          <Button
            key={provider}
            data-testid={`sign-in-${provider}`}
            size="lg"
            className="w-full"
            onClick={start(() => startSocial(provider))}
          >
            {socialLabels[provider]}
          </Button>
        ))}
        {password && (
          <>
            {providers > 0 && <Hint className="text-center">or</Hint>}
            <PasswordSignIn
              onError={setError}
              onForgot={() => setMode("forgot")}
              onSignUp={() => setMode("sign-up")}
              onPasskeyRequired={() => setMode("passkey")}
            />
          </>
        )}
        {!providers && !password && (
          <Notice tone="warning" testId="sign-in-none">
            No sign-in method is set up yet. Ask your administrator to configure
            one.
          </Notice>
        )}
      </div>
    </CenteredCard>
  );
}

function PasswordSignIn({
  onError,
  onForgot,
  onSignUp,
  onPasskeyRequired,
}: {
  onError: (message: string | undefined) => void;
  onPasskeyRequired: () => void;
  onForgot: () => void;
  onSignUp: () => void;
}) {
  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    onSubmit: async ({ value }) => {
      onError(undefined);
      try {
        const { passkeyRequired } = await signInWithPassword(
          value.email.trim(),
          value.password,
        );
        if (passkeyRequired) onPasskeyRequired();
        else window.location.assign("/");
      } catch (cause) {
        onError(
          cause instanceof Error ? cause.message : "Could not sign you in.",
        );
      }
    },
  });
  return (
    <form
      aria-label="Sign in with email"
      data-testid="password-sign-in"
      onSubmit={submitForm(form)}
      noValidate
    >
      <FormGrid>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              label="Email"
              testId="sign-in-email"
              type="email"
              autoComplete="username"
              required
            />
          )}
        </form.AppField>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              label="Password"
              testId="sign-in-password"
              type="password"
              autoComplete="current-password"
              required
            />
          )}
        </form.AppField>
        <form.AppForm>
          <form.SubmitButton testId="sign-in-submit">Sign in</form.SubmitButton>
        </form.AppForm>
        <div className="flex justify-between gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={onForgot}
            data-testid="forgot-password"
          >
            Forgot password?
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={onSignUp}
            data-testid="create-account"
          >
            Create an account
          </Button>
        </div>
      </FormGrid>
    </form>
  );
}

/** The second step for accounts with passkeys, after the password. */
function PasskeyStep({ onBack }: { onBack: () => void }) {
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  return (
    <CenteredCard title="Confirm it's you">
      <div className="grid gap-3">
        <Hint testId="passkey-step">
          Your password is right. Your account also needs one of its passkeys:
          use this device's screen lock or your security key.
        </Hint>
        {error && <FormError testId="passkey-error">{error}</FormError>}
        <Button
          data-testid="passkey-verify"
          variant="primary"
          size="lg"
          className="w-full"
          disabled={busy}
          onClick={async () => {
            setError(undefined);
            setBusy(true);
            try {
              await verifyPasskey();
              window.location.assign("/");
            } catch (cause) {
              setError(
                cause instanceof Error
                  ? cause.message
                  : "The passkey didn't work.",
              );
              setBusy(false);
            }
          }}
        >
          Use passkey
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          data-testid="passkey-back"
        >
          Back to sign in
        </Button>
      </div>
    </CenteredCard>
  );
}

/** Asks for an email and sends the link that finishes the job. */
function EmailLinkForm({
  title,
  label,
  intro,
  submit,
  send,
  onBack,
  validate,
  testId,
}: {
  /** Prefix of the `data-testid`s inside. */
  testId: string;
  title: string;
  label: string;
  intro: string;
  submit: string;
  send: (email: string) => Promise<void>;
  onBack: () => void;
  validate?: boolean;
}) {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const toBody = (values: { email: string }) => ({
    email: values.email.trim(),
  });
  const form = useAppForm({
    defaultValues: { email: "" },
    ...(validate && {
      validators: {
        onChangeAsync: schemaValidator((m) => m.SignUpModel.request, toBody),
        onChangeAsyncDebounceMs: 250,
      },
    }),
    onSubmit: async ({ value }) => {
      setError(undefined);
      try {
        const { email } = toBody(value);
        await send(email);
        setSent(email);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not send.");
      }
    },
  });
  return (
    <CenteredCard title={title}>
      {sent ? (
        <Notice testId={`${testId}-sent`}>
          If {sent} can use this, an email with a link is on its way. The link
          works for one hour.
        </Notice>
      ) : (
        <form
          aria-label={title}
          data-testid={`${testId}-form`}
          onSubmit={submitForm(form)}
          noValidate
        >
          <FormGrid>
            <Hint>{intro}</Hint>
            <form.AppField name="email">
              {(field) => (
                <field.TextField
                  label={label}
                  testId={`${testId}-email`}
                  type="email"
                  autoComplete="email"
                  required
                />
              )}
            </form.AppField>
            <form.AppForm>
              <form.FormErrors error={error} testId={`${testId}-error`} />
              <form.SubmitButton testId={`${testId}-submit`}>
                {submit}
              </form.SubmitButton>
            </form.AppForm>
          </FormGrid>
        </form>
      )}
      <Button
        variant="ghost"
        size="sm"
        onClick={onBack}
        data-testid={`${testId}-back`}
      >
        Back to sign in
      </Button>
    </CenteredCard>
  );
}

function SignUpRequest({ onBack }: { onBack: () => void }) {
  return (
    <EmailLinkForm
      testId="sign-up-request"
      title="Create an account"
      label="Work email"
      intro="We'll email you a link to choose your name and password."
      submit="Send sign-up link"
      send={requestSignUp}
      onBack={onBack}
      validate
    />
  );
}

function ForgotPassword({ onBack }: { onBack: () => void }) {
  return (
    <EmailLinkForm
      testId="forgot"
      title="Reset your password"
      label="Email"
      intro="We'll email you a link to set a new password."
      submit="Send reset link"
      send={requestPasswordReset}
      onBack={onBack}
    />
  );
}
