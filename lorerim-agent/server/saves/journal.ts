import { ByteReader, FormatError } from "./binary";
import { CHANGE_FORM_TYPE, type SaveFile } from "./saveFile";

/** Bits of a quest's change flags, by what they say is stored. */
const QUEST_CHANGE = {
  formFlags: 0,
  questFlags: 1,
  scriptDelay: 2,
  instances: 27,
  runData: 28,
  objectives: 29,
  stages: 31,
} as const;

/** The game's own quest state bits. */
const QUEST_FLAG = { completed: 1 << 1, failed: 1 << 6, tracked: 1 << 11 } as const;

const OBJECTIVE_STATES = ["dormant", "active", "completed", "completed", "failed", "failed"] as const;
/** Objective states the journal shows. */
const SHOWN_OBJECTIVE_STATES: ReadonlySet<number> = new Set([1, 3, 5]);

export type ObjectiveState = (typeof OBJECTIVE_STATES)[number];

export interface QuestProgress {
  formId: number;
  status: "active" | "completed" | "failed";
  /** The player follows this quest's markers. */
  tracked: boolean;
  objectives: Array<{ index: number; state: ObjectiveState }>;
  /** What the quest's text names, by alias number: a person, a place, or an item. */
  aliasFormIds: ReadonlyMap<number, number>;
}

/** Skips which people and things fill the quest's roles, and the event that started it. */
function skipRunData(reader: ByteReader): void {
  reader.skip(1);
  for (let count = reader.u32(); count > 0; count--) {
    reader.skip(4);
    reader.skip(reader.u8() === 0 ? 3 : 15);
  }
  reader.skip(reader.u32() * 7);
  if (reader.u8() === 0) return;
  reader.skip(8);
  for (let count = reader.u32(); count > 0; count--) {
    const type = reader.u32();
    if (type > 4) throw new FormatError(`unknown quest event value type ${type}`);
    reader.skip(type === 3 ? 4 : 3);
  }
}

/** Reads what the text of the quest's current run names. */
function readTextAliases(reader: ByteReader, save: SaveFile): Map<number, number> {
  const current = reader.u32();
  let aliases = new Map<number, number>();
  for (let count = reader.vsval(); count > 0; count--) {
    const id = reader.u32();
    const found = new Map<number, number>();
    for (let left = reader.vsval(); left > 0; left--) {
      const alias = reader.u32();
      const formId = save.resolveRef(reader.ref());
      if (formId !== null) found.set(alias, formId);
    }
    reader.skip(reader.vsval() * 7); // numbers its text quotes
    reader.skip(3); // journal stage and whether it is done
    if (id === current) aliases = found;
  }
  return aliases;
}

/** Quests whose objectives the journal has shown. Damaged entries are skipped and counted. */
export function readQuests(save: SaveFile): { quests: QuestProgress[]; unreadable: number } {
  const quests: QuestProgress[] = [];
  let unreadable = 0;
  for (const form of save.changeForms) {
    if (form.type !== CHANGE_FORM_TYPE.quest) continue;
    const has = (bit: number) => ((form.flags >>> bit) & 1) === 1;
    if (!has(QUEST_CHANGE.objectives)) continue;
    try {
      const reader = new ByteReader(form.readData());
      if (has(QUEST_CHANGE.formFlags)) reader.skip(6);
      const questFlags = has(QUEST_CHANGE.questFlags) ? reader.u16() : 0;
      if (has(QUEST_CHANGE.scriptDelay)) reader.skip(4);
      if (has(QUEST_CHANGE.stages)) reader.skip(reader.vsval() * 3);

      const objectives: QuestProgress["objectives"] = [];
      for (let count = reader.vsval(); count > 0; count--) {
        const index = reader.u32();
        const state = reader.u32();
        const name = OBJECTIVE_STATES[state];
        if (name === undefined) throw new FormatError(`unknown objective state ${state}`);
        if (SHOWN_OBJECTIVE_STATES.has(state)) objectives.push({ index, state: name });
      }
      if (has(QUEST_CHANGE.runData)) skipRunData(reader);
      const aliasFormIds = has(QUEST_CHANGE.instances) ? readTextAliases(reader, save) : new Map<number, number>();
      if (objectives.length === 0) continue;

      const isSet = (flag: number) => (questFlags & flag) !== 0;
      const status = isSet(QUEST_FLAG.failed) ? "failed" : isSet(QUEST_FLAG.completed) ? "completed" : "active";
      quests.push({
        formId: form.formId,
        status,
        tracked: status === "active" && isSet(QUEST_FLAG.tracked),
        objectives,
        aliasFormIds,
      });
    } catch (error) {
      if (!(error instanceof FormatError)) throw error;
      unreadable++;
    }
  }
  return { quests, unreadable };
}
