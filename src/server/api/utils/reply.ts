/** Sends a `{ status, body }` result: sets the response status, returns the body. */
export function reply<Result extends { status: number; body: unknown }>(
  set: { status?: number | string },
  result: Result,
): Result["body"] {
  set.status = result.status;
  return result.body;
}
