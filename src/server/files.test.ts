import { describe, expect, test } from "bun:test";
import { featureValues } from "../shared/features";
import { cleanFileName, mayOpenFile, sniffFileType } from "./files";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === "string"
        ? [...value].map((char) => char.charCodeAt(0))
        : [value],
    ),
  );

describe("sniffFileType for receipts", () => {
  test("recognizes receipts by their content, not their name", async () => {
    expect(await sniffFileType("receipt", bytes("%PDF-1.7"))).toBe(
      "application/pdf",
    );
    expect(await sniffFileType("receipt", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(
      "image/jpeg",
    );
    const png = bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a);
    const ihdr = bytes(
      0,
      0,
      0,
      13,
      "IHDR",
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      1,
      8,
      6,
      0,
      0,
      0,
    );
    expect(
      await sniffFileType("receipt", new Uint8Array([...png, ...ihdr])),
    ).toBe("image/png");
    expect(
      await sniffFileType("receipt", bytes("RIFF", 0, 0, 0, 0, "WEBP")),
    ).toBe("image/webp");
    expect(await sniffFileType("receipt", bytes(0, 0, 0, 24, "ftypheic"))).toBe(
      "image/heic",
    );
    expect(
      await sniffFileType(
        "receipt",
        bytes(0, 0, 0, 24, "ftypmif1", 0, 0, 0, 0, "mif1heic"),
      ),
    ).toBe("image/heic");
  });

  test("rejects anything else", async () => {
    expect(await sniffFileType("receipt", bytes("<html><script>"))).toBeNull();
    expect(await sniffFileType("receipt", bytes("GIF89a"))).toBeNull();
    expect(
      await sniffFileType("receipt", bytes("PK", 3, 4, 20, 0, 0, 0)),
    ).toBeNull();
    expect(await sniffFileType("receipt", new Uint8Array())).toBeNull();
  });
});

describe("cleanFileName", () => {
  test("strips paths, quotes and control characters", () => {
    expect(cleanFileName("C:\\Users\\me\\Taxi.pdf")).toBe("Taxi.pdf");
    expect(cleanFileName('../../etc/"pass\nwd"')).toBe("passwd");
    expect(cleanFileName("   ")).toBe("file");
    expect(cleanFileName("   ", "receipt")).toBe("receipt");
    // Long names are cut to their last 200 characters before trimming, so
    // the cut never leaves a leading space.
    const long = `abc ${"b".repeat(195)}.png`;
    expect(cleanFileName(long)).toBe(`${"b".repeat(195)}.png`);
    expect(cleanFileName(long).length).toBeLessThanOrEqual(200);
  });
});

describe("sniffFileType for images", () => {
  test("accepts raster images browsers display", async () => {
    expect(await sniffFileType("image", bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(
      "image/jpeg",
    );
    expect(await sniffFileType("image", bytes("GIF89a"))).toBe("image/gif");
    expect(
      await sniffFileType("image", bytes("RIFF", 0, 0, 0, 0, "WEBP")),
    ).toBe("image/webp");
  });

  test("rejects SVG, PDF, HEIC and markup", async () => {
    expect(
      await sniffFileType(
        "image",
        bytes('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
      ),
    ).toBeNull();
    expect(await sniffFileType("image", bytes("%PDF-1.7"))).toBeNull();
    expect(
      await sniffFileType("image", bytes(0, 0, 0, 24, "ftypheic")),
    ).toBeNull();
    expect(await sniffFileType("image", bytes("<html><script>"))).toBeNull();
  });
});

describe("mayOpenFile", () => {
  const all = [...featureValues];
  const noExpenses = all.filter((feature) => feature !== "expenses");
  const admin = { isAdmin: true, teamMemberId: "admin", ownFeatures: all };
  const member = { isAdmin: false, teamMemberId: "ada", ownFeatures: all };
  const colleague = { isAdmin: false, teamMemberId: "bob", ownFeatures: all };
  const receipt = { kind: "receipt" as const, memberId: "ada" };
  const photo = { kind: "image" as const, memberId: "ada" };
  const logo = { kind: "image" as const, memberId: null };

  test("logos and photos are for everyone in the organization", () => {
    for (const viewer of [admin, member, colleague]) {
      expect(mayOpenFile(viewer, photo)).toBe(true);
      expect(mayOpenFile(viewer, logo)).toBe(true);
    }
    expect(mayOpenFile({ ...colleague, ownFeatures: noExpenses }, photo)).toBe(
      true,
    );
  });

  test("receipts are for their member and administrators only", () => {
    expect(mayOpenFile(member, receipt)).toBe(true);
    expect(mayOpenFile(admin, receipt)).toBe(true);
    expect(mayOpenFile(colleague, receipt)).toBe(false);
    // A receipt whose member was removed stays with administrators.
    expect(mayOpenFile(member, { ...receipt, memberId: null })).toBe(false);
    expect(mayOpenFile(admin, { ...receipt, memberId: null })).toBe(true);
  });

  test("receipts need the expenses feature, also for administrators", () => {
    expect(mayOpenFile({ ...member, ownFeatures: noExpenses }, receipt)).toBe(
      false,
    );
    expect(mayOpenFile({ ...admin, ownFeatures: noExpenses }, receipt)).toBe(
      false,
    );
  });
});
