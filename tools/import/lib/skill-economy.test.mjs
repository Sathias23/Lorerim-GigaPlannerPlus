import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applySkillEconomy } from "../importers/mechanics.mjs";
import { parseIniValues, parseStartingSkillsProperties, readSkillEconomy } from "./skill-economy.mjs";

assert.deepEqual(
  parseIniValues("\uFEFF[General]\r\n; comment = 1\r\n# other = 2\r\niPoints = 7\r\nsEmpty=\r\n"),
  { ipoints: "7", sempty: "" },
);

const actorValues = { propertyName: "ActorValues", arrayString: [{ value: "Lockpicking" }, { value: "OneHanded" }, { value: "Unknown" }] };
const limits = [
  { propertyName: "iMaxMajors", value: 2 },
  { propertyName: "iMaxMinors", value: 4 },
  { propertyName: "iMajorValue", value: 12 },
  { propertyName: "iMinorValue", value: 8 },
];
assert.deepEqual(
  parseStartingSkillsProperties([
    ...limits,
    actorValues,
    { propertyName: "WoodElfRaceBonuses", arrayInt: [10, 5, 1] },
    { propertyName: "NordRaceBonuses", arrayInt: [10] },
  ]),
  {
    maxMajors: 2,
    maxMinors: 4,
    majorBonus: 12,
    minorBonus: 8,
    raceSkills: { bosmer: { wayfarer: 10, "one-handed": 5 } },
  },
  "unknown skills and arrays that don't line up with the skill list are ignored",
);
assert.equal(parseStartingSkillsProperties(limits.slice(1)), null);

const installDir = mkdtempSync(join(tmpdir(), "skill-economy-"));
function writeModFile(modName, relativePath, text) {
  const path = join(installDir, "mods", modName, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
writeModFile("Leveling", "MCM/Config/StaticSkillLeveling/settings.ini", "iSkillPointsPerLevel=5\niSkillPointsCap=0\n");
writeModFile("Settings", "MCM/Settings/StaticSkillLeveling.ini", "iSkillPointsPerLevel=9\n");
writeModFile("Settings", "SKSE/Plugins/Experience.ini", "iMaxPlayerLevel=77\n");
writeModFile("Leveling", "SKSE/Plugins/Experience.ini", "iMaxPlayerLevel=1\n");

assert.deepEqual(
  await readSkillEconomy({ installDir, enabledMods: ["Settings", "Leveling"], plugins: [] }),
  {
    leveling: { iskillpointsperlevel: "9", iskillpointscap: "0" },
    experience: { imaxplayerlevel: "77" },
    startingSkills: null,
  },
);

const existing = {
  leveling: {
    baseLevel: 1,
    standardMaxPlayerLevel: 50,
    skillPointsPerLevel: 3,
    maxSkillAbovePlayerLevel: 20,
    skillLevelIncreasesPerPlayerLevel: 2,
    skillLevelCosts: [
      { minLevel: 1, maxLevel: 25, cost: 1 },
      { minLevel: 26, maxLevel: 50, cost: 1 },
      { minLevel: 51, maxLevel: 75, cost: 1 },
      { minLevel: 76, maxLevel: 100, cost: 1 },
    ],
  },
  majorSkillBonus: 1,
  minorSkillBonus: 1,
  derivedStats: ["untouched"],
};
const economy = {
  leveling: {
    iskillpointsperlevel: "9",
    sskillcostprogression: ";",
    imaxlevelsperskillperplayerlevel: "4",
    iskillpointcost0: "2",
    iskillpointcost25: "3",
    iskillpointcost50: "4",
    iskillpointcost75: "5",
  },
  experience: { imaxplayerlevel: "77", fskillcapbase: "60", fskillcapmult: "1", buseracialcaps: "false" },
  startingSkills: { majorBonus: 12, minorBonus: 8 },
};

const applied = applySkillEconomy(existing, economy);
assert.deepEqual(applied.warnings, []);
assert.deepEqual(applied.mechanics, {
  leveling: {
    baseLevel: 1,
    standardMaxPlayerLevel: 77,
    skillPointsPerLevel: 9,
    maxSkillAbovePlayerLevel: 60,
    skillLevelIncreasesPerPlayerLevel: 4,
    skillLevelCosts: [
      { minLevel: 1, maxLevel: 25, cost: 2 },
      { minLevel: 26, maxLevel: 50, cost: 3 },
      { minLevel: 51, maxLevel: 75, cost: 4 },
      { minLevel: 76, maxLevel: 100, cost: 5 },
    ],
  },
  majorSkillBonus: 12,
  minorSkillBonus: 8,
  derivedStats: ["untouched"],
});
assert.equal(existing.leveling.skillPointsPerLevel, 3, "the input is not mutated");

const missing = applySkillEconomy(existing, null);
assert.deepEqual(missing.mechanics, existing);
assert.equal(missing.warnings.length, 3);

const unsupported = applySkillEconomy(existing, {
  ...economy,
  leveling: {
    ...economy.leveling,
    fskillpointslevelmultiplier: "0.5",
    iskillpointscap: "40",
    sskillcostprogression: "1;2;3",
  },
  experience: { ...economy.experience, fskillcapmult: "2", buseracialcaps: "true" },
});
assert.equal(unsupported.warnings.length, 5);
assert.equal(unsupported.mechanics.leveling.maxSkillAbovePlayerLevel, 20);

console.log("skill-economy.test.mjs: ok");
