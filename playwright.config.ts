import { defineConfig, devices } from "@playwright/test";
import { e2eEnv } from "./e2e/test-env";

const browserUse = {
  ...devices["Desktop Chrome"],
  launchOptions: {
    args: ["--host-resolver-rules=MAP host.docker.internal 127.0.0.1"],
  },
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
  },
  projects: [
    // Browser tests of the UI, mostly happy paths.
    { name: "chromium", testMatch: "**/*.pw.ts", use: browserUse },
    // Every API endpoint with its success and error responses (e2e/api). The
    // browser only signs the accounts in.
    { name: "api", testMatch: "api/**/*.api.ts", use: browserUse },
    // Checks that the api project called every route; runs after it.
    {
      name: "api-coverage",
      testMatch: "api/coverage.check.ts",
      dependencies: ["api"],
    },
  ],
  webServer: {
    command: "bun run e2e/start-stack.ts",
    url: "http://127.0.0.1:3100/health",
    reuseExistingServer: false,
    // A cold CI runner pulls Postgres and Keycloak, waits for Keycloak to boot
    // (up to 2 minutes, see e2e/start-stack.ts), then builds the app image.
    timeout: 600_000,
    env: e2eEnv,
  },
  globalTeardown: "./e2e/global-teardown.ts",
});
