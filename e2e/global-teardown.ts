import { execFileSync } from "node:child_process";
import { e2eEnv } from "./test-env";

export default function globalTeardown(): void {
	execFileSync(
		"docker",
		[
			"compose",
			"--project-name",
			"maintenance-playwright",
			"--env-file",
			".env.example",
			"down",
			"--volumes",
			"--remove-orphans",
		],
		{ cwd: process.cwd(), env: e2eEnv, stdio: "inherit" },
	);
}
