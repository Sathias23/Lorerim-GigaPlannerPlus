import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { ByteReader, FormatError, decodeGameText } from "./binary";
import { makeFormKey, type FormKey } from "./saveFile";

/** The record types a save report names, by the plugin's top-level group. */
export const RECORD_TYPES = [
  "ALCH", "AMMO", "ARMO", "AVIF", "BOOK", "INGR", "KEYM", "LCTN", "LIGH", "MGEF", "MISC", "NPC_",
  "PERK", "QUST", "SCRL", "SHOU", "SLGM", "SPEL", "WEAP",
] as const;

export type RecordType = (typeof RECORD_TYPES)[number];

export const SPELL_KINDS = ["spell", "disease", "power", "lesser power", "ability"] as const;

export type SpellKind = (typeof SPELL_KINDS)[number];

export interface GameRecord {
  type: RecordType;
  editorId: string;
  /** In-game name; empty when the record has none or keeps it in a separate text file. */
  name: string;
  /** Quests: journal text by objective number. */
  objectives?: ReadonlyMap<number, string>;
  /** Quests: names of the people, places, and items its text mentions, by alias number. */
  aliases?: ReadonlyMap<number, string>;
  /** Spells: how the game lists it; absent for anything else (poisons, addictions…). */
  spellKind?: SpellKind;
  /** Perks: the next rank. */
  nextRank?: FormKey;
  /** Skills: the first rank of every perk in its tree. */
  treePerks?: readonly FormKey[];
  /** The player's own record: items and spells every new character has. */
  items?: ReadonlyArray<{ key: FormKey; count: number }>;
  spells?: readonly FormKey[];
}

export type RecordIndex = ReadonlyMap<FormKey, GameRecord>;

const HEADER_SIZE = 24;
const PLUGIN_FLAG_LOCALIZED = 0x80;
const RECORD_FLAG_COMPRESSED = 0x40000;
/** The actor record every player character is based on. */
export const PLAYER_RECORD_KEY = makeFormKey("Skyrim.esm", 0x7);

type FieldReaders = Readonly<Record<string, (field: Buffer) => unknown>>;

const FIELD_HEADER_SIZE = 6;

/** A field name as the number its four letters make in a plugin file. */
function fieldTag(name: string): number {
  return Buffer.from(name, "latin1").readUInt32LE(0);
}

const OVERSIZE_TAG = fieldTag("XXXX");

/**
 * Hands each field of a record that has a reader to it. Records hold far more
 * fields than are wanted, so the others are stepped over without being copied.
 */
function readFields(data: Buffer, readers: FieldReaders): void {
  const byTag = new Map(Object.entries(readers).map(([name, read]) => [fieldTag(name), read]));
  let oversize: number | null = null;
  for (let offset = 0; offset < data.length; ) {
    if (offset + FIELD_HEADER_SIZE > data.length) throw new FormatError("a record field is cut short");
    const tag = data.readUInt32LE(offset);
    const start = offset + FIELD_HEADER_SIZE;
    // `XXXX` gives the size of a next field too large for its own size number.
    const size: number = oversize ?? data.readUInt16LE(offset + 4);
    oversize = null;
    offset = start + size;
    if (offset > data.length) throw new FormatError("a record field is cut short");
    if (tag === OVERSIZE_TAG) oversize = data.readUInt32LE(start);
    else byTag.get(tag)?.(data.subarray(start, offset));
  }
}

/** Text of a zero-terminated field. */
function fieldText(field: Buffer): string {
  const end = field.indexOf(0);
  return decodeGameText(end === -1 ? field : field.subarray(0, end));
}

type ResolveFormId = (formId: number) => FormKey;

function readRecord(
  type: RecordType,
  key: FormKey,
  data: Buffer,
  localized: boolean,
  resolve: ResolveFormId,
  previous: GameRecord | undefined,
): GameRecord {
  // A plugin with separate text files stores only text ids: keep the text another plugin gave.
  const text = (field: Buffer, fallback: string | undefined) => (localized ? (fallback ?? "") : fieldText(field));
  const formKeys = (field: Buffer): FormKey[] => {
    const formId = field.length >= 4 ? field.readUInt32LE(0) : 0;
    return formId === 0 ? [] : [resolve(formId)];
  };
  const record: GameRecord = { type, editorId: "", name: "" };
  const fields: { [name: string]: (field: Buffer) => unknown } = {
    EDID: (field) => {
      record.editorId = fieldText(field);
    },
    FULL: (field) => {
      record.name = text(field, previous?.name);
    },
  };

  if (type === "QUST") {
    const objectives = new Map<number, string>();
    const aliases = new Map<number, string>();
    let objective = 0;
    let alias = 0;
    record.objectives = objectives;
    record.aliases = aliases;
    fields.QOBJ = (field) => (objective = field.readUInt16LE(0));
    fields.NNAM = (field) => objectives.set(objective, text(field, previous?.objectives?.get(objective)));
    fields.ALST = fields.ALLS = (field) => (alias = field.readUInt32LE(0));
    fields.ALID = (field) => aliases.set(alias, fieldText(field));
  } else if (type === "SPEL") {
    fields.SPIT = (field) => {
      const kind = SPELL_KINDS[field.readUInt32LE(8)];
      if (kind !== undefined) record.spellKind = kind;
    };
  } else if (type === "PERK") {
    fields.NNAM = (field) => {
      const [next] = formKeys(field);
      if (next !== undefined) record.nextRank = next;
    };
  } else if (type === "AVIF") {
    const treePerks: FormKey[] = [];
    record.treePerks = treePerks;
    fields.PNAM = (field) => treePerks.push(...formKeys(field));
  } else if (key === PLAYER_RECORD_KEY) {
    const items: Array<{ key: FormKey; count: number }> = [];
    const spells: FormKey[] = [];
    record.items = items;
    record.spells = spells;
    fields.CNTO = (field) => items.push({ key: resolve(field.readUInt32LE(0)), count: field.readInt32LE(4) });
    fields.SPLO = (field) => spells.push(...formKeys(field));
  }

  readFields(data, fields);
  return record;
}

