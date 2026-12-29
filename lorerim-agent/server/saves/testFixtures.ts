import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";

/** Builds binary game files for tests. Nothing here comes from a real save. */
export class ByteWriter {
  private readonly parts: Buffer[] = [];

  private number(size: number, write: (buffer: Buffer) => void): this {
    const buffer = Buffer.alloc(size);
    write(buffer);
    this.parts.push(buffer);
    return this;
  }

  u8 = (value: number) => this.number(1, (buffer) => buffer.writeUInt8(value));
  u16 = (value: number) => this.number(2, (buffer) => buffer.writeUInt16LE(value));
  u32 = (value: number) => this.number(4, (buffer) => buffer.writeUInt32LE(value));
  i32 = (value: number) => this.number(4, (buffer) => buffer.writeInt32LE(value));
  f32 = (value: number) => this.number(4, (buffer) => buffer.writeFloatLE(value));
  u64 = (value: bigint) => this.number(8, (buffer) => buffer.writeBigUInt64LE(value));
  ref = (value: number) => this.number(3, (buffer) => buffer.writeUIntBE(value, 0, 3));
  zeros = (count: number) => this.bytes(Buffer.alloc(count));

  bytes(value: Buffer): this {
    this.parts.push(value);
    return this;
  }

  vsval(value: number): this {
    if (value < 0x40) return this.u8(value << 2);
    if (value < 0x4000) return this.u16((value << 2) | 1);
    return this.u32(((value << 2) | 2) >>> 0);
  }

  text(value: string): this {
    return this.bytes(Buffer.from(value, "utf8"));
  }

  wstring(value: string): this {
    return this.u16(Buffer.byteLength(value)).text(value);
  }

  each<T>(values: readonly T[], write: (value: T) => unknown): this {
    for (const value of values) write(value);
    return this;
  }

  build(): Buffer {
    return Buffer.concat(this.parts);
  }
}

/** An LZ4 block without matches, which every decoder must accept. */
export function literalLz4Block(data: Buffer): Buffer {
  const writer = new ByteWriter();
  if (data.length < 15) return writer.u8(data.length << 4).bytes(data).build();
  writer.u8(0xf0);
  let left = data.length - 15;
  for (; left >= 255; left -= 255) writer.u8(255);
  return writer.u8(left).bytes(data).build();
}

/** Reference to a form of Skyrim.esm, the first plugin. */
export const skyrimRef = (formId: number): number => (1 << 22) | formId;
/** Reference to a form the game created. */
export const createdRef = (id: number): number => (2 << 22) | id;

export interface TestChangeForm {
  ref: number;
  flags: number;
  type: number;
  data: Buffer;
  compress?: boolean;
}

export interface TestSave {
  name?: string;
  level?: number;
  raceEditorId?: string;
  saveNumber?: number;
  /** Unix milliseconds. */
  savedAt?: number;
  version?: number;
  compression?: 0 | 1 | 2;
  fullPlugins?: string[];
  lightPlugins?: string[];
  changeForms?: TestChangeForm[];
  /** Global data of the first and third tables, by type. */
  globalData?: Record<number, Buffer>;
  scriptData?: Buffer;
  /** Forms that references without a plugin number point into, counted from 1. */
  formIds?: number[];
}

export function buildSave(save: TestSave = {}): Buffer {
  const compression = save.compression ?? 2;
  const header = new ByteWriter()
    .u32(save.version ?? 12)
    .u32(save.saveNumber ?? 1)
    .wstring(save.name ?? "Tester")
    .u32(save.level ?? 1)
    .wstring("Whiterun")
    .wstring("001.02.03")
    .wstring(save.raceEditorId ?? "BretonRace")
    .u16(1)
    .f32(10)
    .f32(100)
    .u64(BigInt(save.savedAt ?? Date.UTC(2026, 0, 1)) * 10_000n + 116_444_736_000_000_000n)
    .u32(2)
    .u32(1)
    .u16(compression)
    .build();

  const fullPlugins = save.fullPlugins ?? ["Skyrim.esm"];
  const lightPlugins = save.lightPlugins ?? [];
  const plugins = new ByteWriter().u8(fullPlugins.length);
  plugins.each(fullPlugins, plugins.wstring.bind(plugins)).u16(lightPlugins.length);
  plugins.each(lightPlugins, plugins.wstring.bind(plugins));
  const pluginInfo = plugins.build();

  const changeForms = save.changeForms ?? [];
  const globalData = Object.entries(save.globalData ?? {});
  const formIds = save.formIds ?? [];
  const body = new ByteWriter().u8(78).u32(pluginInfo.length).bytes(pluginInfo);
  body.zeros(6 * 4);
  // The third table's count is one lower than what it holds, as the game writes it.
  body.u32(globalData.length).u32(0).u32(0).u32(changeForms.length).zeros(60);
  body.each(globalData, ([type, data]) => body.u32(Number(type)).u32(data.length).bytes(data));
  body.each(changeForms, ({ ref, flags, type, data, compress }) => {
    const stored = compress ? deflateSync(data) : data;
    body.ref(ref).u32(flags >>> 0).u8(type | (2 << 6)).u8(0);
    body.u32(stored.length).u32(compress ? data.length : 0).bytes(stored);
  });
  const scriptData = save.scriptData ?? new ByteWriter().u16(0).zeros(8 * 4).build();
  body.u32(1001).u32(scriptData.length).bytes(scriptData);
  body.u32(formIds.length).each(formIds, body.u32);

  const raw = body.build();
  const file = new ByteWriter().text("TESV_SAVEGAME").u32(header.length).bytes(header).zeros(2 * 4);
  if (compression === 0) return file.bytes(raw).build();
  const packed = compression === 1 ? deflateSync(raw) : literalLz4Block(raw);
  return file.u32(raw.length).u32(packed.length).bytes(packed).build();
}

