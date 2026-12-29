import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeBuild } from "@/engine/buildCodec";
import { getTestAppData } from "@/test/helpers";
import { SKILL_ACTOR_VALUES } from "../saves/playerForm";
import {
  ByteWriter,
  buildPlayerForm,
  buildPlugin,
  buildSave,
  buildScriptData,
  createdRef,
  skyrimRef,
  textField,
  u32Field,
  writeInstall,
  type TestPlayer,
  type TestRecord,
  type TestSave,
  type TestScript,
} from "../saves/testFixtures";
import { connectTestClient, type TestClient } from "../testClient";
import type { ListSavesOutput } from "./listSaves";
import type { ReadSaveOutput } from "./readSave";

const appData = getTestAppData();
const { game } = appData;
const { baseLevel, skillLevelIncreasesPerPlayerLevel, skillPointsPerLevel, skillLevelCosts } = game.mechanics.leveling;

const race = game.races.find((entry) => entry.id === "breton")!;
const birthsign = game.birthsigns.find((entry) => entry.id !== "none")!;
const deity = game.deities.find((entry) => entry.id !== "none")!;
const trait = game.traits[0]!;
const treePerk = game.perkTrees.conjuration!.perks.find(
  (perk) => perk.prerequisites.length === 0 && perk.skillReq <= (race.startingSkills.conjuration ?? 0),
)!;
const major = ["one-handed", "heavy-armor", "conjuration"].slice(0, game.manifest.limits.majorSkills);
const minor = ["smithing", "alchemy", "restoration"].slice(0, game.manifest.limits.minorSkills);

const FORM = {
  lockpick: 0xa, gold: 0xf, sword: 0x100, potion: 0x101, note: 0x102, arrow: 0x103,
  birthsign: 0x200, trait: 0x201, deity: 0x202, spell: 0x203, disease: 0x204, startingPower: 0x205,
  perk: 0x300, unknownPerk: 0x301, helperPerk: 0x302, tree: 0x310,
  quest: 0x400, place: 0x401, effect: 0x500,
} as const;
const BREWED = 0x800;
const STARTING_LOCKPICKS = 10;

const named = (type: string, formId: number, editorId: string, name: string, ...fields: TestRecord["fields"]) => ({
  type,
  formId,
  fields: [textField("EDID", editorId), textField("FULL", name), ...fields],
});
const spell = (formId: number, editorId: string, name: string, kind: number) =>
  named("SPEL", formId, editorId, name, u32Field("SPIT", 0, 0, kind));

const plugin = buildPlugin([
  named("MISC", FORM.lockpick, "Lockpick", "Lockpick"),
  named("MISC", FORM.gold, "Gold001", "Septim"),
  named("WEAP", FORM.sword, "Sword", "Iron Sword"),
  named("ALCH", FORM.potion, "Potion", "Potion of Healing"),
  named("BOOK", FORM.note, "Note", "Bounty at <Alias=Place>"),
  named("AMMO", FORM.arrow, "Arrow", "Iron Arrow"),
  spell(FORM.birthsign, `REQ_Ability_Birthsign_${birthsign.name}`, "Sign", 4),
  spell(FORM.trait, "Traits_TestAb", trait.name, 4),
  spell(FORM.deity, "Boon", `Follower of ${deity.name}`, 4),
  spell(FORM.spell, "Wolf", "Conjure Wolf", 0),
  spell(FORM.disease, "Rot", "Brain Rot", 1),
  spell(FORM.startingPower, "Power", "Examine", 3),
  named("PERK", FORM.perk, "REQ_Perk", treePerk.name),
  named("PERK", FORM.unknownPerk, "REQ_New", "Brand New Perk"),
  named("PERK", FORM.helperPerk, "Helper", "Script Helper"),
  named("AVIF", FORM.tree, "AVConjuration", "Conjuration", u32Field("PNAM", FORM.perk), u32Field("PNAM", FORM.unknownPerk)),
  named(
    "QUST", FORM.quest, "Bounty", "Bounty",
    ["QOBJ", new ByteWriter().u16(10).build()], textField("NNAM", "Go to <Alias=Place> by <Global.Day=Deadline>"),
    ["QOBJ", new ByteWriter().u16(20).build()], textField("NNAM", "Tell <Alias=Jarl>"),
    u32Field("ALST", 4), textField("ALID", "Place"),
  ),
  named("LCTN", FORM.place, "Camp", "Bandit Camp"),
  named("MGEF", FORM.effect, "Heal", "Restore Health"),
  named(
    "NPC_", 0x7, "Player", "Prisoner",
    u32Field("CNTO", FORM.lockpick, STARTING_LOCKPICKS), u32Field("CNTO", FORM.gold, 140), u32Field("CNTO", FORM.arrow, 23),
    u32Field("SPLO", FORM.startingPower),
  ),
]);

