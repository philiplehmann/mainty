import { defineConfig, devices } from "@playwright/test";
import { e2eEnv } from "./e2e/test-env";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.pw.ts",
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
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: ["--host-resolver-rules=MAP host.docker.internal 127.0.0.1"],
        },
      },
    },
  ],
  webServer: {
    command: "bun run e2e/start-stack.ts",
    url: "http://127.0.0.1:3100/health",
    reuseExistingServer: false,
    timeout: 120_000,
    env: e2eEnv,
  },
  globalTeardown: "./e2e/global-teardown.ts",
});
