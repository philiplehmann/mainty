import { execFileSync, spawn } from "node:child_process";
import { e2eEnv } from "./test-env";

const project = "maintenance-playwright";
const composeArgs = [
	"compose",
	"--project-name",
	project,
	"--env-file",
	".env.example",
];

function compose(...args: string[]) {
	execFileSync("docker", [...composeArgs, ...args], {
		cwd: process.cwd(),
		env: e2eEnv,
		stdio: "inherit",
	});
}

async function waitForKeycloak() {
	const url = `${e2eEnv.OIDC_ISSUER}/.well-known/openid-configuration`;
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

compose("down", "--volumes", "--remove-orphans");
compose("up", "--detach", "--wait", "postgres", "keycloak");
await waitForKeycloak();
execFileSync("bun", ["run", "db:push"], {
	cwd: process.cwd(),
	env: e2eEnv,
	stdio: "inherit",
});
execFileSync("bun", ["run", "e2e/seed.ts"], {
	cwd: process.cwd(),
	env: e2eEnv,
	stdio: "inherit",
});

const api = spawn("bun", ["--watch", "src/api-server.ts"], {
	cwd: process.cwd(),
	env: e2eEnv,
	stdio: "inherit",
});
api.stdout?.on("data", (chunk) => process.stdout.write(`[api] ${chunk}`));
api.stderr?.on("data", (chunk) => process.stderr.write(`[api] ${chunk}`));
const web = spawn("bun", ["run", "dev:web"], {
	cwd: process.cwd(),
	env: e2eEnv,
	stdio: "inherit",
});
web.stdout?.on("data", (chunk) => process.stdout.write(`[web] ${chunk}`));
web.stderr?.on("data", (chunk) => process.stderr.write(`[web] ${chunk}`));

let stopping = false;
function stop(code = 0) {
	if (stopping) return;
	stopping = true;
	api.kill("SIGTERM");
	web.kill("SIGTERM");
	setTimeout(() => process.exit(code), 100).unref();
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
api.on("exit", (code) => stop(code ?? 1));
web.on("exit", (code) => stop(code ?? 1));
