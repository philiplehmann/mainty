import { describe, expect, test } from "bun:test";
import { isAllowedDomain, isSsoEmail, readAuthConfig } from "./auth-config";

const oidcEnv = {
  OIDC_CLIENT_ID: "planner",
  OIDC_CLIENT_SECRET: "secret",
  OIDC_ISSUER: "https://id.example.com/realms/x",
  OIDC_DOMAIN: "Example.com",
};

const samlEnv = {
  SAML_DOMAIN: "example.com",
  SAML_ENTRY_POINT: "https://idp.example.com/sso",
  SAML_IDP_ENTITY_ID: "https://idp.example.com",
  SAML_IDP_CERT:
    "-----BEGIN CERTIFICATE-----\\nMIIB\\n-----END CERTIFICATE-----",
};

const smtpEnv = {
  SMTP_URL: "smtp://localhost:1025",
  MAIL_FROM: "planner@example.com",
};

describe("readAuthConfig", () => {
  test("turns nothing on without variables", () => {
    expect(readAuthConfig({})).toEqual({
      oidc: null,
      saml: null,
      password: false,
      social: {},
      smtp: null,
      allowedDomains: [],
    });
  });

  test("reads OIDC with its defaults", () => {
    expect(readAuthConfig(oidcEnv).oidc).toEqual({
      providerId: "maintenance-oidc",
      issuer: "https://id.example.com/realms/x",
      discoveryUrl: undefined,
      domain: "example.com",
      clientId: "planner",
      clientSecret: "secret",
      groupsClaim: "groups",
    });
  });

  test("reads OIDC without a domain", () => {
    const { OIDC_DOMAIN: _, ...env } = oidcEnv;
    expect(readAuthConfig(env).oidc).toMatchObject({
      issuer: "https://id.example.com/realms/x",
      domain: undefined,
    });
  });

  test("refuses a partly configured method, naming what's missing", () => {
    expect(() =>
      readAuthConfig({ ...oidcEnv, OIDC_CLIENT_SECRET: " " }),
    ).toThrow("OIDC sign-in needs OIDC_CLIENT_SECRET as well.");
    expect(() => readAuthConfig({ OIDC_DOMAIN: "example.com" })).toThrow(
      "OIDC_DOMAIN needs OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and OIDC_ISSUER.",
    );
    expect(() => readAuthConfig({ GOOGLE_CLIENT_ID: "id" })).toThrow(
      "Google sign-in needs GOOGLE_CLIENT_SECRET as well.",
    );
  });

  test("reads SAML and unescapes a one-line certificate", () => {
    const { saml } = readAuthConfig(samlEnv);
    expect(saml).toMatchObject({
      providerId: "maintenance-saml",
      emailAttribute: "email",
      groupsAttribute: "groups",
    });
    expect(saml?.idpCert).toBe(
      "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
    );
  });

  test("OIDC and SAML need different provider IDs", () => {
    expect(() =>
      readAuthConfig({
        ...oidcEnv,
        ...samlEnv,
        OIDC_PROVIDER_ID: "sso",
        SAML_PROVIDER_ID: "sso",
      }),
    ).toThrow("must differ");
  });

  test("passwords need email", () => {
    expect(() => readAuthConfig({ PASSWORD_SIGN_IN: "true" })).toThrow(
      "PASSWORD_SIGN_IN needs SMTP_URL and MAIL_FROM.",
    );
    const config = readAuthConfig({ PASSWORD_SIGN_IN: "on", ...smtpEnv });
    expect(config.password).toBe(true);
    expect(config.smtp).toEqual({
      url: "smtp://localhost:1025",
      from: "planner@example.com",
    });
    expect(readAuthConfig({ PASSWORD_SIGN_IN: "no" }).password).toBe(false);
  });

  test("reads social logins; Microsoft defaults to work accounts", () => {
    expect(
      readAuthConfig({
        GOOGLE_CLIENT_ID: "g",
        GOOGLE_CLIENT_SECRET: "gs",
        MICROSOFT_CLIENT_ID: "m",
        MICROSOFT_CLIENT_SECRET: "ms",
        GITHUB_CLIENT_ID: "h",
        GITHUB_CLIENT_SECRET: "hs",
      }).social,
    ).toEqual({
      google: { clientId: "g", clientSecret: "gs" },
      microsoft: {
        clientId: "m",
        clientSecret: "ms",
        tenantId: "organizations",
      },
      github: { clientId: "h", clientSecret: "hs" },
    });
  });

  test("reads allowed domains", () => {
    expect(
      readAuthConfig({ AUTH_ALLOWED_DOMAINS: " Example.com, ,corp.example " })
        .allowedDomains,
    ).toEqual(["example.com", "corp.example"]);
  });
});

describe("isAllowedDomain", () => {
  test("allows any domain without a list", () => {
    expect(isAllowedDomain("a@anything.test", [])).toBe(true);
  });

  test("matches the domain exactly, without case", () => {
    expect(isAllowedDomain("a@Example.com", ["example.com"])).toBe(true);
    expect(isAllowedDomain("a@sub.example.com", ["example.com"])).toBe(false);
    expect(isAllowedDomain("a@example.com.evil", ["example.com"])).toBe(false);
  });
});

describe("isSsoEmail", () => {
  test("matches the OIDC and SAML domains", () => {
    const config = readAuthConfig({
      ...oidcEnv,
      ...samlEnv,
      SAML_DOMAIN: "saml.example",
    });
    expect(isSsoEmail("a@EXAMPLE.com", config)).toBe(true);
    expect(isSsoEmail("a@saml.example", config)).toBe(true);
    expect(isSsoEmail("a@other.example", config)).toBe(false);
    expect(isSsoEmail("a@example.com", readAuthConfig({}))).toBe(false);
  });

  test("matches nothing for OIDC without a domain", () => {
    const { OIDC_DOMAIN: _, ...env } = oidcEnv;
    const config = readAuthConfig(env);
    expect(isSsoEmail("a@example.com", config)).toBe(false);
    expect(isSsoEmail("no-at-sign", config)).toBe(false);
    expect(isSsoEmail("trailing@", config)).toBe(false);
  });
});
