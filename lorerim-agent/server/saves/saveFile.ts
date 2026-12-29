import { inflateSync } from "node:zlib";
import { ByteReader, FormatError, decompressLz4Block } from "./binary";

const MAGIC = "TESV_SAVEGAME";
/** The Skyrim Special Edition save header version. */
const SUPPORTED_VERSION = 12;
const COMPRESSION_ZLIB = 1;
const COMPRESSION_LZ4 = 2;
const BYTES_PER_SCREENSHOT_PIXEL = 4;
/** Ten u32 table offsets and counts are followed by this many unused bytes. */
const LOCATION_TABLE_PADDING = 60;

const FILETIME_UNIX_EPOCH = 116_444_736_000_000_000n;
const FILETIME_TICKS_PER_MS = 10_000n;

/** What the start of a save file says without decompressing it. */
export interface SaveHeader {
  saveNumber: number;
  characterName: string;
  level: number;
  location: string;
  /** Played time as the game writes it: hours.minutes.seconds. */
  playTime: string;
  /** Editor id of the player's race, e.g. "BretonRace". */
  raceEditorId: string;
  sex: "male" | "female";
  xp: number;
  xpForNextLevel: number;
  /** When the game wrote the save, ISO 8601. */
  savedAt: string;
}

/** A record the save changed: its form, what changed, and the changed data. */
export interface ChangeForm {
  formId: number;
  flags: number;
  type: number;
  /** The (decompressed) change data. */
  readData: () => Buffer;
}

/** A form as a save-independent key: the plugin that defines it plus its id inside that plugin. */
export type FormKey = string;

/** Plugin name of forms the game made while playing, such as brewed potions. */
export const CREATED_PLUGIN = "created";

export function makeFormKey(plugin: string, localId: number): FormKey {
  return `${plugin.toLowerCase()}:${localId.toString(16)}`;
}

/** The change form type numbers this package reads. */
export const CHANGE_FORM_TYPE = { actorReference: 1, quest: 8, actorBase: 9 } as const;

export interface SaveFile {
  header: SaveHeader;
  /** Load order of full plugins, then of light plugins, when the game was saved. */
  plugins: { full: string[]; light: string[] };
  /** Global data blocks by type number. */
  globalData: ReadonlyMap<number, Buffer>;
  changeForms: readonly ChangeForm[];
  /** The form id a 3-byte reference stands for, or null for "none" and unreadable references. */
  resolveRef: (ref: number) => number | null;
  /** The form's key, or null when its plugin is not in the save's load order. */
  formKey: (formId: number) => FormKey | null;
}

function readHeader(file: Buffer): { header: SaveHeader; compression: number; bodyOffset: number } {
  if (file.length < MAGIC.length + 4 || file.toString("latin1", 0, MAGIC.length) !== MAGIC) {
    throw new FormatError("not a Skyrim save file (wrong signature)");
  }
  const reader = new ByteReader(file, MAGIC.length);
  const headerSize = reader.u32();
  const headerStart = reader.offset;
  const version = reader.u32();
  if (version !== SUPPORTED_VERSION) {
    throw new FormatError(`save format version ${version} is not supported (expected ${SUPPORTED_VERSION})`);
  }
  const saveNumber = reader.u32();
  const characterName = reader.wstring();
  const level = reader.u32();
  const location = reader.wstring();
  const playTime = reader.wstring();
  const raceEditorId = reader.wstring();
  const sex = reader.u16() === 0 ? "male" : "female";
  const xp = reader.f32();
  const xpForNextLevel = reader.f32();
  const fileTime = reader.u64();
  const width = reader.u32();
  const height = reader.u32();
  const compression = reader.u16();

  const savedAtMs = Number((fileTime - FILETIME_UNIX_EPOCH) / FILETIME_TICKS_PER_MS);
  const savedAt = new Date(savedAtMs);
  if (Number.isNaN(savedAt.getTime())) throw new FormatError("the save date is out of range");

  return {
    header: {
      saveNumber,
      characterName,
      level,
      location,
      playTime,
      raceEditorId,
      sex,
      xp,
      xpForNextLevel,
      savedAt: savedAt.toISOString(),
    },
    compression,
    bodyOffset: headerStart + headerSize + width * height * BYTES_PER_SCREENSHOT_PIXEL,
  };
}

