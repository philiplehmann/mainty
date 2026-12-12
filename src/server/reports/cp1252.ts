/**
 * Windows-1252 ("WinAnsi"): the encoding of the PDF standard fonts and of
 * DATEV import files.
 */

/** Code points 0x80–0x9F that differ from Latin-1. */
// biome-ignore format: a table
const EXTRA: Record<string, number> = {
  "€": 0x80, "‚": 0x82, ƒ: 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87,
  ˆ: 0x88, "‰": 0x89, Š: 0x8a, "‹": 0x8b, Œ: 0x8c, Ž: 0x8e, "‘": 0x91,
  "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98,
  "™": 0x99, š: 0x9a, "›": 0x9b, œ: 0x9c, ž: 0x9e, Ÿ: 0x9f,
};

export const QUESTION_MARK = 0x3f;

/** The Windows-1252 byte for one character, or "?" (0x3F) if it has none. */
export function winAnsi(char: string): number {
  const code = char.codePointAt(0) ?? QUESTION_MARK;
  if (code >= 0x20 && code <= 0x7e) return code;
  if (code >= 0xa0 && code <= 0xff) return code;
  return EXTRA[char] ?? QUESTION_MARK;
}

/** Encodes text as Windows-1252; characters it lacks become "?". */
export function encodeCp1252(text: string): Uint8Array<ArrayBuffer> {
  const chars = [...text];
  const bytes = new Uint8Array(chars.length);
  chars.forEach((char, index) => {
    bytes[index] =
      char === "\r" || char === "\n" ? char.charCodeAt(0) : winAnsi(char);
  });
  return bytes;
}
