import { useState } from "react";
import type { ConfigResponse } from "../shared/api/session";
import { Button, CenteredCard, FormError } from "./components/ui";

export function SignInPage({ error }: { error?: string }) {
  const [signInError, setSignInError] = useState<string | undefined>(undefined);
  return (
    <CenteredCard title="Sign in to continue">
      {(signInError ?? error) && <FormError>{signInError ?? error}</FormError>}
      <Button
        data-testid="sign-in-sso"
        variant="primary"
        size="lg"
        className="w-full"
        onClick={async () => {
          setSignInError(undefined);
          try {
            const configResponse = await fetch("/api/config");
            const config = (await configResponse.json()) as ConfigResponse;
            if (!config.oidcConfigured || !config.oidcDomain)
              throw new Error("OIDC sign-in is not configured yet.");
            const result = (await fetch("/api/auth/sign-in/sso", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                domain: config.oidcDomain,
                callbackURL: "/",
                requestSignUp: true,
              }),
            }).then((response) => response.json())) as {
              url?: string;
              message?: string;
            };
            if (result.url) window.location.assign(result.url);
            else
              throw new Error(
                result.message ?? "OIDC sign-in could not be started.",
              );
          } catch (cause) {
            setSignInError(
              cause instanceof Error
                ? cause.message
                : "Could not start sign-in.",
            );
          }
        }}
      >
        Continue with organization SSO
      </Button>
    </CenteredCard>
  );
}
