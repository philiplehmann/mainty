/** The public application origin, used for same-origin checks and feed URLs. */
export function appOrigin(): string {
  return new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000").origin;
}
