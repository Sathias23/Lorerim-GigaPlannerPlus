import { ByteReader, FormatError } from "./binary";
import type { SaveFile } from "./saveFile";

const PAPYRUS_GLOBAL_DATA = 1001;

/** Value types that name a script type before their value. */
const ARRAY_TYPES_WITH_SCRIPT: ReadonlySet<number> = new Set([1, 7, 11, 17]);

/** A script variable's value; a reference to another script object is given by its handle only. */
export type ScriptValue = null | string | number | boolean | { object: bigint } | ScriptValue[];

export interface ScriptInstance {
  scriptName: string;
  /** Variables by name, lowercase. Array members are expanded one level. */
  variables: ReadonlyMap<string, ScriptValue>;
}

type RawValue = ScriptValue | { array: bigint };

interface RawInstance {
  scriptName: string;
  values: RawValue[];
}

/**
 * Reads the saved variables of the scripts named in `scriptNames` (lowercase).
 * The block has no index, so everything before them is read too; it takes a
 * fraction of a second for a normal save.
 */
export function readScriptInstances(save: SaveFile, scriptNames: ReadonlySet<string>): ScriptInstance[] {
  const block = save.globalData.get(PAPYRUS_GLOBAL_DATA);
  if (!block) throw new FormatError("the save holds no script data");
  const reader = new ByteReader(block);
  reader.u16(); // script data version

  const strings = Array.from({ length: reader.u32() }, () => reader.wstring());
  const string = (): string => {
    const text = strings[reader.u32()];
    if (text === undefined) throw new FormatError(`bad script string at offset ${reader.offset}`);
    return text;
  };

  const scripts = new Map<string, { parent: string; members: string[] }>();
  for (let count = reader.u32(); count > 0; count--) {
    const name = string();
    const parent = string();
    const members = Array.from({ length: reader.u32() }, () => {
      const member = string();
      string(); // member type
      return member;
    });
    scripts.set(name.toLowerCase(), { parent, members });
  }
  /** Member names in stored order: the parent script's first. */
  const listMembers = (name: string): string[] => {
    const members: string[] = [];
    const seen = new Set<string>();
    for (let key = name.toLowerCase(); !seen.has(key); ) {
      seen.add(key);
      const script = scripts.get(key);
      if (!script) break;
      members.unshift(...script.members);
      key = script.parent.toLowerCase();
    }
    return members;
  };

  const wanted = new Map<bigint, RawInstance>();
  const instanceCount = reader.u32();
  for (let i = 0; i < instanceCount; i++) {
    const id = reader.u64();
    const scriptName = string();
    reader.skip(8); // attachment flags, reference, and a spare byte
    if (scriptNames.has(scriptName.toLowerCase())) wanted.set(id, { scriptName, values: [] });
  }
  const referenceCount = reader.u32();
  for (let i = 0; i < referenceCount; i++) reader.skip(12);

  const arrayLengths = new Map<bigint, number>();
  const arrayCount = reader.u32();
  for (let i = 0; i < arrayCount; i++) {
    const id = reader.u64();
    if (ARRAY_TYPES_WITH_SCRIPT.has(reader.u8())) reader.skip(4);
    arrayLengths.set(id, reader.u32());
  }

  reader.u32(); // script clock
  reader.skip(reader.u32() * 5); // running scripts

  const value = (): RawValue => {
    const type = reader.u8();
    switch (type) {
      case 0:
        reader.u32();
        return null;
      case 1:
        reader.u32(); // script type
        return { object: reader.u64() };
      case 2:
        return string();
      case 3:
        return reader.i32();
      case 4:
        return reader.f32();
      case 5:
        return reader.u32() !== 0;
      case 6:
        return value();
      case 11:
        reader.u32(); // script type
        return { array: reader.u64() };
      case 12:
      case 13:
      case 14:
      case 15:
      case 16:
        return { array: reader.u64() };
      default:
        throw new FormatError(`unknown script value type ${type} at offset ${reader.offset}`);
    }
  };

  const readObject = (): { id: bigint; values: RawValue[] } => {
    const id = reader.u64();
    const flags = reader.u8();
    reader.skip(8); // script state and an unknown field
    if ((flags & 4) !== 0) reader.skip(4);
    return { id, values: Array.from({ length: reader.u32() }, value) };
  };
  for (let i = 0; i < instanceCount; i++) {
    const { id, values } = readObject();
    const instance = wanted.get(id);
    if (instance) instance.values = values;
  }
  for (let i = 0; i < referenceCount; i++) readObject();

  const isArray = (raw: RawValue): raw is { array: bigint } =>
    raw !== null && typeof raw === "object" && "array" in raw;
  const wantedArrays = new Map<bigint, ScriptValue[]>();
  for (const { values } of wanted.values()) {
    for (const raw of values) if (isArray(raw)) wantedArrays.set(raw.array, []);
  }
  let arraysLeft = wantedArrays.size;
  for (let i = 0; i < arrayCount && arraysLeft > 0; i++) {
    const id = reader.u64();
    const items = wantedArrays.get(id);
    const length = arrayLengths.get(id);
    if (length === undefined) throw new FormatError(`unknown script array at offset ${reader.offset}`);
    for (let j = 0; j < length; j++) {
      const item = value();
      items?.push(isArray(item) ? null : item);
    }
    if (items) arraysLeft--;
  }

  return [...wanted.values()].map(({ scriptName, values }) => {
    const names = listMembers(scriptName);
    const variables = new Map<string, ScriptValue>();
    values.forEach((raw, index) => {
      const name = names[index];
      if (name === undefined) return;
      variables.set(name.toLowerCase(), isArray(raw) ? (wantedArrays.get(raw.array) ?? []) : raw);
    });
    return { scriptName, variables };
  });
}
