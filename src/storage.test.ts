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
	test("recognizes receipts by their content, not their name", () => {
		expect(sniffReceiptType(bytes("%PDF-1.7"))).toBe("application/pdf");
		expect(sniffReceiptType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
		expect(sniffReceiptType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
			"image/png",
		);
		expect(sniffReceiptType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe(
			"image/webp",
		);
		expect(sniffReceiptType(bytes(0, 0, 0, 24, "ftypheic"))).toBe("image/heic");
	});

	test("rejects anything else", () => {
		expect(sniffReceiptType(bytes("<html><script>"))).toBeNull();
		expect(sniffReceiptType(bytes("GIF89a"))).toBeNull();
		expect(sniffReceiptType(new Uint8Array())).toBeNull();
	});
});

describe("cleanFileName", () => {
	test("strips paths, quotes and control characters", () => {
		expect(cleanFileName("C:\\Users\\me\\Taxi.pdf")).toBe("Taxi.pdf");
		expect(cleanFileName('../../etc/"pass\nwd"')).toBe("passwd");
		expect(cleanFileName("   ")).toBe("receipt");
	});
});
