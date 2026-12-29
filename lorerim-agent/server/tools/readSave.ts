import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { AppData, GameData } from "@/data/schemas";
import { decodeBuildPackage, encodeBuild } from "@/engine/buildCodec";
import {
  createInitialBuildState,
  getPerkSkillId,
  migrateBuildState,
  reconcileBuild,
  type BuildState,
} from "@/engine/buildEngine";
import {
  DEFAULT_VAMPIRE_STAGE,
  SUPERNATURAL_CLAIMED_CHOICE,
  VAMPIRE_OPTION_ID,
  VAMPIRE_STAGE_IDS,
  WEREWOLF_OPTION_ID,
} from "@/lib/supernatural";
import { diffBuildStates, diffRowSchema } from "../diff";
import { findRef, perkRef, resolveEntity, skillRef } from "../ids";
import { DEFAULT_PLANNER_URL } from "../plannerLink";
import {
  ITEM_KINDS,
  findLostStartingItems,
  readCharacter,
  readPlayer,
  readSkillLevels,
  type SavedCharacter,
} from "../saves/character";
import {
  SaveAccessError,
  listSaveFolder,
  loadInstalledRecords,
  loadSave,
  type InstalledRecords,
  type SaveFolder,
  type SaveListing,
} from "../saves/install";
import { inferStartingSkills, matchRace } from "../saves/plannerMatch";
import type { FormKey } from "../saves/saveFile";
import { READ_ONLY_TOOL_ANNOTATIONS } from "../toolResult";
import {
  DECODE_ERROR_MESSAGE,
  MAX_CODE_LENGTH,
  evaluateBuild,
  evaluateBuildOutputSchema,
  getActiveBuild,
} from "./evaluateBuild";
import { LIST_SAVES_TOOL, MAX_PATH_LENGTH, answerSaveTool, installInputSchema, resolveInstallDir } from "./listSaves";
import { MAX_TEXT_INPUT_LENGTH } from "./searchPerks";

export const READ_SAVE_TOOL = "lorerim_read_save";

/** Early saves tried when looking for the major and minor skills; one is normally enough. */
const MAX_EARLY_SAVES = 8;

/** The game's own name for this statistic. */
const SKILL_BOOKS_STAT = "Skill Books Read";

const startingSkills = (which: "major" | "minor") =>
  z
    .array(z.string().min(1).max(MAX_TEXT_INPUT_LENGTH))
    .max(20)
    .optional()
    .describe(
      `The character's ${which} skill ids, as the user states them. Only needed when a call without them returns startingSkillsSource "unknown"; give both lists together.`,
    );

export const readSaveInputSchema = z
  .object({
    save: z
      .string()
      .min(1)
      .max(MAX_PATH_LENGTH)
      .optional()
      .describe(
        `A save file name from ${LIST_SAVES_TOOL}, or enough of its beginning to name one save. Omit for the newest save.`,
      ),
    planCode: z
      .string()
      .min(1)
      .max(MAX_CODE_LENGTH)
      .optional()
      .describe(
        "Share code of the build the character is meant to follow, ideally the plan for the level they are at. Adds plan.differences: every change that turns the saved character into the plan.",
      ),
    majorSkills: startingSkills("major"),
    minorSkills: startingSkills("minor"),
    install: installInputSchema,
  })
  .strict();

export type ReadSaveInput = z.output<typeof readSaveInputSchema>;

const refSchema = z.object({ id: z.string(), name: z.string() });
const attributesSchema = z.object({ health: z.number(), magicka: z.number(), stamina: z.number() });

export const STARTING_SKILLS_SOURCES = ["input", "early_save", "unknown"] as const;

