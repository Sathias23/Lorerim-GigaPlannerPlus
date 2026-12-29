import { describe, expect, it } from "vitest";
import { getTestGameData } from "@/test/helpers";
import {
  buildPerkPlaces,
  inferStartingSkills,
  matchBirthsign,
  matchDeity,
  matchPerks,
  matchRace,
  matchTraits,
  normalizeName,
} from "./plannerMatch";
import type { GameRecord } from "./pluginRecords";

const game = getTestGameData();
const NONE = "none";

const ability = (editorId: string, name: string): GameRecord => ({
  type: "SPEL",
  editorId,
  name,
  spellKind: "ability",
});
const perk = (editorId: string, name: string, nextRank?: string): GameRecord => ({
  type: "PERK",
  editorId,
  name,
  ...(nextRank && { nextRank }),
});

describe("matchRace", () => {
  it("knows every planner race by the game's own name", () => {
    const editorIds: Record<string, string> = {
      altmer: "HighElfRace",
      bosmer: "WoodElfRace",
      dunmer: "DarkElfRace",
      orsimer: "OrcRace",
    };
    for (const race of game.races.filter((entry) => entry.id !== NONE)) {
      const editorId = editorIds[race.id] ?? `${race.name}Race`;
      expect(matchRace(game, editorId)).toEqual({ raceId: race.id, vampire: false });
      expect(matchRace(game, `${editorId}Vampire`)).toEqual({ raceId: race.id, vampire: true });
    }
  });

  it("gives no race for a beast form", () => {
    expect(matchRace(game, "WerewolfBeastRace").raceId).toBeNull();
  });
});

describe("matchBirthsign", () => {
  it("finds every birthsign by its ability", () => {
    for (const sign of game.birthsigns.filter((entry) => entry.id !== NONE)) {
      const editorId = `REQ_Ability_Birthsign_${sign.name.replace(/^The /, "")}`;
      const found = matchBirthsign(game, [ability("Other", "Other"), ability(editorId, "Sign")]);
      expect(found, sign.name).toBe(sign.id);
    }
  });

  it("gives null without one", () => {
    expect(matchBirthsign(game, [ability("REQ_Ability_Birthsign_Nobody", "Sign")])).toBeNull();
  });
});

describe("matchTraits", () => {
  it("matches traits by name, and only trait abilities", () => {
    const [first, second, third] = game.traits;
    const found = matchTraits(game, [
      ability("Traits_OneAb", first!.name),
      ability("LoreTraits_TwoAb", second!.name.toUpperCase()),
      ability("SomethingElse", third!.name),
    ]);

    expect(found).toEqual([first!.id, second!.id]);
  });
});

describe("matchDeity", () => {
  const [mainDeity, otherDeity] = game.deities.filter((entry) => entry.id !== NONE);

  it("prefers the faith script's name over blessings", () => {
    const abilities = [ability("A", `Follower of ${otherDeity!.name}`)];

    expect(matchDeity(game, mainDeity!.name, abilities)).toEqual({ deityId: mainDeity!.id, devotee: false });
    expect(matchDeity(game, null, abilities)).toEqual({ deityId: otherDeity!.id, devotee: false });
  });

  it("sees a devotee's blessing", () => {
    const abilities = [
      ability("A", `Follower of ${mainDeity!.name}`),
      ability("B", `Devotee of ${mainDeity!.name}`),
    ];

    expect(matchDeity(game, null, abilities)).toEqual({ deityId: mainDeity!.id, devotee: true });
  });

  it("gives none for the faithless", () => {
    expect(matchDeity(game, null, [])).toEqual({ deityId: null, devotee: false });
  });
});