/** Base values of a character with the test's major and minor skills, plus gains by skill id. */
function actorValues(gains: Record<string, number> = {}, attributes = race.startingAttributes): Record<number, number> {
  const values: Record<number, number> = { 24: attributes.health, 25: attributes.magicka, 26: attributes.stamina, 140: 1 };
  for (const [index, skillId] of Object.entries(SKILL_ACTOR_VALUES)) {
    const { majorSkillBonus, minorSkillBonus } = game.mechanics;
    const bonus = major.includes(skillId) ? majorSkillBonus : minor.includes(skillId) ? minorSkillBonus : 0;
    values[Number(index)] = (race.startingSkills[skillId] ?? 0) + bonus + (gains[skillId] ?? 0);
  }
  return values;
}

const WORN = new ByteWriter().u8(22).build();
const TEMPERED = new ByteWriter().u8(37).f32(1.25).build();
const RENAMED = new ByteWriter().u8(153).ref(0).ref(0).i32(-2).wstring("Dawnbreaker II").build();

const abilities = [FORM.birthsign, FORM.trait, FORM.deity].map(skyrimRef);

const levelledPlayer: TestPlayer = {
  items: [
    { ref: skyrimRef(FORM.gold), change: 168 },
    { ref: skyrimRef(FORM.lockpick), change: 5 },
    { ref: skyrimRef(FORM.sword), change: 1, extras: [WORN, TEMPERED, RENAMED] },
    { ref: skyrimRef(FORM.potion), change: 70 },
    { ref: skyrimRef(FORM.note), change: 1 },
    { ref: createdRef(BREWED), change: 2 },
  ],
  values: actorValues(
    { conjuration: skillLevelIncreasesPerPlayerLevel },
    { ...race.startingAttributes, health: race.startingAttributes.health + 5 },
  ),
  spells: [...abilities, skyrimRef(FORM.spell), skyrimRef(FORM.disease)],
  perks: [FORM.helperPerk, FORM.perk].map(skyrimRef),
  grantedPerks: [skyrimRef(FORM.helperPerk)],
};

/** Two shown objectives, the run data, and the current run (2) stored before an older one that named something else. */
const questForm = {
  ref: skyrimRef(FORM.quest),
  flags: (1 << 1) | (1 << 27) | (1 << 28) | (1 << 29) | (1 << 31),
  type: 8,
  data: new ByteWriter()
    .u16(1 | (1 << 11))
    .vsval(1).u16(5).u8(1)
    .vsval(3).u32(10).u32(3).u32(20).u32(1).u32(30).u32(0)
    .u8(0).u32(1).u32(4).u8(0).ref(skyrimRef(FORM.place)).u32(1).u32(4).ref(0)
    .u8(1).zeros(8).u32(2).u32(3).u32(9).u32(4).ref(0)
    .u32(2)
    .vsval(2)
    .u32(2).vsval(1).u32(4).ref(skyrimRef(FORM.place)).vsval(1).ref(0).f32(1).zeros(3)
    .u32(1).vsval(1).u32(4).ref(skyrimRef(FORM.note)).vsval(0).zeros(3)
    .build(),
};
const doneQuestForm = {
  ref: skyrimRef(FORM.quest),
  flags: (1 << 1) | (1 << 29),
  type: 8,
  data: new ByteWriter().u16(1 << 1).vsval(1).u32(10).u32(3).build(),
};

const stats = (entries: Record<string, number>) => {
  const writer = new ByteWriter().u32(Object.keys(entries).length);
  return writer.each(Object.entries(entries), ([name, value]) => writer.wstring(name).u8(0).i32(value)).build();
};
const createdObjects = new ByteWriter()
  .vsval(0).vsval(0)
  .vsval(1).ref(createdRef(BREWED)).u32(1).vsval(1).ref(skyrimRef(FORM.effect)).f32(12.5).u32(10).zeros(8)
  .vsval(0)
  .build();

