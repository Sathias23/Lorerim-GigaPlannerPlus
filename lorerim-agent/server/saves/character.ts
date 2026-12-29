import type { GameData } from "@/data/schemas";
import { getAttributePointsPerChoice, type Attributes } from "@/engine/buildEngine";
import { FormatError } from "./binary";
import { readCreatedObjects, readMiscStats, type CreatedObject } from "./globalData";
import type { InstalledRecords } from "./install";
import { readQuests, type ObjectiveState, type QuestProgress } from "./journal";
import { readScriptInstances, type ScriptInstance } from "./papyrus";
import {
  ATTRIBUTE_ACTOR_VALUES,
  SKILL_ACTOR_VALUES,
  readPlayerForm,
  type InventoryEntry,
  type PlayerForm,
} from "./playerForm";
import {
  buildPerkPlaces,
  matchBirthsign,
  matchDeity,
  matchPerks,
  matchRace,
  matchTraits,
  type UnmatchedPerk,
} from "./plannerMatch";
import { PLAYER_RECORD_KEY, type GameRecord, type RecordIndex, type RecordType } from "./pluginRecords";
import type { FormKey, SaveFile } from "./saveFile";

export const ITEM_KINDS = [
  "weapon", "ammo", "armor", "consumable", "ingredient", "scroll", "soul gem", "book", "key", "light", "misc",
] as const;

export type ItemKind = (typeof ITEM_KINDS)[number];

const ITEM_KIND_BY_TYPE: Partial<Record<RecordType, ItemKind>> = {
  WEAP: "weapon",
  AMMO: "ammo",
  ARMO: "armor",
  ALCH: "consumable",
  INGR: "ingredient",
  SCRL: "scroll",
  SLGM: "soul gem",
  BOOK: "book",
  KEYM: "key",
  LIGH: "light",
  MISC: "misc",
};

export interface CarriedItem {
  name: string;
  kind: ItemKind;
  count: number;
  equipped?: true;
  /** What a brewed potion or the player's own enchantment does. */
  effects?: string[];
  /** Smithing quality; left out for an unimproved item. */
  quality?: number;
}

export interface JournalQuest {
  name: string;
  tracked: boolean;
  objectives: Array<{ text: string; state: ObjectiveState }>;
}

/** What one save says about its character, with planner ids where the planner has the thing. */
export interface SavedCharacter {
  raceId: string | null;
  vampireStage: number | null;
  werewolf: boolean;
  birthsignId: string | null;
  deityId: string | null;
  devotee: boolean;
  traitIds: string[];
  perkIds: string[];
  unmatchedPerks: UnmatchedPerk[];
  /** Trained levels by planner skill id, without gear or potions. Null when unreadable. */
  skillLevels: Record<string, number> | null;
  /** Base values, and how many level-up choices went into each. Null when unreadable. */
  attributes: { base: Attributes; choices: Attributes } | null;
  spells: string[];
  powers: string[];
  diseases: string[];
  gold: number | null;
  items: CarriedItem[] | null;
  quests: { active: JournalQuest[]; completed: string[]; failed: string[] };
  stats: Record<string, number>;
  /** What could not be read, or disagrees with the planner. */
  warnings: string[];
}

const GOLD_KEY: FormKey = "skyrim.esm:f";
const FAITH_SCRIPT = "wsn_trackerquest_quest";
const LEVELING_SCRIPT = "staticskilllevelingquestscript";

/** Fills the names a text leaves open, such as `<Alias=Dungeon>`. Unknown ones show as `[Dungeon]`. */
export function fillPlaceholders(text: string, names: ReadonlyMap<string, string> = new Map()): string {
  return text.replace(/<([A-Za-z]+)[^=<>]*(?:=([^<>]*))?>/g, (_, source: string, name: string | undefined) => {
    if (source.toLowerCase() !== "alias" || !name) return "…";
    return names.get(name.toLowerCase()) ?? `[${name}]`;
  });
}

function displayName(record: GameRecord): string {
  return fillPlaceholders(record.name) || record.editorId;
}

