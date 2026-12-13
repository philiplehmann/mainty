/**
 * Which sign-in methods the operator turned on, read from the environment.
 * Each method is on when its required variables are set; partial
 * configuration is an error at start-up rather than a silently missing button.
 */

type Env = Record<string, string | undefined>;

interface OidcConfig {
  providerId: string;
  issuer: string;
  discoveryUrl: string | undefined;
  /**
   * When set, sign-in is limited to this email domain and its addresses must
   * use OIDC. Unset: the identity provider decides who may sign in.
   */
  domain: string | undefined;
  clientId: string;
  clientSecret: string;
  /** The ID token or userinfo claim that lists the user's groups. */
  groupsClaim: string;
}

interface SamlConfig {
  providerId: string;
  domain: string;
  /** This app's entity ID at the identity provider; its metadata URL by default. */
  spEntityId: string | undefined;
  /** The identity provider's SSO URL. */
  entryPoint: string;
  /** The identity provider's entity ID (the assertion issuer). */
  idpEntityId: string;
  /** PEM signing certificate(s) of the identity provider. */
  idpCert: string;
  /** Attribute that holds the email address; the NameID when unset. */
  emailAttribute: string;
  /** Attribute that lists the user's groups. */
  groupsAttribute: string;
}

interface SocialConfig {
  google?: { clientId: string; clientSecret: string };
  microsoft?: { clientId: string; clientSecret: string; tenantId: string };
  github?: { clientId: string; clientSecret: string };
}

export interface SmtpConfig {
  url: string;
  from: string;
}

export interface AuthConfig {
  oidc: OidcConfig | null;
  saml: SamlConfig | null;
  password: boolean;
  social: SocialConfig;
  smtp: SmtpConfig | null;
  /**
   * Email domains that may create an account with a password or a social
   * login. Empty: any domain. SAML has its own domain, and OIDC optionally.
   */
  allowedDomains: string[];
}

function value(env: Env, name: string): string | undefined {
  return env[name]?.trim() || undefined;
}

/** All of `names` set, none set, or a start-up error naming the missing ones. */
function group<const N extends string>(
  env: Env,
  label: string,
  names: readonly N[],
): Record<N, string> | null {
  const values = names.map((name) => [name, value(env, name)] as const);
  const missing = values.filter(([, v]) => v === undefined).map(([n]) => n);
  if (missing.length === names.length) return null;
  if (missing.length)
    throw new Error(`${label} sign-in needs ${missing.join(", ")} as well.`);
  return Object.fromEntries(values) as Record<N, string>;
}

function domainList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter(Boolean);
}

/** A boolean switch: `true`, `1`, `yes` or `on`. */
function flag(raw: string | undefined): boolean {
  return ["true", "1", "yes", "on"].includes(raw?.trim().toLowerCase() ?? "");
}

export function readAuthConfig(env: Env): AuthConfig {
  const oidc = group(env, "OIDC", [
    "OIDC_CLIENT_ID",
    "OIDC_CLIENT_SECRET",
    "OIDC_ISSUER",
  ]);
  if (!oidc && value(env, "OIDC_DOMAIN"))
    throw new Error(
      "OIDC_DOMAIN needs OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and OIDC_ISSUER.",
    );
  const saml = group(env, "SAML", [
    "SAML_DOMAIN",
    "SAML_ENTRY_POINT",
    "SAML_IDP_ENTITY_ID",
    "SAML_IDP_CERT",
  ]);
  const google = group(env, "Google", [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ]);
  const microsoft = group(env, "Microsoft", [
    "MICROSOFT_CLIENT_ID",
    "MICROSOFT_CLIENT_SECRET",
  ]);
  const github = group(env, "GitHub", [
    "GITHUB_CLIENT_ID",
    "GITHUB_CLIENT_SECRET",
  ]);
  const smtp = group(env, "Email", ["SMTP_URL", "MAIL_FROM"]);
  const password = flag(env.PASSWORD_SIGN_IN);
  // Password accounts are only safe once their email is proven, and resets
  // need email too.
  if (password && !smtp)
    throw new Error("PASSWORD_SIGN_IN needs SMTP_URL and MAIL_FROM.");

  const oidcProviderId = value(env, "OIDC_PROVIDER_ID") ?? "maintenance-oidc";
  const samlProviderId = value(env, "SAML_PROVIDER_ID") ?? "maintenance-saml";
  if (oidc && saml && oidcProviderId === samlProviderId)
    throw new Error("OIDC_PROVIDER_ID and SAML_PROVIDER_ID must differ.");

  return {
    oidc: oidc && {
      providerId: oidcProviderId,
      issuer: oidc.OIDC_ISSUER,
      discoveryUrl: value(env, "OIDC_DISCOVERY_URL"),
      domain: value(env, "OIDC_DOMAIN")?.toLowerCase(),
      clientId: oidc.OIDC_CLIENT_ID,
      clientSecret: oidc.OIDC_CLIENT_SECRET,
      groupsClaim: value(env, "OIDC_GROUPS_CLAIM") ?? "groups",
    },
    saml: saml && {
      providerId: samlProviderId,
      domain: saml.SAML_DOMAIN.toLowerCase(),
      spEntityId: value(env, "SAML_SP_ENTITY_ID"),
      entryPoint: saml.SAML_ENTRY_POINT,
      idpEntityId: saml.SAML_IDP_ENTITY_ID,
      // Env files often carry PEMs on one line with literal \n.
      idpCert: saml.SAML_IDP_CERT.replaceAll("\\n", "\n"),
      emailAttribute: value(env, "SAML_EMAIL_ATTRIBUTE") ?? "email",
      groupsAttribute: value(env, "SAML_GROUPS_ATTRIBUTE") ?? "groups",
    },
    password,
    social: {
      ...(google && {
        google: {
          clientId: google.GOOGLE_CLIENT_ID,
          clientSecret: google.GOOGLE_CLIENT_SECRET,
        },
      }),
      ...(microsoft && {
        microsoft: {
          clientId: microsoft.MICROSOFT_CLIENT_ID,
          clientSecret: microsoft.MICROSOFT_CLIENT_SECRET,
          tenantId: value(env, "MICROSOFT_TENANT_ID") ?? "organizations",
        },
      }),
      ...(github && {
        github: {
          clientId: github.GITHUB_CLIENT_ID,
          clientSecret: github.GITHUB_CLIENT_SECRET,
        },
      }),
    },
    smtp: smtp && { url: smtp.SMTP_URL, from: smtp.MAIL_FROM },
    allowedDomains: domainList(env.AUTH_ALLOWED_DOMAINS),
  };
}

/** Whether `email` may create an account under `allowedDomains`. */
export function isAllowedDomain(
  email: string,
  allowedDomains: readonly string[],
): boolean {
  if (!allowedDomains.length) return true;
  const domain = email.split("@").at(-1)?.toLowerCase();
  return domain !== undefined && allowedDomains.includes(domain);
}

/**
 * Whether `email` belongs to the SAML domain or the OIDC one (when set). Those addresses sign in
 * through their identity provider only, so its MFA and deprovisioning apply:
 * no password, no social login.
 */
export function isSsoEmail(email: string, config: AuthConfig): boolean {
  const domain = email.split("@").at(-1)?.trim().toLowerCase();
  if (!domain) return false;
  return domain === config.oidc?.domain || domain === config.saml?.domain;
}
