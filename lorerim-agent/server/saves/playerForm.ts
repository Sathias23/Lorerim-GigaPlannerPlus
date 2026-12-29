import { ByteReader, FormatError } from "./binary";
import { CHANGE_FORM_TYPE, type SaveFile } from "./saveFile";

/** The player's reference and the actor record behind it, the same in every game. */
export const PLAYER_REFERENCE_ID = 0x14;
export const PLAYER_BASE_ID = 0x7;

/** Actor value numbers of the planner's skills. */
export const SKILL_ACTOR_VALUES: Readonly<Record<number, string>> = {
  6: "one-handed",
  7: "two-handed",
  8: "marksman",
  9: "block",
  10: "smithing",
  11: "heavy-armor",
  12: "evasion",
  13: "finesse",
  14: "wayfarer",
  15: "sneak",
  16: "alchemy",
  17: "speech",
  18: "alteration",
  19: "conjuration",
  20: "destruction",
  21: "illusion",
  22: "restoration",
  23: "enchanting",
};

export const ATTRIBUTE_ACTOR_VALUES = { health: 24, magicka: 25, stamina: 26 } as const;

const FIRST_REQUIRED_ACTOR_VALUE = 6;
const LAST_REQUIRED_ACTOR_VALUE = 26;
const ACTOR_VALUE_COUNT = 164;

/** Bits of a reference's change flags, by what they say is stored. */
const REFERENCE_FLAG = {
  formFlags: 0,
  move: 1,
  havokMove: 2,
  cellChanged: 3,
  scale: 4,
  inventory: 5,
  baseObject: 7,
  promoted: 25,
  leveledInventory: 27,
} as const;
const EXTRA_DATA_FLAGS = [6, 9, 11, 17, 18, 25, 26, 29, 30, 31] as const;

const hasFlag = (flags: number, bit: number): boolean => ((flags >>> bit) & 1) === 1;

export interface InventoryEntry {
  formId: number;
  /** Change from the items the player's base record carries; negative when base items are gone. */
  countChange: number;
  worn: boolean;
  /** Name the player gave the item at an enchanter or workbench. */
  customName?: string;
  /** Enchantment the player put on the item. */
  enchantmentFormId?: number;
  /** Quality from smithing: 1 is unimproved. */
  temper?: number;
}

type ItemExtras = Omit<InventoryEntry, "formId" | "countChange">;

/** Extra data stored as this many plain bytes. */
const FIXED_EXTRA_SIZES: ReadonlyMap<number, number> = new Map([
  [22, 0], [23, 0], [24, 19], [25, 13], [26, 3], [28, 3], [29, 0], [30, 4], [31, 1], [32, 0],
  [33, 3], [34, 3], [35, 3], [36, 2], [37, 4], [39, 4], [40, 4], [42, 13], [43, 28], [44, 1],
  [46, 5], [47, 4], [53, 0], [56, 3], [61, 0], [62, 7], [69, 3], [72, 3], [73, 1], [77, 1],
  [79, 2], [83, 4], [84, 1], [85, 4], [88, 7], [89, 4], [93, 4], [101, 3], [102, 6], [104, 3],
  [106, 7], [112, 3], [133, 3], [135, 12], [142, 3], [146, 3], [149, 7], [150, 1], [155, 5],
  [156, 1], [157, 3], [159, 6], [160, 4], [164, 3], [176, 8],
]);
/** Extra data stored as a count and that many entries of this size. */
const LIST_EXTRA_ENTRY_SIZES: ReadonlyMap<number, number> = new Map([
  [27, 4], [68, 4], [136, 7], [140, 3],
]);

const EXTRA = { worn: 22, wornLeft: 23, health: 37, textDisplay: 153, enchantment: 155 } as const;
/** A text display with this index and no message holds a name the player typed. */
const CUSTOM_NAME_INDEX = -2;