export const readSaveOutputSchema = z.object({
  save: z.string(),
  savedAt: z.string(),
  playTime: z.string(),
  location: z.string(),
  character: z.object({
    name: z.string(),
    sex: z.string(),
    level: z.number(),
    xp: z.number(),
    xpForNextLevel: z.number(),
    race: refSchema.nullable(),
    birthsign: refSchema.nullable(),
    deity: refSchema.nullable(),
    devotee: z.boolean(),
    traits: z.array(refSchema),
    supernatural: z.array(z.string()),
    majorSkills: z.array(refSchema),
    minorSkills: z.array(refSchema),
    startingSkillsSource: z.enum(STARTING_SKILLS_SOURCES),
    /** Base values without gear or effects, and the level-up choices behind them. */
    attributes: z.object({ base: attributesSchema, choices: attributesSchema }).nullable(),
    /** Trained levels without gear or effects; skills at 0 are left out. */
    skillLevels: z.record(z.string(), z.number()).nullable(),
    perks: z.array(z.object({ id: z.string(), name: z.string(), skill: z.string() })),
    unmatchedPerks: z.array(z.object({ name: z.string(), skill: z.string() })),
    spells: z.array(z.string()),
    powers: z.array(z.string()),
    diseases: z.array(z.string()),
  }),
  gold: z.number().nullable(),
  items: z
    .array(
      z.object({
        name: z.string(),
        kind: z.enum(ITEM_KINDS),
        count: z.number(),
        equipped: z.literal(true).optional(),
        effects: z.array(z.string()).optional(),
        quality: z.number().optional(),
      }),
    )
    .nullable(),
  quests: z.object({
    active: z.array(
      z.object({
        name: z.string(),
        tracked: z.boolean(),
        objectives: z.array(z.object({ text: z.string(), state: z.string() })),
      }),
    ),
    completed: z.array(z.string()),
    failed: z.array(z.string()),
  }),
  stats: z.record(z.string(), z.number()),
  /** The saved character as the planner opens it. */
  planner: evaluateBuildOutputSchema.pick({
    code: true,
    plannerUrl: true,
    dataVersion: true,
    playerLevel: true,
    legal: true,
    budgets: true,
    notes: true,
  }).extend({ violations: z.array(z.string()) }),
  plan: z
    .object({ playerLevel: z.number(), differences: z.array(diffRowSchema) })
    .nullable(),
  warnings: z.array(z.string()),
});

export type ReadSaveOutput = z.infer<typeof readSaveOutputSchema>;

function pickSave(folder: SaveFolder, wanted: string | undefined): SaveListing {
  if (folder.saves.length === 0) {
    throw new SaveAccessError(`The Mod Organizer profile ${JSON.stringify(folder.profile)} has no readable saves.`);
  }
  if (wanted === undefined) return folder.saves[0]!;
  const name = wanted.trim().toLowerCase();
  const exact = folder.saves.find((save) => save.fileName.toLowerCase() === name);
  if (exact) return exact;
  const matches = folder.saves.filter((save) => save.fileName.toLowerCase().startsWith(name));
  if (matches.length === 1) return matches[0]!;
  throw new SaveAccessError(
    matches.length === 0
      ? `No save is named ${JSON.stringify(wanted)}. List them with ${LIST_SAVES_TOOL}.`
      : `${matches.length} saves begin with ${JSON.stringify(wanted)}: ${matches.map((save) => save.fileName).join(", ")}. Give a full name.`,
  );
}

interface StartingSkills {
  major: string[];
  minor: string[];
  source: (typeof STARTING_SKILLS_SOURCES)[number];
}

function readGivenStartingSkills(game: GameData, input: ReadSaveInput): StartingSkills | null {
  const { majorSkills, minorSkills } = input;
  if (majorSkills === undefined && minorSkills === undefined) return null;
  if (majorSkills === undefined || minorSkills === undefined) {
    throw new SaveAccessError("Give majorSkills and minorSkills together.");
  }
  for (const id of [...majorSkills, ...minorSkills]) {
    const resolved = resolveEntity(game, "skill", id);
    if (!resolved.ok) throw new SaveAccessError(resolved.message);
  }
  return { major: majorSkills, minor: minorSkills, source: "input" };
}

/**
 * What the character's first saves tell about how they began. The game does
 * not store the major and minor skills, but they show in the skill levels
 * until the first level-up.
 */
