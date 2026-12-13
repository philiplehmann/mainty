import { execFileSync } from "node:child_process";
import { e2eEnv } from "./test-env";

const composeEnvironment = {
  ...e2eEnv,
  COMPOSE_PROJECT_NAME: "maintenance-playwright",
};
const composeArgs = [
  "compose",
  "--project-name",
  "maintenance-playwright",
  "--file",
  "compose.yaml",
  "--env-file",
  ".env.example",
];
const testComposeArgs = [...composeArgs, "--file", "compose.test.yaml"];

async function waitForKeycloak() {
  const url = `${e2eEnv.KEYCLOAK_HOST_URL}/realms/maintenance/.well-known/openid-configuration`;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Wait while the Keycloak JVM boots and imports the realm.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`Keycloak did not become ready: ${url}`);
}

execFileSync(
  "docker",
  [...testComposeArgs, "down", "--volumes", "--remove-orphans"],
  {
    cwd: process.cwd(),
    env: composeEnvironment,
    stdio: "inherit",
  },
);
execFileSync(
  "docker",
  [...testComposeArgs, "up", "--detach", "--wait", "postgres", "keycloak"],
  {
    cwd: process.cwd(),
    env: composeEnvironment,
    stdio: "inherit",
  },
);
await waitForKeycloak();
execFileSync("bun", ["run", "db:migrate"], {
  cwd: process.cwd(),
  env: e2eEnv,
  stdio: "inherit",
});
// Fails the run if the migrations don't build exactly the schema in code.
execFileSync("bun", ["run", "db:check"], {
  cwd: process.cwd(),
  env: e2eEnv,
  stdio: "inherit",
});
execFileSync("bun", ["run", "e2e/seed.ts"], {
  cwd: process.cwd(),
  env: e2eEnv,
  stdio: "inherit",
});
execFileSync(
  "docker",
  [...testComposeArgs, "up", "--detach", "--build", "--wait", "app"],
  {
    cwd: process.cwd(),
    env: composeEnvironment,
    stdio: "inherit",
  },
);

await new Promise<void>(() => {});
