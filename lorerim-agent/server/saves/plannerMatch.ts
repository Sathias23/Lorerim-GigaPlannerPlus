import type { GameData, Perk } from "@/data/schemas";
import { SUPERNATURAL_AVIF_FULL_NAME_TO_SKILL } from "../../../tools/import/lib/supernatural-perk-skills.mjs";
import type { GameRecord, RecordIndex } from "./pluginRecords";
import type { FormKey } from "./saveFile";

/** Compares names by letters and digits alone. */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** The game's own names for four races; the others are named as in the planner. */
const RACE_IDS: Readonly<Record<string, string>> = {
  darkelf: "dunmer",
  highelf: "altmer",
  orc: "orsimer",
  woodelf: "bosmer",
};

/** The planner race behind an editor id such as "WoodElfRace" or "NordRaceVampire". */
export function matchRace(game: GameData, raceEditorId: string): { raceId: string | null; vampire: boolean } {
  const match = /^(.+?)Race(Vampire)?$/i.exec(raceEditorId);
  const name = normalizeName(match?.[1] ?? "");
  const raceId = RACE_IDS[name] ?? name;
  return {
    raceId: game.races.some((race) => race.id === raceId) ? raceId : null,
    vampire: match?.[2] !== undefined,
  };
}

const BIRTHSIGN_ABILITY = /^REQ_Ability_Birthsign_([A-Za-z]+)$/;

export function matchBirthsign(game: GameData, abilities: readonly GameRecord[]): string | null {
  for (const { editorId } of abilities) {
    const name = BIRTHSIGN_ABILITY.exec(editorId)?.[1];
    const sign = name && game.birthsigns.find((entry) => normalizeName(entry.name) === normalizeName(name));
    if (sign) return sign.id;
  }
  return null;
}

const TRAIT_ABILITY = /^(?:Traits|LoreTraits|LoreRim)_.*Ab$/;

export function matchTraits(game: GameData, abilities: readonly GameRecord[]): string[] {
  const names = new Set(
    abilities.filter((ability) => TRAIT_ABILITY.test(ability.editorId)).map((ability) => normalizeName(ability.name)),
  );
  return game.traits.filter((trait) => names.has(normalizeName(trait.name))).map((trait) => trait.id);
}

const FAITH_ABILITY = /^(Follower|Devotee) of (.+)$/i;

/** The deity by name as the faith script stores it, or by the blessing the player carries. */
export function matchDeity(
  game: GameData,
  scriptDeityName: string | null,
  abilities: readonly GameRecord[],
): { deityId: string | null; devotee: boolean } {
  const faiths = abilities.flatMap((ability) => {
    const match = FAITH_ABILITY.exec(ability.name);
    return match ? [{ devotee: match[1]!.toLowerCase() === "devotee", name: match[2]! }] : [];
  });
  const name = scriptDeityName ?? faiths[0]?.name;
  const deity = name && game.deities.find((entry) => normalizeName(entry.name) === normalizeName(name));
  return deity
    ? { deityId: deity.id, devotee: faiths.some((faith) => faith.devotee) }
    : { deityId: null, devotee: false };
}

/**
 * Major and minor skills from the skill levels of a character who has not
 * levelled up: they stand above the race's own by the major or minor bonus,
 * plus a level or two from books. Null unless the counts come out exact.
 */
export function inferStartingSkills(
  game: GameData,
  raceId: string | null,
  skillLevels: Readonly<Record<string, number>>,
): { major: string[]; minor: string[] } | null {
  const race = game.races.find((entry) => entry.id === raceId);
  if (!race) return null;
  const { majorSkillBonus, minorSkillBonus } = game.mechanics;
  const major: string[] = [];
  const minor: string[] = [];
  for (const [skillId, level] of Object.entries(skillLevels)) {
    const gain = level - (race.startingSkills[skillId] ?? 0);
    // Below the race's own level: character creation has not finished.
    if (gain < 0) return null;
    if (gain >= majorSkillBonus) major.push(skillId);
    else if (gain >= minorSkillBonus) minor.push(skillId);
  }
  const { majorSkills, minorSkills } = game.manifest.limits;
  return major.length === majorSkills && minor.length === minorSkills ? { major, minor } : null;
}