describe("inferStartingSkills", () => {
  const race = game.races.find((entry) => entry.id !== NONE)!;
  const { majorSkillBonus, minorSkillBonus } = game.mechanics;
  const skills = game.skills.filter((skill) => skill.majorEligible && skill.minorEligible).map((skill) => skill.id);
  const { majorSkills, minorSkills } = game.manifest.limits;
  const major = skills.slice(0, majorSkills);
  const minor = skills.slice(majorSkills, majorSkills + minorSkills);
  const levels = Object.fromEntries(
    skills.map((id) => {
      const bonus = major.includes(id) ? majorSkillBonus : minor.includes(id) ? minorSkillBonus : 0;
      return [id, (race.startingSkills[id] ?? 0) + bonus];
    }),
  );

  it("tells major and minor skills by how far they stand above the race's own", () => {
    expect(inferStartingSkills(game, race.id, levels)).toEqual({ major, minor });
  });

  it("allows for a level from a skill book", () => {
    const withBook = { ...levels, [minor[0]!]: levels[minor[0]!]! + 1, [skills.at(-1)!]: levels[skills.at(-1)!]! + 1 };

    expect(inferStartingSkills(game, race.id, withBook)).toEqual({ major, minor });
  });

  it("gives up rather than guess when the counts are off", () => {
    expect(inferStartingSkills(game, race.id, { ...levels, [major[0]!]: 0 })).toBeNull();
    expect(inferStartingSkills(game, race.id, { ...levels, [skills.at(-1)!]: 99 })).toBeNull();
    expect(inferStartingSkills(game, null, levels)).toBeNull();
  });
});

describe("matchPerks", () => {
  const conjuration = game.perkTrees.conjuration!.perks;
  const groups = new Map<string, typeof conjuration>();
  for (const entry of conjuration) groups.set(entry.name, [...(groups.get(entry.name) ?? []), entry]);
  const ranked = [...groups.values()].find((ranks) => ranks.length > 1)!;
  const single = [...groups.values()].find((ranks) => ranks.length === 1)!;

  const match = (records: Record<string, GameRecord>, taken: string[], destiny: string[] = []) => {
    const index = new Map(Object.entries(records));
    return matchPerks(game, index, buildPerkPlaces(index, destiny), taken);
  };
  const tree = (treePerks: string[]): GameRecord => ({ type: "AVIF", editorId: "AVConjuration", name: "", treePerks });

  it("lists every rank up to the one taken", () => {
    const records = {
      tree: tree(["r1", "one"]),
      r1: perk("Rank1", ranked[0]!.name, "r2"),
      r2: perk("Rank2", ranked[1]!.name),
      one: perk("One", single[0]!.name),
    };

    expect(match(records, ["r2"]).perkIds).toEqual([ranked[0]!.id, ranked[1]!.id]);
    expect(match(records, ["r1", "one"]).perkIds).toEqual([ranked[0]!.id, single[0]!.id]);
  });

  it("leaves out helper perks and reports tree perks the planner lacks", () => {
    const records = {
      tree: tree(["new"]),
      new: perk("New", "Not In The Planner"),
      helper: perk("Helper", single[0]!.name),
    };

    expect(match(records, ["new", "helper"])).toEqual({
      perkIds: [],
      unmatched: [{ name: "Not In The Planner", skill: "conjuration" }],
    });
  });

  it("uses the tree to tell perks of one name apart", () => {
    const byName = new Map<string, Array<{ id: string; skillId: string }>>();
    for (const [skillId, { perks }] of Object.entries(game.perkTrees)) {
      for (const entry of perks) {
        const key = normalizeName(entry.name);
        byName.set(key, [...(byName.get(key) ?? []), { id: entry.id, skillId }]);
      }
    }
    const shared = [...byName.values()].find(
      (list) => new Set(list.map((entry) => entry.skillId)).size === 2 && list.some((entry) => entry.skillId === "destiny"),
    )!;
    const inDestiny = shared.find((entry) => entry.skillId === "destiny")!;
    const { name } = game.perkById[inDestiny.id]!;

    expect(match({ key: perk("Any", name) }, ["key"], ["key"]).perkIds).toEqual([inDestiny.id]);
  });

  it("trusts a Destiny perk's editor id over its in-game name", () => {
    const [first, second] = game.perkTrees.destiny!.perks;
    const mislabelled = perk(`DAR_Perk02${second!.name.replace(/[^A-Za-z]/g, "")}`, first!.name);

    expect(match({ key: mislabelled }, ["key"], ["key"]).perkIds).toEqual([second!.id]);
  });
});