/** Changes to the player: everything `readPlayerForm` looks for, in stored order. */
export interface TestPlayer {
  items?: Array<{ ref: number; change: number; extras?: Buffer[] }>;
  /** Base values by actor value number; 6 to 26 are always written. */
  values?: Record<number, number>;
  spells?: number[];
  perks?: number[];
  grantedPerks?: number[];
}

const PLAYER_FLAGS = (1 << 1) | (1 << 5);

export function buildPlayerForm(player: TestPlayer): TestChangeForm {
  const data = new ByteWriter().zeros(27).zeros(8);
  const items = player.items ?? [];
  data.vsval(items.length).each(items, ({ ref, change, extras = [] }) => {
    data.ref(ref).i32(change).vsval(extras.length === 0 ? 0 : 1);
    if (extras.length > 0) data.vsval(extras.length).each(extras, (extra) => data.bytes(extra));
  });
  data.text("some undocumented data");

  const values: Record<number, number> = {};
  for (let index = 6; index <= 26; index++) values[index] = 0;
  const entries = Object.entries({ ...values, ...player.values });
  data.vsval(entries.length).each(entries, ([index, value]) => data.i32((Number(index) << 24) >> 24).f32(value));
  data.vsval(1).i32(24).f32(0).f32(0).f32(-5);
  const spells = player.spells ?? [];
  data.u32(spells.length).each(spells, data.ref);

  data.zeros(9).text("more undocumented data");
  const perks = player.perks ?? [];
  data.vsval(perks.length).each(perks, data.ref);
  const granted = player.grantedPerks ?? [];
  data.vsval(granted.length).each(granted, (perk) => data.ref(perk).u32(1));
  data.zeros(5);
  return { ref: skyrimRef(0x14), flags: PLAYER_FLAGS, type: 1, data: data.build(), compress: true };
}

export type TestField = [type: string, data: Buffer];

export const textField = (type: string, value: string): TestField => [type, Buffer.from(`${value}\0`, "utf8")];
export const u32Field = (type: string, ...values: number[]): TestField => [
  type,
  Buffer.concat(values.map((value) => new ByteWriter().u32(value).build())),
];

export interface TestRecord {
  type: string;
  formId: number;
  fields: TestField[];
  compress?: boolean;
}

function buildRecord({ type, formId, fields, compress }: TestRecord): Buffer {
  const data = new ByteWriter();
  data.each(fields, ([name, value]) => {
    const oversize = value.length > 0xffff;
    if (oversize) data.text("XXXX").u16(4).u32(value.length);
    data.text(name).u16(oversize ? 0 : value.length).bytes(value);
  });
  const raw = data.build();
  const stored = compress ? new ByteWriter().u32(raw.length).bytes(deflateSync(raw)).build() : raw;
  return new ByteWriter()
    .text(type)
    .u32(stored.length)
    .u32(compress ? 0x40000 : 0)
    .u32(formId)
    .zeros(8)
    .bytes(stored)
    .build();
}

/** A plugin file with one top-level group per record type. */
export function buildPlugin(records: TestRecord[], options: { masters?: string[]; localized?: boolean } = {}): Buffer {
  const masters = (options.masters ?? []).map((master) => textField("MAST", master));
  const header = buildRecord({ type: "TES4", formId: 0, fields: masters });
  if (options.localized) header.writeUInt32LE(0x80, 8);
  const file = new ByteWriter().bytes(header);
  file.each([...new Set(records.map((record) => record.type))], (type) => {
    const content = Buffer.concat(records.filter((record) => record.type === type).map(buildRecord));
    file.text("GRUP").u32(content.length + 24).text(type).zeros(12).bytes(content);
  });
  return file.build();
}

