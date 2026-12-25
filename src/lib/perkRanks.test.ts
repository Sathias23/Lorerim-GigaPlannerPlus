import { describe, expect, it } from "vitest";
import type { Effect, GameData } from "@/data/schemas";
import { computeBuild } from "@/engine/buildEngine";
import { getRankedPerkEffects } from "@/lib/perkRanks";
import { createTestBuildState, getTestGameData } from "@/test/helpers";

const game = getTestGameData();

function percent(stat: string, value: number): Effect {
  return { type: "derivedStat", stat, value, isPercent: true };
}

/** The real game data with the given perks' effects replaced or added. */
function gameWithEffects(effectsById: Record<string, Effect[]>): GameData {
  const template = game.perkById["one-handed-weapon-mastery"]!;
  const perks = Object.entries(effectsById).map(([id, effects]) => [
    id,
    { ...template, id, effects },
  ]);
  return { ...game, perkById: { ...game.perkById, ...Object.fromEntries(perks) } };
}

describe("getRankedPerkEffects", () => {
  const ranked = gameWithEffects({
    focus: [percent("meleeDamage", 20), percent("dodgeChance", 5)],
    "focus-r2": [percent("meleeDamage", 40)],
    "focus-r3": [percent("meleeDamage", 60)],
    other: [percent("meleeDamage", 7)],
    "lonely-r2": [percent("meleeDamage", 9)],
  });

  const effectsOf = (from: GameData, id: string, selected: string[]) =>
    getRankedPerkEffects(from, from.perkById[id]!, selected);

  it("counts a stat only at the highest selected rank, whatever the selection order", () => {
    const selected = ["focus-r2", "focus-r3", "focus"];
    expect(effectsOf(ranked, "focus-r3", selected)).toEqual([percent("meleeDamage", 60)]);
    expect(effectsOf(ranked, "focus-r2", selected)).toEqual([]);
  });

  it("counts a lower rank in full until a higher one is selected", () => {
    expect(effectsOf(ranked, "focus", ["focus"])).toHaveLength(2);
    expect(effectsOf(ranked, "focus", ["focus", "focus-r3"])).toEqual([percent("dodgeChance", 5)]);
  });

  it("does not merge separate perks, or an -r2 id that has no first rank", () => {
    const selected = ["focus", "other", "lonely-r2"];
    expect(effectsOf(ranked, "other", selected)).toEqual([percent("meleeDamage", 7)]);
    expect(effectsOf(ranked, "lonely-r2", selected)).toEqual([percent("meleeDamage", 9)]);
  });

  it("keeps flat and percent bonuses to the same stat apart", () => {
    const flat: Effect = { type: "derivedStat", stat: "armorRating", value: 50, isPercent: false };
    const mixed = gameWithEffects({ guard: [flat], "guard-r2": [percent("armorRating", 10)] });
    expect(effectsOf(mixed, "guard", ["guard", "guard-r2"])).toEqual([flat]);
  });
});

describe("multi-rank perks in the game data", () => {
  const stacks = Object.keys(game.perkById)
    .filter((id) => game.perkById[`${id}-r2`])
    .map((id) => {
      const ids = [id];
      while (game.perkById[`${id}-r${ids.length + 1}`]) ids.push(`${id}-r${ids.length + 1}`);
      return ids;
    });

  function bonuses(selectedPerkIds: string[]) {
    const { appliedBonuses } = computeBuild(game, createTestBuildState({ selectedPerkIds }));
    return new Map(appliedBonuses.map((bonus) => [bonus.id, bonus.value]));
  }

  it("adds nothing for lower ranks when the highest rank grants the same stats", () => {
    expect(stacks.length).toBeGreaterThan(0);
    for (const ids of stacks) {
      const all = bonuses(ids);
      for (const [stat, value] of bonuses(ids.slice(-1))) {
        expect(all.get(stat), `${ids[0]} ${stat}`).toBe(value);
      }
    }
  });

  it("still applies both ranks of Unarmored, which grant different things", () => {
    const dodge = bonuses(["evasion-unarmored"]).get("dodgeChance");
    expect(dodge).toBeGreaterThan(0);
    expect(bonuses(["evasion-unarmored", "evasion-unarmored-r2"]).get("dodgeChance")).toBe(dodge);
  });
});