function readIsPerk(save: SaveFile, records: RecordIndex): (formId: number) => boolean {
  return (formId) => {
    const key = save.formKey(formId);
    return key !== null && records.get(key)?.type === "PERK";
  };
}

/** Reads the player's own data, with perks told apart from chance matches by the installed records. */
export function readPlayer(save: SaveFile, records: RecordIndex): PlayerForm {
  return readPlayerForm(save, readIsPerk(save, records));
}

/** Skill levels by planner id; null when the save's skill data was not found. */
export function readSkillLevels(player: PlayerForm): Record<string, number> | null {
  const { baseValues } = player;
  if (!baseValues) return null;
  return Object.fromEntries(
    Object.entries(SKILL_ACTOR_VALUES).map(([index, skillId]) => [
      skillId,
      Math.floor(baseValues.get(Number(index)) ?? 0),
    ]),
  );
}

function readAttributes(
  game: GameData,
  raceId: string | null,
  player: PlayerForm,
  warnings: string[],
): SavedCharacter["attributes"] {
  const { baseValues } = player;
  if (!baseValues) return null;
  const race = game.races.find((entry) => entry.id === raceId);
  const base: Attributes = { health: 0, magicka: 0, stamina: 0 };
  const choices: Attributes = { health: 0, magicka: 0, stamina: 0 };
  for (const stat of ["health", "magicka", "stamina"] as const) {
    base[stat] = Math.round(baseValues.get(ATTRIBUTE_ACTOR_VALUES[stat]) ?? 0);
    if (!race) continue;
    const gain = base[stat] - race.startingAttributes[stat];
    const count = gain / getAttributePointsPerChoice(game, stat);
    choices[stat] = Math.max(0, Math.floor(count));
    if (choices[stat] !== count) {
      warnings.push(
        `Base ${stat} ${base[stat]} is not ${race.name}'s starting ${race.startingAttributes[stat]} plus whole level-up choices, so something else changed it.`,
      );
    }
  }
  return { base, choices };
}

function describeEffects(created: CreatedObject, save: SaveFile, records: RecordIndex): string[] {
  return created.effects.map(({ effectFormId, magnitude, duration }) => {
    const key = save.formKey(effectFormId);
    const record = key === null ? undefined : records.get(key);
    const name = record ? displayName(record) : "Unknown effect";
    const strength = magnitude > 0 ? ` ${Math.round(magnitude * 10) / 10}` : "";
    return `${name}${strength}${duration > 0 ? ` for ${duration} s` : ""}`;
  });
}

/** Keys of the starting items this save counts as lost, which proves the game counts them at all. */
export function findLostStartingItems(save: SaveFile, player: PlayerForm): FormKey[] {
  return (player.inventory ?? []).flatMap(({ formId, countChange }) => {
    const key = countChange < 0 ? save.formKey(formId) : null;
    return key === null ? [] : [key];
  });
}

/**
 * What the player carries. The save stores each count as the difference from
 * the player record's starting items, but LoreRim's start takes those away and
 * the game then keeps some (gold, arrows) as if there had been none. So a
 * starting count is used only for items some save shows as lost.
 */