/** Adds the records of one top-level group of `type`. */
function indexGroup(
  type: RecordType,
  group: Buffer,
  localized: boolean,
  resolve: ResolveFormId,
  index: Map<FormKey, GameRecord>,
): void {
  const typeTag = fieldTag(type);
  const childGroupTag = fieldTag("GRUP");
  const reader = new ByteReader(group);
  while (reader.remaining >= HEADER_SIZE) {
    const header = reader.skip(HEADER_SIZE);
    const tag = group.readUInt32LE(header);
    const size = group.readUInt32LE(header + 4);
    // A group in a group holds what belongs to one record, such as a quest's dialogue.
    if (tag === childGroupTag) {
      reader.skip(size - HEADER_SIZE);
      continue;
    }
    const data = reader.bytes(size);
    if (tag !== typeTag) continue;
    const key = resolve(group.readUInt32LE(header + 12));
    const compressed = (group.readUInt32LE(header + 8) & RECORD_FLAG_COMPRESSED) !== 0;
    index.set(
      key,
      readRecord(type, key, compressed ? inflateSync(data.subarray(4)) : data, localized, resolve, index.get(key)),
    );
  }
}

/** Adds one plugin's records to `index`, replacing what plugins loaded before it said. */
export function indexPlugin(pluginName: string, path: string, index: Map<FormKey, GameRecord>): void {
  const file = openSync(path, "r");
  try {
    const fileSize = fstatSync(file).size;
    const read = (offset: number, length: number): Buffer => {
      const bytes = Buffer.allocUnsafe(length);
      if (readSync(file, bytes, 0, length, offset) !== length) throw new FormatError("the plugin file is cut short");
      return bytes;
    };

    const header = read(0, HEADER_SIZE);
    if (header.toString("latin1", 0, 4) !== "TES4") throw new FormatError("not a plugin file");
    const headerDataSize = header.readUInt32LE(4);
    const localized = (header.readUInt32LE(8) & PLUGIN_FLAG_LOCALIZED) !== 0;
    const masters: string[] = [];
    readFields(read(HEADER_SIZE, headerDataSize), {
      MAST: (field) => masters.push(fieldText(field)),
    });
    // The top byte counts through the masters; anything past them is this plugin itself.
    const resolve: ResolveFormId = (formId) =>
      makeFormKey(masters[formId >>> 24] ?? pluginName, formId & 0xffffff);

    let offset = HEADER_SIZE + headerDataSize;
    while (offset + HEADER_SIZE <= fileSize) {
      const group = read(offset, HEADER_SIZE);
      const size = group.readUInt32LE(4);
      if (group.toString("latin1", 0, 4) !== "GRUP" || size < HEADER_SIZE) {
        throw new FormatError(`unexpected data at offset ${offset}`);
      }
      const type = RECORD_TYPES.find((entry) => entry === group.toString("latin1", 8, 12));
      if (type !== undefined && size > HEADER_SIZE) {
        indexGroup(type, read(offset + HEADER_SIZE, size - HEADER_SIZE), localized, resolve, index);
      }
      offset += size;
    }
  } finally {
    closeSync(file);
  }
}

/** Reads every plugin in load order, so the last one to change a record wins, as in the game. */
export function buildRecordIndex(plugins: ReadonlyArray<{ pluginName: string; path: string }>): {
  records: RecordIndex;
  unreadable: string[];
} {
  const records = new Map<FormKey, GameRecord>();
  const unreadable: string[] = [];
  for (const { pluginName, path } of plugins) {
    try {
      indexPlugin(pluginName, path, records);
    } catch {
      unreadable.push(pluginName);
    }
  }
  return { records, unreadable };
}