function readBeginnings(
  game: GameData,
  installDir: string,
  folder: SaveFolder,
  current: SaveListing,
  installed: InstalledRecords,
): { startingSkills: StartingSkills; lostStartingItems: Set<FormKey> } {
  const { baseLevel } = game.mechanics.leveling;
  const early = folder.saves
    .filter((save) => save.fileName === current.fileName || (save.characterId !== null && save.characterId === current.characterId))
    .filter((save) => save.header.level === baseLevel)
    .reverse()
    .slice(0, MAX_EARLY_SAVES);

  const lostStartingItems = new Set<FormKey>();
  for (const listing of early) {
    let save;
    try {
      save = loadSave(installDir, listing.fileName);
    } catch (error) {
      if (error instanceof SaveAccessError) continue;
      throw error;
    }
    const player = readPlayer(save, installed.records);
    for (const key of findLostStartingItems(save, player)) lostStartingItems.add(key);
    const skillLevels = readSkillLevels(player);
    const { raceId } = matchRace(game, save.header.raceEditorId);
    const inferred = skillLevels && inferStartingSkills(game, raceId, skillLevels);
    if (inferred) return { startingSkills: { ...inferred, source: "early_save" }, lostStartingItems };
  }
  return { startingSkills: { major: [], minor: [], source: "unknown" }, lostStartingItems };
}

/** The saved character as a build, exactly as the save has it: legality is for the evaluation to judge. */
function toBuildState(level: number, character: SavedCharacter, startingSkills: StartingSkills): BuildState {
  const choices: Record<string, string> = {};
  if (character.vampireStage !== null) {
    choices[VAMPIRE_OPTION_ID] = VAMPIRE_STAGE_IDS[character.vampireStage - 1] ?? DEFAULT_VAMPIRE_STAGE;
  } else if (character.werewolf) {
    choices[WEREWOLF_OPTION_ID] = SUPERNATURAL_CLAIMED_CHOICE;
  }
  const blank = createInitialBuildState();
  return {
    ...blank,
    raceId: character.raceId ?? blank.raceId,
    birthsignId: character.birthsignId ?? blank.birthsignId,
    deityId: character.deityId ?? blank.deityId,
    traitIds: character.traitIds,
    majorSkillIds: startingSkills.major,
    minorSkillIds: startingSkills.minor,
    attributeBonus: character.attributes?.choices ?? blank.attributeBonus,
    characterOptionChoices: { ...blank.characterOptionChoices, ...choices },
    selectedPerkIds: character.perkIds,
    skillLevels: character.skillLevels ?? {},
    playerLevel: level,
  };
}

/** The build a share code opens as in the planner. */
function openCode(game: GameData, code: string): BuildState {
  return reconcileBuild(game, migrateBuildState(getActiveBuild(decodeBuildPackage(code, game))));
}

