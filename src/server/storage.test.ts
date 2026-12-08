import { describe, expect, test } from "bun:test";
import { cleanFileName, sniffReceiptType } from "./storage";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === "string"
        ? [...value].map((char) => char.charCodeAt(0))
        : [value],
    ),
  );

describe("sniffReceiptType", () => {
  test("recognizes receipts by their content, not their name", async () => {
    expect(await sniffReceiptType(bytes("%PDF-1.7"))).toBe("application/pdf");
    expect(await sniffReceiptType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(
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
    expect(await sniffReceiptType(new Uint8Array([...png, ...ihdr]))).toBe(
      "image/png",
    );
    expect(await sniffReceiptType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe(
      "image/webp",
    );
    expect(await sniffReceiptType(bytes(0, 0, 0, 24, "ftypheic"))).toBe(
      "image/heic",
    );
    expect(
      await sniffReceiptType(
        bytes(0, 0, 0, 24, "ftypmif1", 0, 0, 0, 0, "mif1heic"),
      ),
    ).toBe("image/heic");
  });

  test("rejects anything else", async () => {
    expect(await sniffReceiptType(bytes("<html><script>"))).toBeNull();
    expect(await sniffReceiptType(bytes("GIF89a"))).toBeNull();
    expect(await sniffReceiptType(bytes("PK", 3, 4, 20, 0, 0, 0))).toBeNull();
    expect(await sniffReceiptType(new Uint8Array())).toBeNull();
  });
});

describe("cleanFileName", () => {
  test("strips paths, quotes and control characters", () => {
    expect(cleanFileName("C:\\Users\\me\\Taxi.pdf")).toBe("Taxi.pdf");
    expect(cleanFileName('../../etc/"pass\nwd"')).toBe("passwd");
    expect(cleanFileName("   ")).toBe("receipt");
  });
});
