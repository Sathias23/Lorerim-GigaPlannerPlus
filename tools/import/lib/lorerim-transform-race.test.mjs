import assert from "node:assert/strict";
import { mergeRaceBonuses } from "../importers/races.mjs";
import { buildRaceEffectsFromRaces } from "./lorerim-transform.mjs";

const raceEffects = buildRaceEffectsFromRaces([
  { id: "none", bonuses: ["Ignored: should not appear"] },
  {
    id: "bosmer",
    bonuses: [
      "Eye of the Hunt: The Bosmer are naturally skilled in marksmanship, and can aim their bows more precisely. Armor penetration with ranged weapons is increased by 5.",
    ],
  },
]);

assert.equal(raceEffects.none, undefined);
assert.ok(Array.isArray(raceEffects.bosmer));
assert.ok(raceEffects.bosmer.length > 0);
assert.equal(raceEffects.bosmer[0].type, "derivedStat");

const resistance = "You take 10% more damage from fire, frost and shock.";
assert.deepEqual(
  mergeRaceBonuses(
    [`Resistance to Elements: ${resistance}`],
    [`Weakness to Elements: ${resistance}`, "Night Eye: See in the dark."],
  ),
  [`Resistance to Elements: ${resistance}`, "Night Eye: See in the dark."],
  "a renamed ability replaces the old entry; planner-only bonuses stay",
);
assert.deepEqual(
  mergeRaceBonuses(["Claws: New text."], ["Claws: Old text."]),
  ["Claws: New text."],
);
assert.deepEqual(mergeRaceBonuses([], ["Claws: Old text."]), ["Claws: Old text."]);

console.log("lorerim-transform-race.test.mjs: ok");