export interface TestInstall {
  /** File contents by plugin name, in load order. */
  plugins: Record<string, Buffer>;
  /** File contents by save name. */
  saves: Record<string, Buffer>;
  /** Text of the Destiny perk tree's file. */
  destinyConfig?: string;
}

/** Writes a small Mod Organizer install to a new temporary folder and returns its path. */
export function writeInstall({ plugins, saves, destinyConfig }: TestInstall): string {
  const root = mkdtempSync(join(tmpdir(), "lorerim-agent-install-"));
  const write = (parts: string[], content: string | Buffer) => {
    mkdirSync(join(root, ...parts.slice(0, -1)), { recursive: true });
    writeFileSync(join(root, ...parts), content);
  };
  write(["ModOrganizer.exe"], "");
  write(["ModOrganizer.ini"], "[General]\nselected_profile=@ByteArray(Test)\n");
  write(["profiles", "Test", "loadorder.txt"], `# order\n${Object.keys(plugins).join("\n")}\n`);
  write(["profiles", "Test", "modlist.txt"], "# mods\n+Test Mod\n-Disabled Mod\n");
  for (const [name, content] of Object.entries(plugins)) write(["mods", "Test Mod", name], content);
  mkdirSync(join(root, "profiles", "Test", "saves"));
  for (const [name, content] of Object.entries(saves)) write(["profiles", "Test", "saves", name], content);
  if (destinyConfig !== undefined) {
    write(
      ["mods", "Subclasses of Skyrim", "NetScriptFramework", "Plugins", "CustomSkill.destiny.config.txt"],
      destinyConfig,
    );
  }
  return root;
}

type TestScalar = null | string | number | boolean;

export interface TestScript {
  name: string;
  /** Name and variables of a script this one extends. */
  parent?: { name: string; variables: Record<string, TestScalar> };
  variables: Record<string, TestScalar | TestScalar[]>;
}

/** Script data holding one instance of each script. */
export function buildScriptData(scripts: TestScript[]): Buffer {
  const strings: string[] = [];
  const stringIndex = (text: string) => {
    if (!strings.includes(text)) strings.push(text);
    return strings.indexOf(text);
  };
  const arrays: TestScalar[][] = [];
  const arrayId = (index: number) => BigInt(0x5000 + index);

  const content = new ByteWriter();
  const writeScalar = (value: TestScalar) => {
    if (value === null) content.u8(0).u32(0);
    else if (typeof value === "string") content.u8(2).u32(stringIndex(value));
    else if (typeof value === "boolean") content.u8(5).u32(value ? 1 : 0);
    else if (Number.isInteger(value)) content.u8(3).i32(value);
    else content.u8(4).f32(value);
  };
  const definitions = scripts.flatMap(({ name, parent, variables }) => [
    ...(parent ? [{ name: parent.name, parent: "", members: Object.keys(parent.variables) }] : []),
    { name, parent: parent?.name ?? "", members: Object.keys(variables) },
  ]);

  content.u32(definitions.length).each(definitions, ({ name, parent, members }) => {
    content.u32(stringIndex(name)).u32(stringIndex(parent)).u32(members.length);
    content.each(members, (member) => content.u32(stringIndex(member)).u32(stringIndex("Int")));
  });
  content.u32(scripts.length);
  scripts.forEach(({ name }, index) => content.u64(BigInt(index + 1)).u32(stringIndex(name)).zeros(8));
  content.u32(1).u64(0x9000n).u32(stringIndex("SomeEffect"));

  for (const { variables } of scripts) {
    for (const value of Object.values(variables)) if (Array.isArray(value)) arrays.push(value);
  }
  // An array nobody asks for comes first, so finding one takes more than position.
  content.u32(arrays.length + 1).u64(0x4000n).u8(3).u32(1);
  arrays.forEach((items, index) => content.u64(arrayId(index)).u8(3).u32(items.length));
  content.u32(0).u32(1).u32(77).u8(0);

  let nextArray = 0;
  scripts.forEach(({ parent, variables }, index) => {
    const values = [...Object.values(parent?.variables ?? {}), ...Object.values(variables)];
    content.u64(BigInt(index + 1)).u8(4).zeros(8).zeros(4).u32(values.length);
    content.each(values, (value) => {
      if (Array.isArray(value)) content.u8(13).u64(arrayId(nextArray++));
      else writeScalar(value);
    });
  });
  content.u64(0x9000n).u8(0).zeros(8).u32(0);
  content.u64(0x4000n).each([1], writeScalar);
  arrays.forEach((items, index) => content.u64(arrayId(index)).each(items, writeScalar));

  const table = new ByteWriter().u16(0).u32(strings.length);
  return table.each(strings, (text) => table.wstring(text)).bytes(content.build()).build();
}
