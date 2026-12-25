import { describe, expect, it } from "vitest";
import { getTestGameData } from "@/test/helpers";

const perks = Object.values(getTestGameData().perkById);

describe("perk effects match their descriptions", () => {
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

  it("does not credit throwing knife damage to other weapons", () => {
    const sharpThrow = perks.find((perk) => perk.id === "marksman-sharp-throw");
    expect(sharpThrow?.description).toContain("more damage with throwing knives");
    expect(sharpThrow?.effects ?? []).toEqual([]);
  });
});