function readItems(
  save: SaveFile,
  records: RecordIndex,
  inventory: readonly InventoryEntry[],
  lostStartingItems: ReadonlySet<FormKey>,
  warnings: string[],
): { gold: number; items: CarriedItem[] } {
  const created = readCreatedObjects(save);
  const starting = new Map<FormKey, number>();
  for (const { key, count } of records.get(PLAYER_RECORD_KEY)?.items ?? []) {
    if (lostStartingItems.has(key)) starting.set(key, (starting.get(key) ?? 0) + count);
  }

  let gold = 0;
  const items: CarriedItem[] = [];
  const unknown: string[] = [];
  const add = (key: FormKey, count: number, entry?: InventoryEntry) => {
    if (count <= 0) return;
    if (key === GOLD_KEY) {
      gold += count;
      return;
    }
    const brewed = entry && created.get(entry.formId);
    const record = records.get(key);
    const kind = brewed ? "consumable" : record && ITEM_KIND_BY_TYPE[record.type];
    if (!kind) {
      unknown.push(key);
      return;
    }
    const enchantment = entry?.enchantmentFormId === undefined ? undefined : created.get(entry.enchantmentFormId);
    const effects = brewed ?? enchantment;
    items.push({
      name: entry?.customName ?? (brewed ? `Brewed ${brewed.kind}` : displayName(record!)),
      kind,
      count,
      ...(entry?.worn && { equipped: true as const }),
      ...(effects && { effects: describeEffects(effects, save, records) }),
      ...(entry?.temper !== undefined && entry.temper > 1 && { quality: Math.round(entry.temper * 100) / 100 }),
    });
  };

  for (const entry of inventory) {
    const key = save.formKey(entry.formId);
    if (key === null) continue;
    const startingCount = starting.get(key) ?? 0;
    starting.delete(key);
    add(key, startingCount + entry.countChange, entry);
  }
  // No entry at all means the starting count is back to what it was.
  for (const [key, count] of starting) add(key, count);

  if (unknown.length > 0) {
    warnings.push(`${unknown.length} carried items are not in the installed plugins: ${unknown.join(", ")}.`);
  }
  items.sort((a, b) => ITEM_KINDS.indexOf(a.kind) - ITEM_KINDS.indexOf(b.kind) || a.name.localeCompare(b.name));
  return { gold, items };
}

function describeQuest(quest: QuestProgress, record: GameRecord, save: SaveFile, records: RecordIndex): JournalQuest {
  const names = new Map<string, string>();
  for (const [alias, formId] of quest.aliasFormIds) {
    const aliasName = record.aliases?.get(alias);
    const key = save.formKey(formId);
    const target = key === null ? undefined : records.get(key);
    if (aliasName && target) names.set(aliasName.toLowerCase(), displayName(target));
  }
  return {
    name: fillPlaceholders(record.name, names) || record.editorId,
    tracked: quest.tracked,
    objectives: quest.objectives.map(({ index, state }) => ({
      text: fillPlaceholders(record.objectives?.get(index) ?? "", names) || `Objective ${index}`,
      state,
    })),
  };
}

function readJournal(save: SaveFile, records: RecordIndex, warnings: string[]): SavedCharacter["quests"] {
  const journal: SavedCharacter["quests"] = { active: [], completed: [], failed: [] };
  const { quests, unreadable } = readQuests(save);
  if (unreadable > 0) warnings.push(`${unreadable} quest entries could not be read.`);
  for (const quest of quests) {
    const key = save.formKey(quest.formId);
    const record = key === null ? undefined : records.get(key);
    if (!record) continue;
    const described = describeQuest(quest, record, save, records);
    if (quest.status === "active") journal.active.push(described);
    else journal[quest.status].push(described.name);
  }
  journal.active.sort((a, b) => Number(b.tracked) - Number(a.tracked) || a.name.localeCompare(b.name));
  journal.completed.sort();
  journal.failed.sort();
  return journal;
}

/** The followed deity's name, or null when the faith script names none. */
function readDeityName(scripts: readonly ScriptInstance[]): string | null {
  const variables = scripts.find((script) => script.scriptName.toLowerCase() === FAITH_SCRIPT)?.variables;
  const index = variables?.get("::worshipid_var");
  const names = variables?.get("::wsn_deityname_var");
  if (typeof index !== "number" || index < 0 || !Array.isArray(names)) return null;
  const name = names[index];
  return typeof name === "string" ? name : null;
}

/**
 * Compares the levelling settings the running game uses with the planner's.
 * The game fills them in at the first level-up; until then they are zeros.
 */