export function readSave(
  appData: AppData,
  input: ReadSaveInput,
  configuredInstall: string | null,
  plannerBaseUrl: string = DEFAULT_PLANNER_URL,
): ReadSaveOutput {
  const { game } = appData;
  const given = readGivenStartingSkills(game, input);
  let plan: BuildState | null = null;
  if (input.planCode !== undefined) {
    try {
      plan = openCode(game, input.planCode.trim());
    } catch {
      throw new SaveAccessError(`planCode: ${DECODE_ERROR_MESSAGE}`);
    }
  }

  const installDir = resolveInstallDir(input.install, configuredInstall);
  const folder = listSaveFolder(installDir);
  const listing = pickSave(folder, input.save);
  const save = loadSave(installDir, listing.fileName);
  const installed = loadInstalledRecords(installDir);
  const beginnings = readBeginnings(game, installDir, folder, listing, installed);
  const startingSkills = given ?? beginnings.startingSkills;
  const character = readCharacter(game, save, installed, beginnings.lostStartingItems);

  const warnings = [...character.warnings];
  if (installed.unreadable.length > 0) {
    warnings.push(`Names may be missing: these plugins could not be read: ${installed.unreadable.join(", ")}.`);
  }
  if (startingSkills.source === "unknown") {
    warnings.push(
      "The major and minor skills are unknown: no save from before the first level-up shows them. Until they are given as majorSkills and minorSkills, the planner counts their starting levels as bought with skill points.",
    );
  }
  if (character.unmatchedPerks.length > 0) {
    warnings.push("The planner's data does not have the perks in unmatchedPerks, so its build and budgets leave them out.");
  }

  const { header } = save;
  if (header.level === game.mechanics.leveling.baseLevel && character.birthsignId === null) {
    warnings.push(
      "The character has no birthsign yet, so this save is probably from before character creation was finished and its skill levels are not final.",
    );
  }
  const code = encodeBuild(toBuildState(header.level, character, startingSkills), game);
  const evaluated = evaluateBuild(appData, code, plannerBaseUrl);
  if (!evaluated.ok) throw new Error(evaluated.message);
  const { output } = evaluated;
  const booksRead = character.stats[SKILL_BOOKS_STAT] ?? 0;
  if (booksRead > 0 && output.budgets.skillPoints.remaining < 0) {
    warnings.push(
      `The character has read ${booksRead} skill ${booksRead === 1 ? "book" : "books"}. Books raise skills for free, but the planner counts those levels as bought, so skill points can show as overspent without anything being wrong.`,
    );
  }

  return {
    save: listing.fileName,
    savedAt: header.savedAt,
    playTime: header.playTime,
    location: header.location,
    character: {
      name: header.characterName,
      sex: header.sex,
      level: header.level,
      xp: Math.round(header.xp),
      xpForNextLevel: Math.round(header.xpForNextLevel),
      race: findRef(game.races, character.raceId),
      birthsign: findRef(game.birthsigns, character.birthsignId),
      deity: findRef(game.deities, character.deityId),
      devotee: character.devotee,
      traits: character.traitIds.map((id) => findRef(game.traits, id)!),
      supernatural: output.build.options.map(({ option, choice }) => `${option.name}: ${choice.label}`),
      majorSkills: startingSkills.major.map((id) => skillRef(game, id)),
      minorSkills: startingSkills.minor.map((id) => skillRef(game, id)),
      startingSkillsSource: startingSkills.source,
      attributes: character.attributes,
      skillLevels:
        character.skillLevels &&
        Object.fromEntries(Object.entries(character.skillLevels).filter(([, level]) => level > 0)),
      perks: character.perkIds.map((id) => ({ ...perkRef(game, id), skill: getPerkSkillId(game, id) ?? "" })),
      unmatchedPerks: character.unmatchedPerks,
      spells: character.spells,
      powers: character.powers,
      diseases: character.diseases,
    },
    gold: character.gold,
    items: character.items,
    quests: character.quests,
    stats: character.stats,
    planner: {
      code: output.code,
      plannerUrl: output.plannerUrl,
      dataVersion: output.dataVersion,
      playerLevel: output.playerLevel,
      legal: output.legal,
      budgets: output.budgets,
      notes: output.notes,
      violations: output.violations.map((violation) => violation.message),
    },
    plan: plan && { playerLevel: plan.playerLevel, differences: diffBuildStates(appData, openCode(game, code), plan) },
    warnings,
  };
}

export function registerReadSaveTool(
  server: McpServer,
  appData: AppData,
  configuredInstall: string | null,
  plannerBaseUrl: string = DEFAULT_PLANNER_URL,
): void {
  server.registerTool(
    READ_SAVE_TOOL,
    {
      title: "Read a LoreRim save game",
      description:
        "Read the user's character straight from a LoreRim save game: level, race, birthsign, deity, traits, major and minor skills, attribute choices, skill levels, perks, spells, carried items, gold, quests with their current objectives, and play statistics. " +
        "Choices the planner knows come as planner ids, and planner holds the character as a share code and link, checked by the planner's engine (budgets show unspent points). " +
        "Pass planCode to compare the character with a planned build. " +
        "Use it whenever the user asks about their current character, progress, gear, or what to do next, instead of asking them to describe it. " +
        "Skill levels and attributes are the trained values, without gear or potion bonuses. Lichdom and claimed quest rewards such as the Oghma Infinium are not detected. " +
        "It reads the active Mod Organizer profile on this computer and changes nothing. The first call takes a few seconds while item, perk, and quest names are read from the installed mods.",
      inputSchema: readSaveInputSchema,
      outputSchema: readSaveOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    (input) => answerSaveTool(() => readSave(appData, input, configuredInstall, plannerBaseUrl)),
  );
}
