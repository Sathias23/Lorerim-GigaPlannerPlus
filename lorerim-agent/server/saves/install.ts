import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { loadDestinyConfig } from "../../../tools/import/lib/destiny-config.mjs";
import {
  discoverInstall,
  resolveActiveProfile,
  resolveLorerimInstall,
} from "../../../tools/import/lib/lorerim-install.mjs";
import { buildRecordIndex, type RecordIndex } from "./pluginRecords";
import { makeFormKey, parseSave, parseSaveHeader, type FormKey, type SaveFile, type SaveHeader } from "./saveFile";

/** Environment variable naming the LoreRim folder (the one with `ModOrganizer.exe`). */
export const INSTALL_ENV = "LORERIM_INSTALL";

const SAVE_EXTENSION = ".ess";
/** Enough for any header: its longest parts are four short texts. */
const HEADER_READ_BYTES = 4096;
/** `Save10_355A8EEB_0_…`: the game puts an id of the playthrough second. */
const SAVE_NAME_PATTERN = /^[^_]+_([0-9A-F]{8})_/i;

export interface SaveListing {
  fileName: string;
  /** Id shared by every save of one playthrough; null for a renamed file. */
  characterId: string | null;
  header: SaveHeader;
}

export interface SaveFolder {
  profile: string;
  /** Newest first. */
  saves: SaveListing[];
  unreadable: Array<{ fileName: string; reason: string }>;
}

/** A failure to explain to the user: a wrong folder, a missing file, an unreadable save. */
export class SaveAccessError extends Error {}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveSavesDir(installDir: string): { profile: string; savesDir: string } {
  let profile: string;
  let profileDir: string;
  try {
    ({ profile, profileDir } = resolveActiveProfile(resolveLorerimInstall(installDir)));
  } catch (error) {
    throw new SaveAccessError(`${describe(error)}. Give the LoreRim folder that holds ModOrganizer.exe.`);
  }
  const savesDir = join(profileDir, "saves");
  if (!existsSync(savesDir)) {
    throw new SaveAccessError(
      `The active Mod Organizer profile ${JSON.stringify(profile)} has no saves folder (${savesDir}). ` +
        "It appears once the game has been saved with profile-specific saves on, as LoreRim ships.",
    );
  }
  return { profile, savesDir };
}

function readStart(path: string): Buffer {
  const file = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(HEADER_READ_BYTES);
    return buffer.subarray(0, readSync(file, buffer, 0, buffer.length, 0));
  } finally {
    closeSync(file);
  }
}

/** Lists the saves of the install's active profile from their headers alone. */
export function listSaveFolder(installDir: string): SaveFolder {
  const { profile, savesDir } = resolveSavesDir(installDir);
  const saves: SaveListing[] = [];
  const unreadable: SaveFolder["unreadable"] = [];
  for (const fileName of readdirSync(savesDir)) {
    if (!fileName.toLowerCase().endsWith(SAVE_EXTENSION)) continue;
    try {
      const header = parseSaveHeader(readStart(join(savesDir, fileName)));
      const characterId = SAVE_NAME_PATTERN.exec(fileName)?.[1]?.toUpperCase() ?? null;
      saves.push({ fileName, characterId, header });
    } catch (error) {
      unreadable.push({ fileName, reason: describe(error) });
    }
  }
  saves.sort(
    (a, b) => b.header.savedAt.localeCompare(a.header.savedAt) || a.fileName.localeCompare(b.fileName),
  );
  return { profile, saves, unreadable };
}

/** Reads one save of the active profile. `fileName` must be one `listSaveFolder` returned. */
export function loadSave(installDir: string, fileName: string): SaveFile {
  const { savesDir } = resolveSavesDir(installDir);
  try {
    return parseSave(readFileSync(join(savesDir, fileName)));
  } catch (error) {
    throw new SaveAccessError(`${fileName} could not be read: ${describe(error)}.`);
  }
}

export interface InstalledRecords {
  records: RecordIndex;
  /** Perks of the Destiny tree, which a mod's own file lists instead of a plugin. */
  destinyPerks: FormKey[];
  /** Plugins that could not be read. */
  unreadable: string[];
}

function readDestinyPerks(installDir: string): FormKey[] {
  return (loadDestinyConfig(installDir) ?? []).flatMap(({ enabled, perkId, perkFile }) =>
    enabled && perkId !== undefined && perkFile !== undefined ? [makeFormKey(perkFile, perkId & 0xffffff)] : [],
  );
}

let cached: { key: string; value: InstalledRecords } | null = null;

/**
 * Names and texts of the installed game records. Reading the plugins takes a
 * second or two, so the last result is kept until the load order changes.
 */
export function loadInstalledRecords(installDir: string): InstalledRecords {
  const { profileDir } = resolveActiveProfile(resolveLorerimInstall(installDir));
  const stamps = ["loadorder.txt", "modlist.txt"].map((name) => {
    const path = join(profileDir, name);
    return existsSync(path) ? statSync(path).mtimeMs : 0;
  });
  const key = JSON.stringify([profileDir, ...stamps]);
  if (cached?.key !== key) {
    const value = {
      ...buildRecordIndex(discoverInstall(installDir).plugins),
      destinyPerks: readDestinyPerks(installDir),
    };
    cached = { key, value };
  }
  return cached.value;
}
