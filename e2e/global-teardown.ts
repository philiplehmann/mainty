import { execFileSync } from "node:child_process";
import { e2eEnv } from "./test-env";

export default function globalTeardown(): void {
  const env = { ...e2eEnv, COMPOSE_PROJECT_NAME: "maintenance-playwright" };
  execFileSync(
    "docker",
    [
      "compose",
      "--project-name",
      "maintenance-playwright",
      "--file",
      "compose.yaml",
      "--file",
      "compose.test.yaml",
      "--env-file",
      ".env.example",
      "down",
      "--volumes",
      "--remove-orphans",
    ],
    { cwd: process.cwd(), env, stdio: "inherit" },
  );
}