const faithScript = (index: number): TestScript => ({
  name: "WSN_TrackerQuest_Quest",
  variables: { "::WorshipID_var": index, "::WSN_DeityName_var": ["Nobody", deity.name] },
});
const levelingScript = (points: number): TestScript => ({
  name: "StaticSkillLevelingQuestScript",
  variables: {
    "::LevelingSettings_var": [-1, skillLevelIncreasesPerPlayerLevel, points, ...skillLevelCosts.map((tier) => tier.cost), 0],
  },
});

const saveOf = (player: TestPlayer, save: TestSave = {}): Buffer =>
  buildSave({ ...save, changeForms: [buildPlayerForm(player), ...(save.changeForms ?? [])] });

const FIRST = "Save1_AAAAAAAA_0_54_Start_000001_20260101_1_1.ess";
const EARLY = "Save2_AAAAAAAA_0_54_Tamriel_000003_20260102_1_1.ess";
const CURRENT = "Save3_AAAAAAAA_0_54_Tamriel_000103_20260103_2_1.ess";
const RENAMED_SAVE = "My favourite.ess";
const day = (date: number) => Date.UTC(2026, 0, date);

const saves: Record<string, Buffer> = {
  // Before character creation: every skill at the same level, starting items just taken away.
  [FIRST]: saveOf(
    { values: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i + 6, 10])), items: [{ ref: skyrimRef(FORM.lockpick), change: -STARTING_LOCKPICKS }] },
    { savedAt: day(1), level: baseLevel },
  ),
  [EARLY]: saveOf({ values: actorValues(), spells: abilities }, { savedAt: day(2), level: baseLevel }),
  [CURRENT]: saveOf(levelledPlayer, {
    savedAt: day(3),
    level: baseLevel + 1,
    changeForms: [questForm, doneQuestForm],
    globalData: { 0: stats({ "Days Passed": 2, "Skill Books Read": 0 }), 4: createdObjects },
    scriptData: buildScriptData([faithScript(1), levelingScript(skillPointsPerLevel)]),
  }),
  // Renamed, so nothing links it to the character's first saves.
  [RENAMED_SAVE]: saveOf(
    { ...levelledPlayer, perks: [skyrimRef(FORM.perk), skyrimRef(FORM.unknownPerk)] },
    {
      savedAt: Date.UTC(2025, 0, 1),
      level: baseLevel + 1,
      scriptData: buildScriptData([faithScript(-1), levelingScript(skillPointsPerLevel + 1)]),
    },
  ),
  "Beast.ess": saveOf({ values: actorValues() }, { savedAt: Date.UTC(2024, 0, 1), raceEditorId: "WerewolfBeastRace" }),
  "Odd.ess": buildSave({
    savedAt: Date.UTC(2023, 0, 1),
    changeForms: [{ ref: skyrimRef(0x14), flags: (1 << 1) | (1 << 5), type: 1, data: Buffer.alloc(40, 0xff) }],
  }),
  "Damaged.ess": Buffer.from("TESV_SAVEGAME, but the rest is lost"),
  "Save3_AAAAAAAA.skse": Buffer.from("not a save"),
};

