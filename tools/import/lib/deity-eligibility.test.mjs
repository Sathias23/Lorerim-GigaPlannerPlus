import assert from "node:assert/strict";
import {
  collectWorshipAltarKeys,
  indexPlannerDeities,
  mergeEligibility,
  deityNameFromAltarKey,
  normalizeAltarKey,
  parseWorshipFailMessage,
  buildCanFollowFromInstall,
} from "./deity-eligibility.mjs";

assert.deepEqual(parseWorshipFailMessage(""), { kind: "none", races: [], requirement: "None" });

assert.deepEqual(parseWorshipFailMessage("Azura does not accept those who have not served her."), {
  kind: "served",
  races: [],
  requirement: "Must have served this deity",
});

assert.deepEqual(
  parseWorshipFailMessage("Auriel only accepts those of High Elven, Wood Elven or Breton blood."),
  {
    kind: "race",
    races: ["Altmer", "Bosmer", "Breton"],
    requirement: "Race restricted",
  },
);

assert.deepEqual(
  parseWorshipFailMessage("The animal gods do not accept those who are not of Nord or Breton blood."),
  { kind: "race", races: ["Nord", "Breton"], requirement: "Race restricted" },
);

assert.deepEqual(
  parseWorshipFailMessage("Akatosh does not accept those who are not of Human blood."),
  { kind: "human", races: [], requirement: "Human blood" },
);

const azuraFollow = buildCanFollowFromInstall({
  deityId: "azura",
  deityName: "Azura",
  altarKey: "Daedra_Azura",
  failMessages: ["Azura does not accept those who have not served her."],
  deityMeta: { favoredRaces: ["Dunmer", "Khajiit"] },
  startingRaces: ["Dunmer", "Khajiit"],
  questByEdid: new Map([["DA01", "The Black Star"]]),
});
assert.match(azuraFollow.race, /Dunmer/);
assert.match(azuraFollow.race, /Khajiit/);
assert.match(azuraFollow.race, /Anyone who has completed "The Dark Star"/);

const akatoshFollow = buildCanFollowFromInstall({
  deityId: "akatosh",
  deityName: "Akatosh",
  altarKey: "Divine_Akatosh",
  failMessages: ["Akatosh does not accept those who are not of Human blood."],
  deityMeta: null,
  startingRaces: ["Breton", "Imperial", "Khajiit", "Nord"],
  questByEdid: new Map(),
});
assert.equal(akatoshFollow.race, "All");
assert.equal(akatoshFollow.requirement, "None");

const nocturnalFollow = buildCanFollowFromInstall({
  deityId: "nocturnal",
  deityName: "Nocturnal",
  altarKey: "Daedra_Nocturnal",
  failMessages: ["Nocturnal does not accept those who have not served her."],
  deityMeta: null,
  startingRaces: ["Dunmer"],
  questByEdid: new Map([
    ["TG09", "Darkness Returns"],
    ["DA13", "The Only Cure"],
  ]),
});
assert.match(nocturnalFollow.race, /Darkness Returns/);
assert.doesNotMatch(nocturnalFollow.race, /The Only Cure/);

const peryiteFollow = buildCanFollowFromInstall({
  deityId: "peryite",
  deityName: "Peryite",
  altarKey: "Daedra_Peryite",
  failMessages: ["Peryite does not accept those who have not served him."],
  deityMeta: null,
  startingRaces: [],
  questByEdid: new Map([
    ["TG09", "Darkness Returns"],
    ["DA13", "The Only Cure"],
  ]),
});
assert.match(peryiteFollow.race, /The Only Cure/);
assert.doesNotMatch(peryiteFollow.race, /Darkness Returns/);

assert.equal(normalizeAltarKey("Tribunal_Almalexia_BuffOnly"), "Tribunal_Almalexia");
assert.equal(deityNameFromAltarKey("Tribunal_Almalexia"), "Almalexia");
assert.equal(deityNameFromAltarKey("Tribunal_SothaSil"), "Sotha Sil");
assert.equal(deityNameFromAltarKey("Tribunal_Vivec"), "Vivec");

const worshipKeys = collectWorshipAltarKeys([
  { edid: "WSN_WorshipRequest_Message_Tribunal_Almalexia", description: "" },
  { edid: "WSN_WorshipRequest_Message_Tribunal_Almalexia_Fail", description: "" },
  { edid: "WSN_WorshipRequest_Message_Daedra_Azura", description: "" },
]);
assert.deepEqual([...worshipKeys].sort(), ["Daedra_Azura", "Tribunal_Almalexia"]);

const plannerDeities = indexPlannerDeities([
  { id: "none", name: "None" },
  {
    id: "almalexia",
    name: "Almalexia",
    race: 'Dunmer / Anyone who has completed "Ghosts of the Tribunal"',
    starting: "Dunmer",
    shrineLocations: ["Raven Rock Temple"],
  },
  { id: "julianos", name: "Julianos", race: "All", starting: "Imperial" },
  { id: "the-old-ways", name: "the Old Ways", race: "Breton / Nord" },
]);
assert.deepEqual([...plannerDeities.keys()], ["almalexia", "julianos", "old-ways"]);
assert.deepEqual(plannerDeities.get("almalexia").shrineLocations, ["Raven Rock Temple"]);
assert.deepEqual(plannerDeities.get("julianos").shrineLocations, []);

// The plugins only say "have not served", so the planner's race rule is kept.
const almalexia = mergeEligibility(
  {
    starting: "",
    race: "All",
    requirement: "Must have served this deity",
    failMessages: ["Almalexia does not accept those who have not served her."],
  },
  plannerDeities.get("almalexia"),
);
assert.equal(almalexia.race, 'Dunmer / Anyone who has completed "Ghosts of the Tribunal"');
assert.equal(almalexia.requirement, "Must have served this deity");
assert.equal(almalexia.starting, "Dunmer");

// What the plugins do say wins over the planner's entry.
const julianos = mergeEligibility(
  { starting: "Breton", race: "All", requirement: "None", failMessages: [] },
  plannerDeities.get("julianos"),
);
assert.deepEqual(julianos, { starting: "Breton", race: "All", requirement: "None" });

console.log("deity-eligibility tests passed");
