import { config } from "../config";

const TIMEOUT_MS = 8_000;

/** A tracker answered with an error, or couldn't be reached. */
export class TrackerError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * End-to-end tests point every tracker call at a fake server
 * (`e2e/tracker-mock.ts`), keeping the original host in the path.
 */
function routed(url: string): string {
  const override = config.playwrightTest
    ? config.trackerApiOverride
    : undefined;
  if (!override) return url;
  const target = new URL(url);
  return `${override}/${target.host}${target.pathname}${target.search}`;
}

/** Calls a tracker API and returns its JSON (null for 204). Never follows redirects. */
export async function trackerJson<T>(
  name: string,
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: unknown },
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(routed(url), {
      method: init.method ?? "GET",
      headers: {
        Accept: "application/json",
        ...(init.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new TrackerError(502, `${name} could not be reached.`);
  }
  if (response.status === 401 || response.status === 403)
    throw new TrackerError(
      response.status,
      `${name} rejected the credentials.`,
    );
  if (response.status === 404)
    throw new TrackerError(404, `${name} doesn't know this item.`);
  if (!response.ok)
    throw new TrackerError(
      response.status,
      `${name} answered with an error (${response.status}).`,
    );
  if (response.status === 204) return null as T;
  return (await response.json().catch(() => null)) as T;
}