/** Reads the header alone. `start` may be just the first few kilobytes of the file. */
export function parseSaveHeader(start: Buffer): SaveHeader {
  return readHeader(start).header;
}

function readBody(file: Buffer, bodyOffset: number, compression: number): Buffer {
  const reader = new ByteReader(file);
  reader.skip(bodyOffset);
  if (compression === 0) return reader.bytes(reader.remaining);
  const uncompressedLength = reader.u32();
  const compressed = reader.bytes(reader.u32());
  if (compression === COMPRESSION_LZ4) return decompressLz4Block(compressed, uncompressedLength);
  if (compression === COMPRESSION_ZLIB) return inflateSync(compressed);
  throw new FormatError(`unknown save compression ${compression}`);
}

function readChangeForm(reader: ByteReader): Omit<ChangeForm, "formId"> & { ref: number } {
  const ref = reader.ref();
  const flags = reader.u32();
  const typeByte = reader.u8();
  reader.u8(); // change form version
  // The top two bits give the width of both length fields.
  const lengthWidth = typeByte >>> 6;
  if (lengthWidth === 3) throw new FormatError(`bad change form length width at ${reader.offset}`);
  const readLength = () => (lengthWidth === 0 ? reader.u8() : lengthWidth === 1 ? reader.u16() : reader.u32());
  const storedLength = readLength();
  const uncompressedLength = readLength();
  const data = reader.bytes(storedLength);
  return {
    ref,
    flags,
    type: typeByte & 0x3f,
    readData: () => (uncompressedLength === 0 ? data : inflateSync(data)),
  };
}

/** Reads a whole save file. Throws `FormatError` when it is damaged or another format. */
export function parseSave(file: Buffer): SaveFile {
  const { header, compression, bodyOffset } = readHeader(file);
  const reader = new ByteReader(readBody(file, bodyOffset, compression));

  reader.u8(); // form version
  const pluginInfoSize = reader.u32();
  const pluginInfoEnd = reader.offset + pluginInfoSize;
  const full = Array.from({ length: reader.u8() }, () => reader.wstring());
  const light = Array.from({ length: reader.u16() }, () => reader.wstring());
  if (reader.offset !== pluginInfoEnd) throw new FormatError("the save's plugin list has an unexpected size");

  const locationTable = Array.from({ length: 10 }, () => reader.u32());
  reader.skip(LOCATION_TABLE_PADDING);
  const [globalCount1, globalCount2, globalCount3, changeFormCount] = locationTable.slice(6) as [
    number,
    number,
    number,
    number,
  ];

  const globalData = new Map<number, Buffer>();
  const readGlobalTable = (count: number) => {
    for (let i = 0; i < count; i++) {
      const type = reader.u32();
      globalData.set(type, reader.bytes(reader.u32()));
    }
  };
  readGlobalTable(globalCount1);
  readGlobalTable(globalCount2);

  const rawForms = Array.from({ length: changeFormCount }, () => readChangeForm(reader));

  // The game counts one block too few here: the third table always holds one more.
  readGlobalTable(globalCount3 + 1);
  const formIdCount = reader.u32();
  const formIdBytes = reader.bytes(formIdCount * 4);

  const resolveRef = (ref: number): number | null => {
    const value = ref & 0x3fffff;
    switch (ref >>> 22) {
      case 0:
        // Entry 1 is the first one in the table; 0 means "none".
        return value === 0 || value > formIdCount ? null : formIdBytes.readUInt32LE((value - 1) * 4);
      case 1:
        return value;
      case 2:
        return (0xff000000 | value) >>> 0;
      default:
        return null;
    }
  };

  const formKey = (formId: number): FormKey | null => {
    const top = formId >>> 24;
    if (top === 0xff) return makeFormKey(CREATED_PLUGIN, formId & 0xffffff);
    const plugin = top === 0xfe ? light[(formId >>> 12) & 0xfff] : full[top];
    if (plugin === undefined) return null;
    return makeFormKey(plugin, top === 0xfe ? formId & 0xfff : formId & 0xffffff);
  };

  const changeForms: ChangeForm[] = [];
  for (const { ref, ...form } of rawForms) {
    const formId = resolveRef(ref);
    if (formId !== null) changeForms.push({ formId, ...form });
  }

  return { header, plugins: { full, light }, globalData, changeForms, resolveRef, formKey };
}
