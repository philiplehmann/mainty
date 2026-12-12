import { describe, expect, test } from "bun:test";
import {
  featureValues,
  memberFeatures,
  normalizeFeatures,
  normalizeOverrides,
  viewerFeatures,
} from "./features";

describe("memberFeatures", () => {
  test("follows the organization without overrides", () => {
    expect(memberFeatures(["time", "expenses"])).toEqual(["time", "expenses"]);
    expect(memberFeatures([...featureValues])).toEqual([...featureValues]);
  });

  test("overrides turn single features on and off", () => {
    expect(
      memberFeatures(["planning", "expenses"], {
        enabled: ["absences"],
        disabled: ["expenses"],
      }),
    ).toEqual(["planning", "absences"]);
  });

  test("projects need time tracking", () => {
    expect(memberFeatures(["projects"])).toEqual([]);
    expect(
      memberFeatures(["time", "projects"], { enabled: [], disabled: ["time"] }),
    ).toEqual([]);
    expect(
      memberFeatures(["projects"], { enabled: ["time"], disabled: [] }),
    ).toEqual(["time", "projects"]);
  });
});

describe("viewerFeatures", () => {
  const others = [
    { enabled: ["absences" as const], disabled: [] },
    { enabled: [], disabled: ["expenses" as const] },
  ];

  test("members get their own features only", () => {
    expect(
      viewerFeatures(
        false,
        ["expenses"],
        { enabled: [], disabled: [] },
        others,
      ),
    ).toEqual(["expenses"]);
  });

  test("administrators also get what anyone else uses", () => {
    expect(
      viewerFeatures(
        true,
        ["expenses"],
        { enabled: [], disabled: ["expenses"] },
        others,
      ),
    ).toEqual(["absences", "expenses"]);
  });
});

describe("normalization", () => {
  test("drops unknown and duplicate features and keeps the canonical order", () => {
    expect(
      normalizeFeatures(["expenses", "bogus", "time", "expenses"]),
    ).toEqual(["time", "expenses"]);
  });

  test("a feature both on and off is off", () => {
    expect(
      normalizeOverrides({ enabled: ["time", "teams"], disabled: ["time"] }),
    ).toEqual({ enabled: ["teams"], disabled: ["time"] });
  });
});
