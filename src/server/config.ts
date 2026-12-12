/**
 * The server's settings, read from the environment once at start-up.
 *
 * Every problem is collected and reported together, so a misconfigured
 * deployment fails on its first start with one clear message instead of
 * starting with a development fallback (such as the local database) or failing
 * later on the first request that needs the value. Sign-in methods have their
 * own parser in `auth-config.ts`; optional outside-service URLs are read when
 * used (`service-url.ts`).
 */

type Env = Record<string, string | undefined>;

const DEV_DATABASE_URL =
  "postgres://maintenance:maintenance@localhost:15432/maintenance";
const DEV_APP_URL = "http://localhost:3000";

interface S3Config {
  endpoint: string | undefined;
  region: string | undefined;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ServerConfig {
  production: boolean;
  /** Port and interface of the listener. */
  port: number;
  host: string;
  /**
   * Port of the separate listener for `GET /metrics`, or null for none. Kept
   * off the main port so metrics aren't public behind the app's ingress.
   */
  metricsPort: number | null;
  /** Folder with the built SPA (production only). */
  clientDir: string | undefined;
  /** Public origin of the app, used for auth callbacks and same-origin checks. */
  appUrl: string;
  authSecret: string;
  /** Key for tracker tokens and webhook secrets; see `integrations/secrets.ts`. */
  integrationSecret: string;
  database: {
    url: string;
    /** Most connections one process opens. */
    poolMax: number;
    /** Seconds before an idle connection is closed. */
    idleTimeoutSeconds: number;
    /** Longest a single statement may run before PostgreSQL cancels it. */
    statementTimeoutMs: number;
  };
  /**
   * How long a terminating process keeps serving while answering /ready with
   * 503, so the load balancer stops sending it traffic first.
   */
  shutdownDelayMs: number;
  /** Object storage for files, or null when it isn't configured. */
  s3: S3Config | null;
  /** Jira hosts the server may call besides `*.atlassian.net`. */
  jiraAllowedHosts: string[];
  /** End-to-end test mode: relaxed rate limits and the fake tracker API. */
  playwrightTest: boolean;
  trackerApiOverride: string | undefined;
}

/** Thrown with every configuration problem at once. */
export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n- ${problems.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** Parses the settings from `env`; throws a ConfigError listing every problem. */
export function readServerConfig(env: Env): ServerConfig {
  const problems: string[] = [];
  const production = env.NODE_ENV === "production";

  function integer(
    name: string,
    fallback: number,
    min: number,
    max = Number.MAX_SAFE_INTEGER,
  ): number {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
      problems.push(
        max === Number.MAX_SAFE_INTEGER
          ? `${name} must be a whole number of at least ${min}.`
          : `${name} must be a whole number from ${min} to ${max}.`,
      );
      return fallback;
    }
    return value;
  }

  const port = (name: string, fallback: number) =>
    integer(name, fallback, 1, 65_535);

  /** A value production must set; development falls back to `devDefault`. */
  function requiredInProduction(name: string, devDefault: string): string {
    const value = env[name]?.trim();
    if (value) return value;
    if (production) problems.push(`${name} is required in production.`);
    return devDefault;
  }

  function url(name: string, value: string): string {
    try {
      new URL(value);
    } catch {
      problems.push(`${name} must be a URL.`);
    }
    return value;
  }

  // `bun test` sets NODE_ENV=test; unit tests get a fixed secret so they don't
  // need an environment file.
  const authSecret =
    env.BETTER_AUTH_SECRET ??
    (env.NODE_ENV === "test" ? "unit-test-secret-with-at-least-32-chars" : "");
  if (authSecret.length < 32)
    problems.push("BETTER_AUTH_SECRET must contain at least 32 characters.");

  // Outside production the integration key falls back to the sign-in secret, so
  // development needs one secret less; production keeps them apart so that
  // rotating the sign-in secret doesn't break integrations.
  const integrationSecret = env.INTEGRATION_SECRET ?? "";
  if (integrationSecret.length < 32 && (production || integrationSecret))
    problems.push(
      production
        ? "INTEGRATION_SECRET must contain at least 32 characters in production."
        : "INTEGRATION_SECRET must contain at least 32 characters.",
    );

  const s3Values = {
    bucket: env.S3_BUCKET,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  };
  const s3Set = Object.values(s3Values).filter(Boolean).length;
  if (s3Set > 0 && s3Set < 3)
    problems.push(
      "Set all of S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or none.",
    );
  const s3 =
    s3Values.bucket && s3Values.accessKeyId && s3Values.secretAccessKey
      ? {
          endpoint: env.S3_ENDPOINT || undefined,
          region: env.S3_REGION || undefined,
          bucket: s3Values.bucket,
          accessKeyId: s3Values.accessKeyId,
          secretAccessKey: s3Values.secretAccessKey,
        }
      : null;

  const config: ServerConfig = {
    production,
    port: port("API_PORT", port("PORT", 3001)),
    host:
      (production ? env.HOST : env.API_HOST) ??
      (production ? "0.0.0.0" : "127.0.0.1"),
    metricsPort: env.METRICS_PORT?.trim() ? port("METRICS_PORT", 0) : null,
    clientDir: env.CLIENT_DIR || undefined,
    appUrl: url(
      "BETTER_AUTH_URL",
      requiredInProduction("BETTER_AUTH_URL", DEV_APP_URL),
    ),
    authSecret,
    integrationSecret: integrationSecret || authSecret,
    database: {
      url: requiredInProduction("DATABASE_URL", DEV_DATABASE_URL),
      poolMax: integer("DATABASE_POOL_MAX", 10, 1),
      idleTimeoutSeconds: integer("DATABASE_IDLE_TIMEOUT_SECONDS", 30, 0),
      statementTimeoutMs: integer("DATABASE_STATEMENT_TIMEOUT_MS", 30_000, 0),
    },
    shutdownDelayMs: integer("SHUTDOWN_DELAY_MS", production ? 5_000 : 0, 0),
    s3,
    jiraAllowedHosts: list(env.JIRA_ALLOWED_HOSTS),
    playwrightTest: env.PLAYWRIGHT_TEST === "1",
    trackerApiOverride: env.TRACKER_API_OVERRIDE || undefined,
  };
  if (config.metricsPort === config.port)
    problems.push("METRICS_PORT must differ from the app's port.");
  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}

export const config = readServerConfig(process.env);
