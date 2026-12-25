import { describe, expect, it } from "vitest";
import { getTestGameData } from "@/test/helpers";

const game = getTestGameData();
const perks = Object.values(game.perkById);

describe("effects match their descriptions", () => {
  it("grants the critical hit chance the description states", () => {
    const checked = perks.flatMap((perk) => {
      const stated = perk.description?.match(/(\d+)% critical hit chance/i);
      const effect = perk.effects?.find(
        (entry) => entry.type === "derivedStat" && entry.stat === "criticalHitChance",
      );
      return stated && effect && "value" in effect
        ? [{ id: perk.id, stated: Number(stated[1]), granted: effect.value }]
        : [];
    });

    expect(checked.length).toBeGreaterThan(0);
    expect(checked.filter((entry) => entry.granted !== entry.stated)).toEqual([]);
  });

  it("grants the flat armor rating Sound Body states", () => {
    for (const id of ["finesse-sound-body", "finesse-sound-body-r2"]) {
      const perk = perks.find((entry) => entry.id === id);
      const stated = Number(perk?.description?.match(/gain (\d+) armor rating/)?.[1]);
      expect(perk?.effects).toContainEqual(
        expect.objectContaining({ stat: "armorRating", value: stated }),
      );
    }
  });

  it.each([
    ["soul-reaver", "meleeDamage", /weapon damage is reduced by (\d+)%/i, -1],
    ["soul-reaver", "rangedDamage", /weapon damage is reduced by (\d+)%/i, -1],
    ["block-shield-s-best-friend", "meleeDamage", /(\d+)% more bash damage/, 1],
    ["destiny-19", "staminaRegen", /regenerate stamina (\d+)% faster/, 1],
  ])("%s grants the %s its description states", (id, stat, pattern, sign) => {
    const trait = game.traits.find((entry) => entry.id === id);
    const entry = trait ?? perks.find((perk) => perk.id === id);
    const stated = Number((trait?.bonus ?? entry?.description)?.match(pattern)?.[1]);
    expect(entry?.effects).toContainEqual(
      expect.objectContaining({ stat, value: sign * stated }),
    );
  });

  it("does not credit throwing knife damage to other weapons", () => {
    const sharpThrow = perks.find((perk) => perk.id === "marksman-sharp-throw");
    expect(sharpThrow?.description).toContain("more damage with throwing knives");
    expect(sharpThrow?.effects ?? []).toEqual([]);
  });
});
