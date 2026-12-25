import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readQuestVmadProperties } from "./deity-eligibility.mjs";
import { resolveModFile } from "./lorerim-install.mjs";

const LEVELING_DEFAULTS_INI = join("MCM", "Config", "StaticSkillLeveling", "settings.ini");
const LEVELING_INI = join("MCM", "Settings", "StaticSkillLeveling.ini");
const EXPERIENCE_INI = join("SKSE", "Plugins", "Experience.ini");
const STARTING_SKILLS_PLUGIN = /^Starting Skills\.esp$/i;

/** Actor value names in the starting-skills script → planner skill ids. */
const ACTOR_VALUE_NAME_TO_SKILL = {
  alchemy: "alchemy",
  alteration: "alteration",
  block: "block",
  conjuration: "conjuration",
  destruction: "destruction",
  enchanting: "enchanting",
  heavyarmor: "heavy-armor",
  illusion: "illusion",
  lightarmor: "evasion",
  lockpicking: "wayfarer",
  marksman: "marksman",
  onehanded: "one-handed",
  pickpocket: "finesse",
  restoration: "restoration",
  smithing: "smithing",
  sneak: "sneak",
  speechcraft: "speech",
  twohanded: "two-handed",
};

const RACE_BONUS_PROPERTY_TO_ID = {
  ArgonianRaceBonuses: "argonian",
  BretonRaceBonuses: "breton",
  DarkElfRaceBonuses: "dunmer",
  HighElfRaceBonuses: "altmer",
  ImperialRaceBonuses: "imperial",
  KhajiitRaceBonuses: "khajiit",
  NordRaceBonuses: "nord",
  OrcRaceBonuses: "orsimer",
  RedguardRaceBonuses: "redguard",
  WoodElfRaceBonuses: "bosmer",
};

/** Flat key → value map; section headers and comments are ignored, keys are lower-cased. */
export function parseIniValues(text) {
  const values = {};
  for (const line of String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const match = line.match(/^\s*([^;#[=\s][^=]*?)\s*=\s*(.*?)\s*$/);
    if (match) values[match[1].toLowerCase()] = match[2];
  }
  return values;
}

function readModIni(install, relativePath) {
  const path = resolveModFile(install.installDir, install.enabledMods, relativePath);
  return path ? parseIniValues(readFileSync(path, "utf8")) : null;
}

/** Turn the starting-skills quest script properties into limits, bonuses, and racial skills. */
export function parseStartingSkillsProperties(properties) {
  const byName = new Map(properties.map((property) => [property.propertyName, property]));
  const integer = (name) => byName.get(name)?.value;

  const maxMajors = integer("iMaxMajors");
  const maxMinors = integer("iMaxMinors");
  const majorBonus = integer("iMajorValue");
  const minorBonus = integer("iMinorValue");
  if (![maxMajors, maxMinors, majorBonus, minorBonus].every(Number.isInteger)) return null;

  const skillIds = (byName.get("ActorValues")?.arrayString ?? []).map(
    (entry) => ACTOR_VALUE_NAME_TO_SKILL[String(entry?.value ?? "").toLowerCase()],
  );

  const raceSkills = {};
  for (const [propertyName, raceId] of Object.entries(RACE_BONUS_PROPERTY_TO_ID)) {
    const values = byName.get(propertyName)?.arrayInt;
    if (!values || values.length !== skillIds.length) continue;
    raceSkills[raceId] = Object.fromEntries(
      skillIds.flatMap((skillId, index) => (skillId ? [[skillId, values[index]]] : [])),
    );
  }

  return { maxMajors, maxMinors, majorBonus, minorBonus, raceSkills };
}

/**
 * Read the skill economy the modlist ships. Settings a player changed in game are saved to MO2's
 * `overwrite` folder, which is not read. Parts that cannot be found are null.
 */
export async function readSkillEconomy(install) {
  const levelingDefaults = readModIni(install, LEVELING_DEFAULTS_INI);
  const levelingSettings = readModIni(install, LEVELING_INI);
  const startingSkillsPlugin = install.plugins.find((plugin) =>
    STARTING_SKILLS_PLUGIN.test(plugin.pluginName),
  );

  return {
    leveling:
      levelingDefaults || levelingSettings ? { ...levelingDefaults, ...levelingSettings } : null,
    experience: readModIni(install, EXPERIENCE_INI),
    startingSkills: startingSkillsPlugin
      ? parseStartingSkillsProperties(
          await readQuestVmadProperties(startingSkillsPlugin.path, "StartingSkills"),
        )
      : null,
  };
}
