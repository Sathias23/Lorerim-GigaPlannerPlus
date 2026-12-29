import { describe, expect, it } from "vitest";
import { ByteReader, FormatError, decodeGameText, decompressLz4Block } from "./binary";
import { ByteWriter, literalLz4Block } from "./testFixtures";

describe("ByteReader", () => {
  it("reads variable-size counts of every width", () => {
    const values = [0, 63, 64, 16383, 16384, 1_000_000];
    const writer = new ByteWriter();
    writer.each(values, (value) => writer.vsval(value));
    const reader = new ByteReader(writer.build());

    expect(values.map(() => reader.vsval())).toEqual(values);
    expect(reader.remaining).toBe(0);
  });

  it("refuses to read past the end instead of returning part of a value", () => {
    const reader = new ByteReader(Buffer.from([1, 2, 3]));

    expect(() => reader.u32()).toThrow(FormatError);
    expect(reader.u16()).toBe(0x0201);
    expect(() => reader.bytes(-1)).toThrow(FormatError);
    expect(() => new ByteReader(Buffer.alloc(0)).vsval()).toThrow(FormatError);
  });
});

describe("decodeGameText", () => {
  it("reads UTF-8, and Windows text that is not valid UTF-8", () => {
    expect(decodeGameText(Buffer.from("Café", "utf8"))).toBe("Café");
    expect(decodeGameText(Buffer.from([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
  });
});

describe("decompressLz4Block", () => {
  it("copies literals, including lengths that need extra bytes", () => {
    for (const length of [0, 14, 15, 270, 1000]) {
      const data = Buffer.from(Array.from({ length }, (_, index) => index % 251));
      expect(decompressLz4Block(literalLz4Block(data), length).equals(data)).toBe(true);
    }
  });

  it("repeats a match that overlaps itself", () => {
    // "ab", then 4 + 15 + 3 bytes from 2 back, then "!" as the closing literals.
    const block = Buffer.from([0x2f, 0x61, 0x62, 2, 0, 3, 0x10, 0x21]);

    expect(decompressLz4Block(block, 25).toString()).toBe(`${"ab".repeat(12)}!`);
  });

  it("rejects damaged data", () => {
    expect(() => decompressLz4Block(Buffer.from([0x10, 0x61, 9, 0, 0]), 10)).toThrow(/before the data/);
    expect(() => decompressLz4Block(literalLz4Block(Buffer.from("abc")), 4)).toThrow(/3 bytes, 4/);
    expect(() => decompressLz4Block(literalLz4Block(Buffer.from("abc")), 2)).toThrow(/longer than declared/);
    expect(() => decompressLz4Block(Buffer.from([0xf0]), 20)).toThrow(FormatError);
  });
});
