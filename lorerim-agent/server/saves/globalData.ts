import { ByteReader } from "./binary";
import type { SaveFile } from "./saveFile";

const GLOBAL_DATA = { miscStats: 0, createdObjects: 4 } as const;

/** The game's own statistics page, by the names the game stores ("Days Passed", "Gold Found"…). */
export function readMiscStats(save: SaveFile): Map<string, number> {
  const stats = new Map<string, number>();
  const block = save.globalData.get(GLOBAL_DATA.miscStats);
  if (!block) return stats;
  const reader = new ByteReader(block);
  for (let count = reader.u32(); count > 0; count--) {
    const name = reader.wstring();
    reader.u8(); // page of the statistics menu
    stats.set(name, reader.i32());
  }
  return stats;
}

export interface CreatedEffect {
  effectFormId: number;
  magnitude: number;
  /** Seconds; 0 for an instant or constant effect. */
  duration: number;
}

/** The game's lists of player-made objects, in stored order. */
const CREATED_KINDS = ["enchantment", "enchantment", "potion", "poison"] as const;

export interface CreatedObject {
  kind: (typeof CREATED_KINDS)[number];
  effects: CreatedEffect[];
}

/** What the player's own potions, poisons, and enchantments do, by form id. */
export function readCreatedObjects(save: SaveFile): Map<number, CreatedObject> {
  const created = new Map<number, CreatedObject>();
  const block = save.globalData.get(GLOBAL_DATA.createdObjects);
  if (!block) return created;
  const reader = new ByteReader(block);
  for (const kind of CREATED_KINDS) {
    for (let count = reader.vsval(); count > 0; count--) {
      const formId = save.resolveRef(reader.ref());
      reader.u32(); // times used
      const effects: CreatedEffect[] = [];
      for (let left = reader.vsval(); left > 0; left--) {
        const effectFormId = save.resolveRef(reader.ref());
        const magnitude = reader.f32();
        const duration = reader.u32();
        reader.skip(8); // area and price
        if (effectFormId !== null) effects.push({ effectFormId, magnitude, duration });
      }
      if (formId !== null) created.set(formId, { kind, effects });
    }
  }
  return created;
}
