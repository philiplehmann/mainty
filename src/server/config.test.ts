import { describe, expect, test } from "bun:test";
import { ConfigError, readServerConfig } from "./config";

const secret = "a-random-secret-with-at-least-32-characters";

const production = {
  NODE_ENV: "production",
  BETTER_AUTH_SECRET: secret,
  INTEGRATION_SECRET: `${secret}-integrations`,
  BETTER_AUTH_URL: "https://planner.example.com",
  DATABASE_URL: "postgres://app:pw@db:5432/app",
};

function problems(env: Record<string, string | undefined>): string[] {
  try {
    readServerConfig(env);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

describe("readServerConfig", () => {
  test("development falls back to local defaults", () => {
    const config = readServerConfig({ BETTER_AUTH_SECRET: secret });
    expect(config.production).toBe(false);
    expect(config.database.url).toContain("localhost:15432");
    expect(config.appUrl).toBe("http://localhost:3000");
    expect(config.host).toBe("127.0.0.1");
    expect(config.port).toBe(3001);
    expect(config.integrationSecret).toBe(secret);
    expect(config.shutdownDelayMs).toBe(0);
    expect(config.metricsPort).toBeNull();
    expect(config.s3).toBeNull();
  });

  test("production requires its settings instead of falling back", () => {
    expect(problems({ NODE_ENV: "production" })).toEqual([
      "BETTER_AUTH_SECRET must contain at least 32 characters.",
      "INTEGRATION_SECRET must contain at least 32 characters in production.",
      "BETTER_AUTH_URL is required in production.",
      "DATABASE_URL is required in production.",
    ]);
  });

  test("reads a complete production configuration", () => {
    const config = readServerConfig({
      ...production,
      PORT: "3000",
      HOST: "0.0.0.0",
      DATABASE_POOL_MAX: "20",
      METRICS_PORT: "9100",
      JIRA_ALLOWED_HOSTS: " Jira.Example.com, ,jira2.example.com",
      S3_BUCKET: "files",
      S3_ACCESS_KEY_ID: "key",
      S3_SECRET_ACCESS_KEY: "secret",
    });
    expect(config.port).toBe(3000);
    expect(config.host).toBe("0.0.0.0");
    expect(config.database.poolMax).toBe(20);
    expect(config.metricsPort).toBe(9100);
    expect(config.shutdownDelayMs).toBe(5000);
    expect(config.jiraAllowedHosts).toEqual([
      "jira.example.com",
      "jira2.example.com",
    ]);
    expect(config.s3).toMatchObject({ bucket: "files", accessKeyId: "key" });
  });

  test("rejects malformed numbers, URLs and partial S3 settings", () => {
    expect(
      problems({
        ...production,
        PORT: "70000",
        INTEGRATION_SECRET: "short",
        DATABASE_POOL_MAX: "0",
        BETTER_AUTH_URL: "planner.example.com",
        S3_BUCKET: "files",
      }).sort(),
    ).toEqual([
      "BETTER_AUTH_URL must be a URL.",
      "DATABASE_POOL_MAX must be a whole number of at least 1.",
      "INTEGRATION_SECRET must contain at least 32 characters in production.",
      "PORT must be a whole number from 1 to 65535.",
      "Set all of S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or none.",
    ]);
  });

  test("checks a set integration key and the metrics port outside production too", () => {
    expect(
      problems({
        BETTER_AUTH_SECRET: secret,
        INTEGRATION_SECRET: "short",
        PORT: "3000",
        METRICS_PORT: "3000",
      }),
    ).toEqual([
      "INTEGRATION_SECRET must contain at least 32 characters.",
      "METRICS_PORT must differ from the app's port.",
    ]);
  });
});