/** Reads one extra data list into `extras`. */
function readExtraList(reader: ByteReader, save: SaveFile, extras: ItemExtras): void {
  for (let count = reader.vsval(); count > 0; count--) {
    const type = reader.u8();
    if (type === EXTRA.textDisplay) {
      const messageRef = reader.ref();
      const questRef = reader.ref();
      const index = reader.i32();
      if (messageRef === 0 && questRef === 0 && index === CUSTOM_NAME_INDEX) {
        extras.customName = reader.wstring();
      }
      continue;
    }
    const entrySize = LIST_EXTRA_ENTRY_SIZES.get(type);
    if (entrySize !== undefined) {
      reader.skip(reader.vsval() * entrySize);
      continue;
    }
    const size = FIXED_EXTRA_SIZES.get(type);
    if (size === undefined) throw new FormatError(`unknown extra data type ${type} at offset ${reader.offset}`);
    const data = new ByteReader(reader.bytes(size));
    if (type === EXTRA.worn || type === EXTRA.wornLeft) extras.worn = true;
    if (type === EXTRA.health) extras.temper = data.f32();
    if (type === EXTRA.enchantment) {
      const enchantment = save.resolveRef(data.ref());
      if (enchantment !== null) extras.enchantmentFormId = enchantment;
    }
  }
}

/** The item changes stored near the start of the player's reference. Stops right after them. */
function readInventory(reader: ByteReader, save: SaveFile, flags: number): InventoryEntry[] {
  // Position: cell, six floats, and for a reference that changed cell, where it started.
  if (hasFlag(flags, REFERENCE_FLAG.promoted) || hasFlag(flags, REFERENCE_FLAG.cellChanged)) reader.skip(34);
  else if (hasFlag(flags, REFERENCE_FLAG.move) || hasFlag(flags, REFERENCE_FLAG.havokMove)) reader.skip(27);
  if (hasFlag(flags, REFERENCE_FLAG.havokMove)) reader.skip(reader.vsval());
  reader.skip(8); // two fields only actor references have
  if (hasFlag(flags, REFERENCE_FLAG.formFlags)) reader.skip(6);
  if (hasFlag(flags, REFERENCE_FLAG.baseObject)) reader.skip(3);
  if (hasFlag(flags, REFERENCE_FLAG.scale)) reader.skip(4);
  if (EXTRA_DATA_FLAGS.some((bit) => hasFlag(flags, bit))) readExtraList(reader, save, { worn: false });

  if (!hasFlag(flags, REFERENCE_FLAG.inventory) && !hasFlag(flags, REFERENCE_FLAG.leveledInventory)) return [];
  const entries: InventoryEntry[] = [];
  for (let count = reader.vsval(); count > 0; count--) {
    const formId = save.resolveRef(reader.ref());
    const countChange = reader.i32();
    const extras: ItemExtras = { worn: false };
    for (let lists = reader.vsval(); lists > 0; lists--) readExtraList(reader, save, extras);
    if (formId !== null) entries.push({ formId, countChange, ...extras });
  }
  return entries;
}

interface ActorStats {
  /** Base values by actor value number, before gear and temporary effects. */
  baseValues: ReadonlyMap<number, number>;
  spellFormIds: number[];
}

/** Tries to read base values, modifiers, and added spells at the reader; null when they are not there. */
function tryReadActorStats(reader: ByteReader, save: SaveFile): ActorStats | null {
  const baseValues = new Map<number, number>();
  const valueCount = reader.vsval();
  if (valueCount > ACTOR_VALUE_COUNT || valueCount <= LAST_REQUIRED_ACTOR_VALUE - FIRST_REQUIRED_ACTOR_VALUE) {
    return null;
  }
  let previous = -1;
  for (let i = 0; i < valueCount; i++) {
    // Stored as a signed byte widened to 32 bits, so numbers above 127 look negative.
    const stored = reader.i32();
    const index = stored & 0xff;
    const value = reader.f32();
    if (stored < -128 || stored > 127 || index <= previous || index >= ACTOR_VALUE_COUNT) return null;
    if (!Number.isFinite(value)) return null;
    baseValues.set(index, value);
    previous = index;
  }
  for (let index = FIRST_REQUIRED_ACTOR_VALUE; index <= LAST_REQUIRED_ACTOR_VALUE; index++) {
    if (!baseValues.has(index)) return null;
  }

  const modifierCount = reader.vsval();
  if (modifierCount > ACTOR_VALUE_COUNT) return null;
  for (let i = 0; i < modifierCount; i++) {
    const stored = reader.i32();
    if (stored < -128 || stored > 127) return null;
    reader.skip(12);
  }

  const spellCount = reader.u32();
  if (spellCount * 3 > reader.remaining) return null;
  const spellFormIds: number[] = [];
  for (let i = 0; i < spellCount; i++) {
    const formId = save.resolveRef(reader.ref());
    if (formId === null) return null;
    spellFormIds.push(formId);
  }
  return { baseValues, spellFormIds };
}