/** Planner skill ids by the game's editor id of each skill. */
const SKILL_IDS_BY_EDITOR_ID: Readonly<Record<string, string>> = {
  AVOneHanded: "one-handed",
  AVTwoHanded: "two-handed",
  AVMarksman: "marksman",
  AVBlock: "block",
  AVSmithing: "smithing",
  AVHeavyArmor: "heavy-armor",
  AVLightArmor: "evasion",
  AVPickpocket: "finesse",
  AVLockpicking: "wayfarer",
  AVSneak: "sneak",
  AVAlchemy: "alchemy",
  AVSpeechcraft: "speech",
  AVAlteration: "alteration",
  AVConjuration: "conjuration",
  AVDestruction: "destruction",
  AVMysticism: "illusion",
  AVRestoration: "restoration",
  AVEnchanting: "enchanting",
};
const DESTINY_SKILL_ID = "destiny";
/** A bard mod adds its perks to the Speech tree by script, so no tree lists them. */
const SPEECH_ADDON_PERK = /^BOOB_.+Perk$/;

interface TreePlace {
  skillId: string;
  /** 1 for a perk's first rank, counting ranks that share its name. */
  rank: number;
}

/** Where every perk a player can take sits: its tree and rank. */
export function buildPerkPlaces(records: RecordIndex, destinyPerks: readonly FormKey[]): Map<FormKey, TreePlace> {
  const places = new Map<FormKey, TreePlace>();
  const addRanks = (skillId: string, first: FormKey) => {
    const ranksByName = new Map<string, number>();
    for (let key: FormKey | undefined = first; key !== undefined && !places.has(key); ) {
      const perk = records.get(key);
      if (perk?.type !== "PERK") return;
      const name = normalizeName(perk.name);
      const rank = (ranksByName.get(name) ?? 0) + 1;
      ranksByName.set(name, rank);
      places.set(key, { skillId, rank });
      key = perk.nextRank;
    }
  };
  for (const [key, record] of records) {
    if (record.type === "PERK" && SPEECH_ADDON_PERK.test(record.editorId)) addRanks("speech", key);
    if (!record.treePerks) continue;
    const skillId =
      SKILL_IDS_BY_EDITOR_ID[record.editorId] ?? SUPERNATURAL_AVIF_FULL_NAME_TO_SKILL.get(record.name.toLowerCase());
    if (skillId === undefined) continue;
    for (const perk of record.treePerks) addRanks(skillId, perk);
  }
  for (const perk of destinyPerks) addRanks(DESTINY_SKILL_ID, perk);
  return places;
}

/** Destiny perks carry their own name in the editor id; one shows another perk's name in game. */
const DESTINY_PERK = /^DAR_Perk\d+(.+)$/;
/** The last part of an editor id, which keeps the old name of a perk that was renamed. */
const EDITOR_ID_TAIL = /_([A-Za-z]+)$/;

/** The planner's ranks of the perk a game record is, first rank first. */
function findPlannerRanks(game: GameData, skillId: string, record: GameRecord): Perk[] {
  const perks = game.perkTrees[skillId]?.perks ?? [];
  const names = [
    DESTINY_PERK.exec(record.editorId)?.[1],
    record.name,
    EDITOR_ID_TAIL.exec(record.editorId)?.[1],
  ];
  for (const name of names) {
    if (!name) continue;
    const ranks = perks.filter((perk) => normalizeName(perk.name) === normalizeName(name));
    if (ranks.length > 0) return ranks;
  }
  return [];
}

export interface UnmatchedPerk {
  name: string;
  skill: string;
}

/**
 * Planner ids of the perks the player took. Perks outside every tree are the
 * game's and its mods' own helpers and are left out.
 */
export function matchPerks(
  game: GameData,
  records: RecordIndex,
  places: ReadonlyMap<FormKey, TreePlace>,
  taken: readonly FormKey[],
): { perkIds: string[]; unmatched: UnmatchedPerk[] } {
  const perkIds = new Set<string>();
  const unmatched: UnmatchedPerk[] = [];
  for (const key of taken) {
    const place = places.get(key);
    const record = records.get(key);
    if (!place || !record) continue;
    const ranks = findPlannerRanks(game, place.skillId, record);
    if (ranks.length < place.rank) {
      unmatched.push({ name: record.name || record.editorId, skill: place.skillId });
      continue;
    }
    // A later rank replaces the earlier ones in the game; the planner lists them all.
    for (const perk of ranks.slice(0, place.rank)) perkIds.add(perk.id);
  }
  return { perkIds: [...perkIds], unmatched };
}
