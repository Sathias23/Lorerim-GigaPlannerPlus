import assert from "node:assert/strict";
import { extractConditionalBonusDetails, parseBonusEffects } from "./parse-bonus-effects.mjs";

// LoreRim 6.0 traits that are new or reworded since 5.0.4.2. The numbers were checked against the
// trait spells and perks in the 6.0.0 plugins. `effects` are bonuses that always apply; `notes` are
// fragments of the situational text the planner must still show.

const pct = (stat, value) => ({ type: "derivedStat", stat, value, isPercent: true });
const flat = (stat, value) => ({ type: "derivedStat", stat, value, isPercent: false });
const attr = (stat, value) => ({ type: "attribute", stat, value });
const flag = (stat) => ({ type: "flag", stat });

const TRAITS = {
  "autodidact": {
    bonus: "When you take a spell mastery perk you can pick ALL the spell books available to you. However, because you're self-taught, your technique is unrefined. All spells cost 25% more to cast, and professional mages look down on your unconventional training, increasing purchase prices at all magic vendors by 35%.",
    effects: [pct("spellCost", 25)],
  },
  "boethiahs-precision": {
    bonus: "Power attacks deal 50% more damage, but cost 100% more stamina.",
    // The planner has no power attack stat; perks count these bonuses as melee damage too.
    effects: [pct("meleeDamage", 50)],
    notes: ["Cost 100% more stamina."],
  },
  "botanist": {
    bonus: "Gain +1 extra ingredient when harvesting and learn all alchemical effects upon tasting. However, your time in the wilds has dulled your caution thus damage from all living creatures and animals is increased by 100%.",
    effects: [],
  },
  "bulwark": {
    bonus: "When walking or standing still, you gain 200 armor rating and reflect 10% physical damage. You drain 1 additional stamina per second while sprinting and 0.25 when running.",
    effects: [],
  },
  "executioners-rhythm": {
    bonus: "You deal 100% more attack damage. However, you take 200% more attack damage.",
    effects: [pct("meleeDamage", 100), pct("rangedDamage", 100), pct("damageTaken", 200)],
  },
  "fasting": {
    bonus: "You gain +20% jump height and regenerate 0.5 stamina per second. However food offers few benefits and you have 50 less carry weight.",
    effects: [flat("carryWeight", -50)],
    notes: ["regenerate 0.5 stamina per second","Food offers few benefits"],
  },
  "hawkeye": {
    bonus: "You are a master with the bow, loosing arrows with unerring precision even amidst chaos. Your shots strike harder, dealing 30% more damage with bows and crossbows. However, subtlety is not your strength causing damage when sneaking to be reduced by 30%.",
    effects: [pct("bowDamage", 30), pct("crossbowDamage", 30)],
    notes: ["when sneaking"],
  },
  "lone-wolf": {
    bonus: "Deal 15% more damage when alone, but deal 15% less damage with allies, including summons.",
    effects: [],
    notes: ["when alone","with allies"],
  },
  "merchant": {
    bonus: "A life of commerce has sharpened your tongue and filled your coinpurse, but left little room for martial discipline. Buying and selling prices are 30% more favorable. Additionally, gain 100 gold per day. However, your weapon damage and spell effectiveness are reduced by 10%.",
    effects: [pct("priceModifier", 30), pct("meleeDamage", -10), pct("rangedDamage", -10), pct("spellDamage", -10)],
    notes: ["100 gold per day"],
  },
  "moon-worshipper": {
    bonus: "Spells gain 20% potency at night. However, dawn brings decline, weakening your spells by 20% under the sun's glare.",
    effects: [],
    notes: ["at night","sun's glare"],
  },
  "necromancer": {
    bonus: "For every 200 base Magicka, you may command one additional summoned minion up to 600 base magicka. You also gain +5 Magicka on every level up. However, your starting health and stamina begin -50 lower and restoration spells are nearly unusable.",
    effects: [attr("health", -50), attr("stamina", -50)],
    notes: ["up to 600 base magicka","+5 Magicka on every level up","restoration spells are nearly unusable"],
  },
  "nocturnals-whisper": {
    bonus: "Start with +4 lockpicking expertise, but every lock resists with unnatural cunning, becoming 80% harder to open.",
    effects: [flat("lockpicking", 4)],
  },
  "quester": {
    bonus: "Start with 50 less Health, Magicka and Stamina. Gain 2 of each per 1 quest completed, up to a maximum of +200 at 100 quests completed.",
    effects: [attr("health", -50), attr("magicka", -50), attr("stamina", -50)],
  },
  "silent-dovah": {
    bonus: "For every 1 unspent dragon souls, you gain +5 Health, Magicka, and Stamina. However, your silence hinders your speech greatly. Your persuasion and intimidation attempts almost never succeed and prices are 200% worse.",
    effects: [pct("priceModifier", -200)],
    notes: ["+5 Health, Magicka, and Stamina"],
  },
  "survivor-of-helgen": {
    bonus: "You gain 20% fire and 10% frost resistance. However, the shadow of the World-Eater still clings to you; you deal 20% less damage to dragons and take 20% more from their wrath. When the sky is torn and time itself broken, even this scar may begin to fade.",
    effects: [pct("fireResist", 20), pct("frostResist", 10)],
    notes: ["20% less damage to dragons"],
  },
  "swimmer": {
    bonus: "You swim 30% faster, can breath underwater and regenerate health, stamina and magicka by a flat 1 per second when wet. On land when dry, you suffer 25% less health, stamina and magicka regeneration.",
    effects: [pct("swimmingSpeed", 30), flag("waterbreathing")],
  },
  "thornmail": {
    bonus: "Gain +100 Hp and +5 Hp per level up, reflect 50% of physical damage taken, but suffer 50% magical weakness and take 50% more physical damage.",
    effects: [attr("health", 100), pct("magicResist", -50), pct("damageTaken", 50)],
    notes: ["+5 Hp per level up","reflect 50%"],
  },
  "undying-rage": {
    bonus: "When grievously wounded, your resolve hardens and you become more difficult to harm, but your strength wanes with your lifeblood. As your health diminishes, you suffer and inflict less attack damage. Deal 7.5% less attack damage but take 10% less attack damage for every 10% of health lost, capping at 67.5% less dealt and 90% less taken at 10% health. Spells are 25% weaker.",
    effects: [pct("spellDamage", -25)],
    notes: ["for every 10% of health lost"],
  },
  "wayfarer": {
    bonus: "Pilgrimage of the 7,000 steps has tempered your body and will. Your knowledge and pace to traverse Skyrim is unmatched, granting 25% increased movement speed amd 50 carry weight out of combat. However, in shunning the easy path, you cannot fast travel.",
    effects: [],
    notes: ["out of combat","cannot fast travel"],
  },
};

const byStat = (effects) =>
  effects.map((effect) => JSON.stringify(effect, Object.keys(effect).sort())).sort();

for (const [id, { bonus, effects, notes = [] }] of Object.entries(TRAITS)) {
  const parsed = parseBonusEffects(bonus);
  assert.deepEqual(byStat(parsed), byStat(effects), id);

  const details = extractConditionalBonusDetails(bonus, parsed).join(" ").toLowerCase();
  for (const note of notes) {
    assert.ok(details.includes(note.toLowerCase()), `${id} should note "${note}": ${details}`);
  }
}

console.log("lorerim-6-traits.test.mjs: ok");
