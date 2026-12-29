/** Thrown when bytes do not follow the format the caller expects. */
export class FormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FormatError";
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
const windows1252 = new TextDecoder("windows-1252");

/** Game text: UTF-8 when it is valid UTF-8, else the Windows code page older tools write. */
export function decodeGameText(bytes: Uint8Array): string {
  try {
    return utf8.decode(bytes);
  } catch {
    return windows1252.decode(bytes);
  }
}

/** Reads a buffer front to back; every read past the end is a `FormatError`. */
export class ByteReader {
  readonly buffer: Buffer;
  offset: number;

  constructor(buffer: Buffer, offset = 0) {
    this.buffer = buffer;
    this.offset = offset;
  }

  get remaining(): number {
    return this.buffer.length - this.offset;
  }

  /** Moves past `length` bytes and returns where they start. */
  skip(length: number): number {
    const start = this.offset;
    if (length < 0 || length > this.remaining) {
      throw new FormatError(`needed ${length} bytes at offset ${start}, only ${this.remaining} are left`);
    }
    this.offset = start + length;
    return start;
  }

  bytes(length: number): Buffer {
    const start = this.skip(length);
    return this.buffer.subarray(start, start + length);
  }

  u8(): number {
    return this.buffer.readUInt8(this.skip(1));
  }

  u16(): number {
    return this.buffer.readUInt16LE(this.skip(2));
  }

  u32(): number {
    return this.buffer.readUInt32LE(this.skip(4));
  }

  i32(): number {
    return this.buffer.readInt32LE(this.skip(4));
  }

  f32(): number {
    return this.buffer.readFloatLE(this.skip(4));
  }

  u64(): bigint {
    return this.buffer.readBigUInt64LE(this.skip(8));
  }

  /** A 3-byte big-endian reference id, resolved to a form by `SaveFile.resolveRef`. */
  ref(): number {
    return this.buffer.readUIntBE(this.skip(3), 3);
  }

  /** The save format's variable-size count: the low two bits of the first byte give the width. */
  vsval(): number {
    if (this.remaining < 1) this.skip(1);
    const width = this.buffer.readUInt8(this.offset) & 3;
    if (width === 0) return this.u8() >>> 2;
    if (width === 1) return this.u16() >>> 2;
    return this.u32() >>> 2;
  }

  /** Text with a 2-byte length in front. */
  wstring(): string {
    return decodeGameText(this.bytes(this.u16()));
  }
}

/** Decompresses one raw LZ4 block, the compression Skyrim SE saves use. */
export function decompressLz4Block(source: Buffer, outputLength: number): Buffer {
  const output = Buffer.alloc(outputLength);
  const reader = new ByteReader(source);
  let written = 0;

  const readLength = (nibble: number): number => {
    let length = nibble;
    if (nibble === 15) {
      let more: number;
      do {
        more = reader.u8();
        length += more;
      } while (more === 255);
    }
    return length;
  };

  while (reader.remaining > 0) {
    const token = reader.u8();
    const literals = readLength(token >>> 4);
    if (written + literals > outputLength) throw new FormatError("LZ4 data is longer than declared");
    reader.bytes(literals).copy(output, written);
    written += literals;
    // The last sequence is literals only.
    if (reader.remaining === 0) break;

    const distance = reader.u16();
    const matchLength = readLength(token & 15) + 4;
    if (distance === 0 || distance > written) throw new FormatError("LZ4 match points before the data");
    if (written + matchLength > outputLength) throw new FormatError("LZ4 data is longer than declared");
    // Byte by byte: a match may overlap the bytes it is writing.
    for (let i = 0; i < matchLength; i++) {
      output[written] = output[written - distance]!;
      written++;
    }
  }
  if (written !== outputLength) {
    throw new FormatError(`LZ4 data gave ${written} bytes, ${outputLength} were declared`);
  }
  return output;
}