/** Runs a speculative read; running off the end just means "not here". */
function attempt<T>(read: () => T | null): T | null {
  try {
    return read();
  } catch (error) {
    if (error instanceof FormatError) return null;
    throw error;
  }
}

/**
 * The perk lists: those the player took, then those abilities grant for now,
 * each with its rank. Every reference must be a perk, so a match is not chance.
 */
function tryReadPerks(
  reader: ByteReader,
  save: SaveFile,
  isPerk: (formId: number) => boolean,
): { taken: number[]; size: number } | null {
  const readPerk = (): number | null => {
    const formId = save.resolveRef(reader.ref());
    return formId !== null && isPerk(formId) ? formId : null;
  };
  const takenCount = reader.vsval();
  if (takenCount * 3 > reader.remaining) return null;
  const taken: number[] = [];
  for (let i = 0; i < takenCount; i++) {
    const perk = readPerk();
    if (perk === null) return null;
    taken.push(perk);
  }
  const grantedCount = reader.vsval();
  if (grantedCount * 7 > reader.remaining) return null;
  for (let i = 0; i < grantedCount; i++) {
    if (readPerk() === null) return null;
    reader.skip(4);
  }
  return { taken, size: takenCount + grantedCount };
}

export interface PlayerForm {
  /** Null when the item data could not be read; `problems` says why. */
  inventory: InventoryEntry[] | null;
  baseValues: ReadonlyMap<number, number> | null;
  spellFormIds: number[] | null;
  perkFormIds: number[] | null;
  problems: string[];
}

/**
 * Reads the player's reference. Items sit at a known place. Skills, spells, and
 * perks follow data nobody has documented, so they are found by their shape:
 * chained counted lists in which every entry must be valid.
 */
export function readPlayerForm(save: SaveFile, isPerk: (formId: number) => boolean): PlayerForm {
  const form = save.changeForms.find(
    (entry) => entry.formId === PLAYER_REFERENCE_ID && entry.type === CHANGE_FORM_TYPE.actorReference,
  );
  if (!form) throw new FormatError("the save holds no player data");
  const data = form.readData();
  const problems: string[] = [];
  let searchStart = 0;

  let inventory: InventoryEntry[] | null = null;
  try {
    const reader = new ByteReader(data);
    inventory = readInventory(reader, save, form.flags);
    searchStart = reader.offset;
  } catch (error) {
    if (!(error instanceof FormatError)) throw error;
    problems.push(`The inventory could not be read (${error.message}).`);
  }

  let stats: ActorStats | null = null;
  for (let offset = searchStart; offset < data.length && stats === null; offset++) {
    const reader = new ByteReader(data, offset);
    stats = attempt(() => tryReadActorStats(reader, save));
    if (stats !== null) searchStart = reader.offset;
  }
  if (stats === null) problems.push("The skill, attribute, and spell data was not found.");

  let perks: { taken: number[]; size: number } | null = null;
  for (let offset = searchStart; offset < data.length; offset++) {
    const found = attempt(() => tryReadPerks(new ByteReader(data, offset), save, isPerk));
    if (found !== null && found.size > (perks?.size ?? 0)) perks = found;
  }
  if (perks === null) problems.push("The perk list was not found.");

  return {
    inventory,
    baseValues: stats?.baseValues ?? null,
    spellFormIds: stats?.spellFormIds ?? null,
    perkFormIds: perks?.taken ?? null,
    problems,
  };
}
