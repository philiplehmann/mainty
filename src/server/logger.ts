/**
 * Structured logging: one JSON object per line on stdout (info) or stderr
 * (warnings and errors), so log collectors can parse and filter every entry.
 * Each entry has `level`, `time` and `msg`; extra fields go next to them, and
 * an `error` field is expanded into its name, message, stack and cause.
 */

type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

function serializeError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return error;
  return {
    name: error.name,
    message: error.message,
    stack: error.stack,
    // Bun SQL puts the SQLSTATE on `errno`; Drizzle wraps errors in `cause`.
    ...("errno" in error ? { errno: error.errno } : {}),
    ...(error.cause !== undefined && depth < 3
      ? { cause: serializeError(error.cause, depth + 1) }
      : {}),
  };
}

/**
 * JSON that never throws, so logging can't break the request it describes:
 * BigInts become strings, repeated objects (cycles) `[Circular]`, and anything
 * else that fails falls back to the message alone.
 */
function stringify(entry: Fields): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(entry, (_key, value: unknown) => {
      if (typeof value === "bigint") return value.toString();
      if (typeof value === "object" && value !== null) {
        if (seen.has(value)) return "[Circular]";
        seen.add(value);
      }
      return value;
    });
  } catch {
    return JSON.stringify({
      level: entry.level,
      time: entry.time,
      msg: entry.msg,
    });
  }
}

function write(level: Level, msg: string, fields: Fields = {}): void {
  const entry: Fields = { level, time: new Date().toISOString(), msg };
  for (const [key, value] of Object.entries(fields))
    entry[key] = key === "error" ? serializeError(value) : value;
  const line = stringify(entry);
  if (level === "info") console.info(line);
  else console.error(line);
}

export const log = {
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};
