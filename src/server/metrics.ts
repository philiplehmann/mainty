/**
 * Request metrics in the Prometheus text format, served at `GET /metrics`.
 *
 * Kept in-process and dependency-free: a request counter and a duration
 * histogram per method, route and status, plus process memory and uptime.
 * Requests are labelled with their route template (see `setRouteTemplates`)
 * so IDs and tokens in paths never become label values.
 */

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

interface Series {
  labels: string;
  count: number;
  sum: number;
  buckets: number[];
}

const series = new Map<string, Series>();

function escapeLabel(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
}

/** A registered route template, split for matching. */
interface Template {
  path: string;
  segments: string[];
  /** Static segments count first, so `/api/orgs/:org/x` beats `/api/*`. */
  rank: number;
}

let templates: Template[] = [];

/**
 * Sets the route templates (`/api/orgs/:org/expenses`, `/*`) that requests are
 * labelled with. Labelling by template rather than by path keeps the number
 * of series bounded and keeps tokens in paths (calendar feeds) out of the
 * metrics.
 */
export function setRouteTemplates(paths: readonly string[]): void {
  templates = [...new Set(paths)]
    .map((path) => {
      const segments = path.split("/");
      const rank = segments.filter(
        (part) => part !== "*" && !part.startsWith(":"),
      ).length;
      return { path, segments, rank: path.endsWith("*") ? rank - 0.5 : rank };
    })
    .sort((a, b) => b.rank - a.rank);
}

function matches({ segments }: Template, parts: readonly string[]): boolean {
  for (const [index, segment] of segments.entries()) {
    if (segment === "*") return true;
    const part = parts[index];
    if (part === undefined) return false;
    if (!segment.startsWith(":") && segment !== part) return false;
  }
  return segments.length === parts.length;
}

/** The template `path` matches, or `unmatched`. */
export function routeOf(path: string): string {
  const parts = path.split("/");
  return (
    templates.find((template) => matches(template, parts))?.path ?? "unmatched"
  );
}

const METHODS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

export function recordRequest(
  method: string,
  route: string,
  status: number,
  seconds: number,
): void {
  // Anything a client can choose freely is folded into one value.
  const methodLabel = METHODS.has(method) ? method : "OTHER";
  const labels = `method="${methodLabel}",route="${escapeLabel(route)}",status="${status}"`;
  let entry = series.get(labels);
  if (!entry) {
    entry = { labels, count: 0, sum: 0, buckets: BUCKETS.map(() => 0) };
    series.set(labels, entry);
  }
  entry.count += 1;
  entry.sum += seconds;
  BUCKETS.forEach((bound, index) => {
    if (seconds <= bound && entry)
      entry.buckets[index] = (entry.buckets[index] ?? 0) + 1;
  });
}

/** Every metric in the Prometheus text exposition format. */
export function metricsText(): string {
  const lines: string[] = [
    "# HELP http_requests_total HTTP requests handled.",
    "# TYPE http_requests_total counter",
  ];
  for (const { labels, count } of series.values())
    lines.push(`http_requests_total{${labels}} ${count}`);
  lines.push(
    "# HELP http_request_duration_seconds HTTP request duration.",
    "# TYPE http_request_duration_seconds histogram",
  );
  for (const { labels, count, sum, buckets } of series.values()) {
    BUCKETS.forEach((bound, index) => {
      lines.push(
        `http_request_duration_seconds_bucket{${labels},le="${bound}"} ${buckets[index] ?? 0}`,
      );
    });
    lines.push(
      `http_request_duration_seconds_bucket{${labels},le="+Inf"} ${count}`,
      `http_request_duration_seconds_sum{${labels}} ${sum}`,
      `http_request_duration_seconds_count{${labels}} ${count}`,
    );
  }
  const memory = process.memoryUsage();
  lines.push(
    "# HELP process_resident_memory_bytes Resident memory size in bytes.",
    "# TYPE process_resident_memory_bytes gauge",
    `process_resident_memory_bytes ${memory.rss}`,
    "# HELP process_heap_used_bytes JavaScript heap in use, in bytes.",
    "# TYPE process_heap_used_bytes gauge",
    `process_heap_used_bytes ${memory.heapUsed}`,
    "# HELP process_uptime_seconds Seconds since the process started.",
    "# TYPE process_uptime_seconds gauge",
    `process_uptime_seconds ${process.uptime()}`,
  );
  return `${lines.join("\n")}\n`;
}