describe("save tools", () => {
  let installDir: string;
  let harness: TestClient;
  beforeAll(async () => {
    installDir = writeInstall({ plugins: { "Skyrim.esm": plugin }, saves });
    harness = await connectTestClient(appData, { installDir });
  });
  afterAll(async () => {
    await harness?.close();
    if (installDir) rmSync(installDir, { recursive: true, force: true });
  });

  const read = async (args: Record<string, unknown> = {}): Promise<ReadSaveOutput> => {
    const result = await harness.call("lorerim_read_save", args);
    expect(result.isError, result.text).toBe(false);
    return result.structured as unknown as ReadSaveOutput;
  };
  const readError = async (args: Record<string, unknown>, tool = "lorerim_read_save"): Promise<string> => {
    const result = await harness.call(tool, args);
    expect(result.isError).toBe(true);
    return result.text;
  };

  describe("lorerim_list_saves", () => {
    it("groups saves by character, newest first, and names files it cannot read", async () => {
      const result = await harness.call("lorerim_list_saves", { limit: 2 });
      const output = result.structured as unknown as ListSavesOutput;

      expect(output.profile).toBe("Test");
      expect(output.characters.map((entry) => [entry.characterId, entry.saveCount])).toEqual([
        ["AAAAAAAA", 3], [null, 1], [null, 1], [null, 1],
      ]);
      expect(output.characters[0]).toMatchObject({
        name: "Tester",
        race: { id: race.id, name: race.name },
        level: baseLevel + 1,
        saves: [{ save: CURRENT, location: "Whiterun", savedAt: "2026-01-03T00:00:00.000Z" }, { save: EARLY }],
      });
      expect(output.unreadable.map((entry) => entry.save)).toEqual(["Damaged.ess"]);
    });
  });

  describe("lorerim_read_save", () => {
    it("reads the newest save as planner ids", async () => {
      const { save, character, warnings } = await read();

      expect(save).toBe(CURRENT);
      expect(character).toMatchObject({
        name: "Tester",
        sex: "female",
        level: baseLevel + 1,
        race: { id: race.id },
        birthsign: { id: birthsign.id },
        deity: { id: deity.id },
        devotee: false,
        traits: [{ id: trait.id }],
        supernatural: [],
        attributes: { base: { health: race.startingAttributes.health + 5 }, choices: { health: 1, magicka: 0, stamina: 0 } },
        perks: [{ id: treePerk.id, name: treePerk.name, skill: "conjuration" }],
        unmatchedPerks: [],
        spells: ["Conjure Wolf"],
        powers: ["Examine"],
        diseases: ["Brain Rot"],
      });
      expect(character.skillLevels).toEqual(
        Object.fromEntries(
          Object.entries(SKILL_ACTOR_VALUES)
            .map(([index, id]) => [id, levelledPlayer.values![Number(index)]!] as const)
            .filter(([, level]) => level > 0),
        ),
      );
      expect(warnings).toEqual([]);
    });

    it("takes major and minor skills from the character's first finished save", async () => {
      const { character } = await read();

      expect(character.startingSkillsSource).toBe("early_save");
      expect(character.majorSkills.map((skill) => skill.id).sort()).toEqual([...major].sort());
      expect(character.minorSkills.map((skill) => skill.id).sort()).toEqual([...minor].sort());
    });

    it("describes what the character carries", async () => {
      const { items } = await read();

      expect(items).toEqual([
        { name: "Dawnbreaker II", kind: "weapon", count: 1, equipped: true, quality: 1.25 },
        { name: "Brewed potion", kind: "consumable", count: 2, effects: ["Restore Health 12.5 for 10 s"] },
        { name: "Potion of Healing", kind: "consumable", count: 70 },
        { name: "Bounty at [Place]", kind: "book", count: 1 },
        { name: "Lockpick", kind: "misc", count: STARTING_LOCKPICKS + 5 },
      ]);
    });

    it("adds starting items only when a save shows the game counts them", async () => {
      // The first save shows lockpicks being taken away; nothing shows that for gold or arrows.
      const { gold, items } = await read();

      expect(gold).toBe(168);
      expect(items!.some((item) => item.name === "Iron Arrow")).toBe(false);
      const alone = await read({ save: RENAMED_SAVE });
      expect(alone.items!.find((item) => item.name === "Lockpick")?.count).toBe(5);
    });

    it("fills in what a quest's text names", async () => {
      const { quests } = await read();

      expect(quests).toEqual({
        active: [
          {
            name: "Bounty",
            tracked: true,
            objectives: [
              { text: "Go to Bandit Camp by …", state: "completed" },
              { text: "Tell [Jarl]", state: "active" },
            ],
          },
        ],
        completed: ["Bounty"],
        failed: [],
      });
    });

    it("reports the game's statistics that are not zero", async () => {
      expect((await read()).stats).toEqual({ "Days Passed": 2 });
    });

    it("gives a share code that opens as the saved character", async () => {
      const { planner } = await read();
      const build = decodeBuild(planner.code, game);

      expect(planner).toMatchObject({ legal: true, violations: [], playerLevel: baseLevel + 1 });
      expect(planner.plannerUrl).toContain(encodeURIComponent(planner.code));
      expect(build).toMatchObject({
        raceId: race.id,
        birthsignId: birthsign.id,
        deityId: deity.id,
        traitIds: [trait.id],
        selectedPerkIds: [treePerk.id],
        attributeBonus: { health: 1, magicka: 0, stamina: 0 },
      });
      expect(build.skillLevels.conjuration).toBe(levelledPlayer.values![19]);
      expect(planner.budgets.skillPoints.used).toBeGreaterThan(0);
    });

    it("lists what separates the character from a plan", async () => {
      const { planner, plan: noPlan } = await read();
      expect(noPlan).toBeNull();
      const planned = await harness.call("lorerim_apply_changes", {
        code: planner.code,
        ops: [{ op: "set_player_level", level: baseLevel + 2 }, { op: "remove_perk", id: treePerk.id }],
      });

      const { plan } = await read({ planCode: planned.structured!.code });

      expect(plan?.playerLevel).toBe(baseLevel + 2);
      expect(plan?.differences).toEqual([
        expect.objectContaining({ field: "playerLevel", from: baseLevel + 1, to: baseLevel + 2 }),
        expect.objectContaining({ field: "perks", added: [], removed: [{ id: treePerk.id, name: treePerk.name }] }),
      ]);
      expect((await read({ planCode: planner.code })).plan?.differences).toEqual([]);
    });

    it("says when starting skills are unknown and takes them from the user", async () => {
      const unknown = await read({ save: RENAMED_SAVE });
      expect(unknown.character).toMatchObject({ startingSkillsSource: "unknown", majorSkills: [], minorSkills: [] });
      expect(unknown.warnings.join(" ")).toContain("major and minor skills are unknown");

      const given = await read({ save: RENAMED_SAVE, majorSkills: major, minorSkills: minor });
      expect(given.character.startingSkillsSource).toBe("input");
      expect(given.planner.budgets.skillPoints.used).toBeLessThan(unknown.planner.budgets.skillPoints.used);

      expect(await readError({ majorSkills: major })).toContain("together");
      expect(await readError({ majorSkills: ["one-hand"], minorSkills: minor })).toContain("one-handed");
    });

    it("warns when the planner's data does not fit the game", async () => {
      const { character, warnings } = await read({ save: RENAMED_SAVE });

      expect(character.unmatchedPerks).toEqual([{ name: "Brand New Perk", skill: "conjuration" }]);
      expect(warnings.join(" ")).toContain("unmatchedPerks");
      expect(warnings.join(" ")).toContain("levelling settings differ");
      // The faith script names nobody, so the blessing decides.
      expect(character.deity?.id).toBe(deity.id);
    });

    it("warns about a beast form and a character still being made", async () => {
      const { character, warnings } = await read({ save: "Beast" });

      expect(character.race).toBeNull();
      expect(warnings.join(" ")).toContain("beast");
      expect(warnings.join(" ")).toContain("character creation");
    });

    it("says what it could not find instead of guessing", async () => {
      const { character, gold, items, warnings } = await read({ save: "Odd.ess" });

      expect(character).toMatchObject({ skillLevels: null, attributes: null, perks: [], spells: [] });
      expect([gold, items]).toEqual([null, null]);
      expect(warnings.filter((warning) => /could not be read|was not found/.test(warning))).toHaveLength(3);
    });

    it("explains a save it cannot pick or read", async () => {
      expect(await readError({ save: "Save9" })).toContain("lorerim_list_saves");
      expect(await readError({ save: "Save" })).toContain("3 saves begin with");
      expect(await readError({ save: "Damaged.ess" })).toContain("No save is named");
      expect(await readError({ save: `../saves/${CURRENT}` })).toContain("No save is named");
      expect(await readError({ planCode: "nonsense" })).toContain("planCode");
    });
  });

  it("explains a missing or wrong LoreRim folder", async () => {
    const unset = await connectTestClient(appData);
    try {
      for (const tool of ["lorerim_list_saves", "lorerim_read_save"]) {
        const result = await unset.call(tool, {});
        expect(result.isError).toBe(true);
        expect(result.text).toContain("LORERIM_INSTALL");
        expect((await unset.call(tool, { install: installDir })).isError).toBe(false);
      }
    } finally {
      await unset.close();
    }
    expect(await readError({ install: "/no/such/folder" }, "lorerim_list_saves")).toContain("ModOrganizer.exe");
  });
});
