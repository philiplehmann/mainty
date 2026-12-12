import { z } from "zod/mini";

// Building blocks for request schemas that the server enforces and the client
// checks before sending. They mirror the database constraints. `zod/mini` keeps
// the client bundle small; its schemas work in Elysia like full Zod.

export const id = z.string().check(z.minLength(1), z.maxLength(120));
export const isoDate = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));
export const clock = z.string().check(z.regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/));
export const endClock = z
  .string()
  .check(z.regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/));
