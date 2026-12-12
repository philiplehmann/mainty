import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import {
  Button,
  CenteredCard,
  EmptyState,
  FormError,
  FormGrid,
  Hint,
  Item,
  ItemList,
  Notice,
  PageMessage,
  TextLink,
} from "../components/ui";
import { submitForm, useAppForm } from "../lib/app-form";
import {
  AuthError,
  addPasskey,
  deletePasskey,
  fetchAuthConfig,
  hasPassword,
  listPasskeys,
} from "../lib/auth";
import { sessionQuery } from "../lib/queries";

/** The signed-in person's sign-in settings: passkeys for password sign-in. */
export const Route = createFileRoute("/account")({
  ssr: false,
  component: AccountPage,
});

function AccountPage() {
  const session = useQuery(sessionQuery);
  const config = useQuery({
    queryKey: ["auth-config"],
    queryFn: fetchAuthConfig,
  });
  const password = useQuery({
    queryKey: ["has-password"],
    queryFn: hasPassword,
    enabled: Boolean(session.data?.user && config.data?.password),
  });
  if (session.isPending || config.isPending)
    return <PageMessage>Loading…</PageMessage>;
  const user = session.data?.user;
  if (!user)
    return (
      <CenteredCard title="Sign-in security">
        <Hint testId="account-signed-out">
          Sign in to change how you sign in.
        </Hint>
        <TextLink to="/" data-testid="account-sign-in">
          Sign in
        </TextLink>
      </CenteredCard>
    );
  return (
    <CenteredCard title="Sign-in security" width="md">
      <div className="grid gap-4">
        <Hint testId="account-email">Signed in as {user.email}.</Hint>
        {!config.data?.password ? (
          <Notice testId="account-no-password-sign-in">
            You sign in through your organization or a social login, which
            handles extra security checks itself.
          </Notice>
        ) : password.isPending ? (
          <PageMessage>Loading…</PageMessage>
        ) : password.isError ? (
          <FormError testId="account-load-error">
            Could not load your sign-in methods.{" "}
            <Button
              size="sm"
              onClick={() => void password.refetch()}
              data-testid="account-retry"
            >
              Try again
            </Button>
          </FormError>
        ) : password.data ? (
          <Passkeys />
        ) : (
          <Notice testId="account-no-password">
            Passkeys protect password sign-in, and your account has no password:
            you sign in through your organization or a social login, which
            handles extra security checks itself.
          </Notice>
        )}
        <TextLink to="/" search={{ choose: true }} data-testid="account-back">
          Back to your organizations
        </TextLink>
      </div>
    </CenteredCard>
  );
}

async function signInAgain() {
  await fetch("/api/auth/sign-out", { method: "POST", credentials: "include" });
  window.location.assign("/");
}

function Passkeys() {
  const queryClient = useQueryClient();
  const passkeys = useQuery({ queryKey: ["passkeys"], queryFn: listPasskeys });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["passkeys"] });
  const [error, setError] = useState<string | undefined>();
  const [stale, setStale] = useState(false);
  /** Shows `cause`; a stale session gets the sign-in-again notice instead. */
  const fail = (cause: unknown, fallback: string) => {
    if (cause instanceof AuthError && cause.code === "SESSION_NOT_FRESH")
      setStale(true);
    else setError(cause instanceof Error ? cause.message : fallback);
  };
  const remove = useMutation({
    mutationFn: deletePasskey,
    onMutate: () => setError(undefined),
    onSuccess: refresh,
    onError: (cause) => fail(cause, "Could not remove the passkey."),
  });
  const form = useAppForm({
    defaultValues: { name: "" },
    onSubmit: async ({ value, formApi }) => {
      setError(undefined);
      try {
        await addPasskey(value.name.trim() || "Passkey");
        formApi.reset();
        await refresh();
      } catch (cause) {
        fail(cause, "Could not add the passkey.");
      }
    },
  });
  const list = passkeys.data ?? [];
  return (
    <section
      aria-label="Passkeys"
      data-testid="passkeys"
      className="grid gap-3"
    >
      <h2 className="m-0 text-sm font-bold text-slate-800">
        Two-step sign-in with passkeys
      </h2>
      <Hint>
        Optional. With a passkey added, signing in with your password also asks
        for the passkey: this device's screen lock, your phone or a security
        key. Add a second one in case you lose the first: without any of them
        you can't sign in with your password.
      </Hint>
      {passkeys.isPending ? (
        <EmptyState testId="passkeys-loading">Loading passkeys…</EmptyState>
      ) : list.length ? (
        <ItemList label="Your passkeys" testId="passkey-list">
          {list.map((key) => (
            <Item
              key={key.id}
              testId="passkey"
              icon="settings"
              meta={
                <Button
                  data-testid="passkey-remove"
                  size="sm"
                  variant="danger"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (
                      list.length > 1 ||
                      window.confirm(
                        "Remove your last passkey? Your password alone will sign you in again.",
                      )
                    )
                      remove.mutate(key.id);
                  }}
                >
                  Remove {key.name || "passkey"}
                </Button>
              }
            >
              {key.name || "Passkey"}
            </Item>
          ))}
        </ItemList>
      ) : (
        <EmptyState testId="passkeys-empty">
          No passkeys yet: your password alone signs you in.
        </EmptyState>
      )}
      {stale && (
        <Notice tone="warning" testId="passkeys-stale">
          To add or remove passkeys, sign in again first: your last sign-in was
          more than a day ago.{" "}
          <Button
            size="sm"
            onClick={signInAgain}
            data-testid="passkeys-sign-in-again"
          >
            Sign in again
          </Button>
        </Notice>
      )}
      <form
        aria-label="Add a passkey"
        data-testid="passkey-add-form"
        onSubmit={submitForm(form)}
        noValidate
      >
        <FormGrid>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                label="Passkey name"
                testId="passkey-name"
                hint="So you can tell them apart, e.g. “Work laptop”."
                autoComplete="off"
                maxLength={60}
              />
            )}
          </form.AppField>
          <form.AppForm>
            <form.FormErrors error={error} testId="passkey-add-error" />
            <form.SubmitButton testId="passkey-add">
              Add passkey
            </form.SubmitButton>
          </form.AppForm>
        </FormGrid>
      </form>
    </section>
  );
}
