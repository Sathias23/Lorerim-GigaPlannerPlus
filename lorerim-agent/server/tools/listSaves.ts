import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { AppData } from "@/data/schemas";
import { findRef } from "../ids";
import { INSTALL_ENV, SaveAccessError, listSaveFolder, type SaveListing } from "../saves/install";
import { matchRace } from "../saves/plannerMatch";
import { READ_ONLY_TOOL_ANNOTATIONS, errorResult, jsonResult } from "../toolResult";

export const LIST_SAVES_TOOL = "lorerim_list_saves";

export const LIST_SAVES_DEFAULT_LIMIT = 5;
export const LIST_SAVES_MAX_LIMIT = 50;

/** Longest folder path or file name a save tool takes. */
export const MAX_PATH_LENGTH = 1000;

export const installInputSchema = z
  .string()
  .min(1)
  .max(MAX_PATH_LENGTH)
  .optional()
  .describe(
    `The LoreRim folder: the one with ModOrganizer.exe. Omit to use the ${INSTALL_ENV} environment variable; give it only when the user names a folder or a call without it fails.`,
  );

export const listSavesInputSchema = z
  .object({
    install: installInputSchema,
    limit: z
      .number()
      .int()
      .min(1)
      .max(LIST_SAVES_MAX_LIMIT)
      .default(LIST_SAVES_DEFAULT_LIMIT)
      .describe("Most saves to list per character, newest first."),
  })
  .strict();

export type ListSavesInput = z.output<typeof listSavesInputSchema>;

const refSchema = z.object({ id: z.string(), name: z.string() });

const saveRowSchema = z.object({
  save: z.string(),
  level: z.number(),
  location: z.string(),
  playTime: z.string(),
  savedAt: z.string(),
});

export const listSavesOutputSchema = z.object({
  profile: z.string(),
  characters: z.array(
    z.object({
      characterId: z.string().nullable(),
      name: z.string(),
      race: refSchema.nullable(),
      level: z.number(),
      lastSavedAt: z.string(),
      saveCount: z.number().int(),
      saves: z.array(saveRowSchema),
    }),
  ),
  unreadable: z.array(z.object({ save: z.string(), reason: z.string() })),
});

export type ListSavesOutput = z.infer<typeof listSavesOutputSchema>;

/** The install folder to use, or a message telling the agent how to get one. */
export function resolveInstallDir(given: string | undefined, configured: string | null): string {
  const installDir = given?.trim() || configured;
  if (!installDir) {
    throw new SaveAccessError(
      `No LoreRim folder is set. Ask the user where LoreRim is installed (the folder with ModOrganizer.exe) and pass it as install; setting the ${INSTALL_ENV} environment variable makes it the default.`,
    );
  }
  return installDir;
}

/** Runs a tool body, turning an access failure into an error the agent can act on. */
export function answerSaveTool<T extends Record<string, unknown>>(run: () => T) {
  try {
    return jsonResult(run());
  } catch (error) {
    if (error instanceof SaveAccessError) return errorResult(error.message);
    throw error;
  }
}

export function listSaves(appData: AppData, input: ListSavesInput, configuredInstall: string | null): ListSavesOutput {
  const { game } = appData;
  const folder = listSaveFolder(resolveInstallDir(input.install, configuredInstall));

  // Saves come newest first, so characters do too. A renamed file carries no id: it stands alone.
  const groups = new Map<string, SaveListing[]>();
  for (const save of folder.saves) {
    const key = save.characterId ?? save.fileName;
    const group = groups.get(key);
    if (group) group.push(save);
    else groups.set(key, [save]);
  }

  return {
    profile: folder.profile,
    characters: [...groups.values()].map((saves) => {
      const newest = saves[0]!;
      return {
        characterId: newest.characterId,
        name: newest.header.characterName,
        race: findRef(game.races, matchRace(game, newest.header.raceEditorId).raceId),
        level: newest.header.level,
        lastSavedAt: newest.header.savedAt,
        saveCount: saves.length,
        saves: saves.slice(0, input.limit).map(({ fileName, header }) => ({
          save: fileName,
          level: header.level,
          location: header.location,
          playTime: header.playTime,
          savedAt: header.savedAt,
        })),
      };
    }),
    unreadable: folder.unreadable.map(({ fileName, reason }) => ({ save: fileName, reason })),
  };
}

export function registerListSavesTool(server: McpServer, appData: AppData, configuredInstall: string | null): void {
  server.registerTool(
    LIST_SAVES_TOOL,
    {
      title: "List LoreRim save games",
      description:
        "List the user's own LoreRim save games, grouped by character, newest first, with level, place, and play time. " +
        "Reads the saves of the active Mod Organizer profile on this computer and changes nothing. " +
        "Use it to find which character or save the user means; to read what is in a save, call lorerim_read_save, which picks the newest save by itself.",
      inputSchema: listSavesInputSchema,
      outputSchema: listSavesOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    (input) => answerSaveTool(() => listSaves(appData, input, configuredInstall)),
  );
}
