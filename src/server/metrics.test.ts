import { describe, expect, test } from "bun:test";
import {
  metricsText,
  recordRequest,
  routeOf,
  setRouteTemplates,
} from "./metrics";

describe("routeOf", () => {
  test("labels requests with the most specific registered template", () => {
    setRouteTemplates([
      "/health",
      "/api/orgs/:org/expenses",
      "/api/orgs/:org/expenses/:id",
      "/api/calendar/:file",
      "/*",
    ]);
    expect(routeOf("/health")).toBe("/health");
    expect(routeOf("/api/orgs/acme/expenses")).toBe("/api/orgs/:org/expenses");
    expect(routeOf("/api/orgs/acme/expenses/e1")).toBe(
      "/api/orgs/:org/expenses/:id",
    );
    // Calendar feed tokens never become label values.
    expect(routeOf("/api/calendar/s3cr3t-token.ics")).toBe(
      "/api/calendar/:file",
    );
    expect(routeOf("/api/anything/else")).toBe("/*");
    setRouteTemplates(["/health"]);
    expect(routeOf("/api/random-1")).toBe("unmatched");
  });
});

describe("metricsText", () => {
  test("counts requests in cumulative histogram buckets", () => {
    recordRequest("GET", "/api/test-route", 200, 0.02);
    recordRequest("GET", "/api/test-route", 200, 3);
    recordRequest("BREW", "/api/test-route", 200, 0.1);
    const text = metricsText();
    const labels = 'method="GET",route="/api/test-route",status="200"';
    expect(text).toContain(`http_requests_total{${labels}} 2`);
    expect(text).toContain(
      `http_request_duration_seconds_bucket{${labels},le="0.025"} 1`,
    );
    expect(text).toContain(
      `http_request_duration_seconds_bucket{${labels},le="5"} 2`,
    );
    expect(text).toContain(
      `http_request_duration_seconds_bucket{${labels},le="+Inf"} 2`,
    );
    expect(text).toContain(
      'http_requests_total{method="OTHER",route="/api/test-route",status="200"} 1',
    );
    expect(text).toContain("process_resident_memory_bytes ");
  });
});