function checkLevelingRules(game: GameData, scripts: readonly ScriptInstance[]): string | null {
  const settings = scripts
    .find((script) => script.scriptName.toLowerCase() === LEVELING_SCRIPT)
    ?.variables.get("::levelingsettings_var");
  if (!Array.isArray(settings)) return null;
  const [, increases, points, ...costs] = settings;
  if (!points) return null;
  const { skillLevelIncreasesPerPlayerLevel, skillPointsPerLevel, skillLevelCosts } = game.mechanics.leveling;
  const inGame = [increases, points, ...costs.slice(0, skillLevelCosts.length)].join(" ");
  const inPlanner = [skillLevelIncreasesPerPlayerLevel, skillPointsPerLevel, ...skillLevelCosts.map((tier) => tier.cost)].join(" ");
  if (inGame === inPlanner) return null;
  return (
    "The game's levelling settings differ from the planner's data, so budgets and level caps may be off " +
    `(skill increases per level, skill points per level, then cost per tier: game ${inGame}, planner ${inPlanner}).`
  );
}

const VAMPIRE_STAGE_ABILITY = /^REQ_Vampire_Weakness_Stage([1-4])$/;
const BEAST_FORM = "Beast Form";

/**
 * Turns a parsed save into the character it holds. `lostStartingItems` adds what
 * the character's other saves show about starting items (`findLostStartingItems`).
 */
export function readCharacter(
  game: GameData,
  save: SaveFile,
  installed: InstalledRecords,
  lostStartingItems: Iterable<FormKey> = [],
): SavedCharacter {
  const { records } = installed;
  const player = readPlayer(save, records);
  const warnings = [...player.problems];

  const { raceId, vampire } = matchRace(game, save.header.raceEditorId);
  if (raceId === null) {
    warnings.push(
      `The race ${JSON.stringify(save.header.raceEditorId)} is not a planner race. A save made in beast or vampire lord form shows that form; use one made in normal form.`,
    );
  }

  const toKeys = (formIds: readonly number[] | null): FormKey[] =>
    (formIds ?? []).flatMap((formId) => save.formKey(formId) ?? []);
  const spellKeys = new Set([...toKeys(player.spellFormIds), ...(records.get(PLAYER_RECORD_KEY)?.spells ?? [])]);
  const magic = [...spellKeys].flatMap((key) => records.get(key) ?? []);
  const namesOfKind = (...kinds: Array<GameRecord["spellKind"]>) =>
    [...new Set(magic.filter((spell) => kinds.includes(spell.spellKind) && spell.name).map((spell) => spell.name))].sort();

  let scripts: ScriptInstance[] = [];
  try {
    scripts = readScriptInstances(save, new Set([FAITH_SCRIPT, LEVELING_SCRIPT]));
  } catch (error) {
    if (!(error instanceof FormatError)) throw error;
    warnings.push(`The script data could not be read (${error.message}).`);
  }
  const rulesWarning = checkLevelingRules(game, scripts);
  if (rulesWarning) warnings.push(rulesWarning);

  const stage = magic.map((spell) => VAMPIRE_STAGE_ABILITY.exec(spell.editorId)?.[1]).find(Boolean);
  if (vampire && stage === undefined) warnings.push("The vampire stage was not found; stage 1 is assumed.");

  const perks = matchPerks(
    game,
    records,
    buildPerkPlaces(records, installed.destinyPerks),
    toKeys(player.perkFormIds),
  );
  const carried =
    player.inventory &&
    readItems(
      save,
      records,
      player.inventory,
      new Set([...lostStartingItems, ...findLostStartingItems(save, player)]),
      warnings,
    );
  const stats = [...readMiscStats(save)].filter(([, value]) => value !== 0);

  return {
    raceId,
    vampireStage: vampire ? Number(stage ?? 1) : null,
    werewolf: magic.some((spell) => spell.name === BEAST_FORM && spell.spellKind === "power"),
    birthsignId: matchBirthsign(game, magic),
    ...matchDeity(game, readDeityName(scripts), magic),
    traitIds: matchTraits(game, magic),
    perkIds: perks.perkIds,
    unmatchedPerks: perks.unmatched,
    skillLevels: readSkillLevels(player),
    attributes: readAttributes(game, raceId, player, warnings),
    spells: namesOfKind("spell"),
    powers: namesOfKind("power", "lesser power"),
    diseases: namesOfKind("disease"),
    gold: carried?.gold ?? null,
    items: carried?.items ?? null,
    quests: readJournal(save, records, warnings),
    stats: Object.fromEntries(stats),
    warnings,
  };
}
