import { loadJsonIfExists } from "../lib/transform-utils.mjs";

/** Static Skill Leveling prices skill levels in four brackets, lowest first. */
const SKILL_COST_KEYS = [
  "iskillpointcost0",
  "iskillpointcost25",
  "iskillpointcost50",
  "iskillpointcost75",
];

function positiveInteger(settings, key) {
  const value = Number(settings?.[key]);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * Apply the install's skill economy to `mechanics.json`. A value that is missing, or that the
 * planner cannot model, keeps its existing value and adds a warning.
 */
export function applySkillEconomy(existing, economy) {
  const warnings = [];
  const leveling = { ...existing.leveling };
  const mechanics = { ...existing, leveling };
  const { leveling: settings, experience, startingSkills } = economy ?? {};

  if (settings) {
    const read = (key, current) => {
      const value = positiveInteger(settings, key);
      if (value === null) warnings.push(`StaticSkillLeveling.ini has no usable ${key}`);
      return value ?? current;
    };
    leveling.skillPointsPerLevel = read("iskillpointsperlevel", leveling.skillPointsPerLevel);
    leveling.skillLevelIncreasesPerPlayerLevel = read(
      "imaxlevelsperskillperplayerlevel",
      leveling.skillLevelIncreasesPerPlayerLevel,
    );
    leveling.skillLevelCosts = leveling.skillLevelCosts.map((tier, index) => ({
      ...tier,
      cost: SKILL_COST_KEYS[index] ? read(SKILL_COST_KEYS[index], tier.cost) : tier.cost,
    }));

    if (Number(settings.fskillpointslevelmultiplier ?? 0) !== 0) {
      warnings.push("Skill points per level now grow with player level, which the planner can't model");
    }
    if (Number(settings.iskillpointscap ?? 0) !== 0) {
      warnings.push("Skill points per level now have a cap, which the planner can't model");
    }
    if (/\d/.test(settings.sskillcostprogression ?? "")) {
      warnings.push("Skill levels now use a custom cost progression, which the planner can't model");
    }
  } else {
    warnings.push("StaticSkillLeveling.ini not found; skill point values unchanged");
  }

  if (experience) {
    const skillCapBase = positiveInteger(experience, "fskillcapbase");
    if (skillCapBase !== null && Number(experience.fskillcapmult) === 1) {
      leveling.maxSkillAbovePlayerLevel = skillCapBase;
    } else {
      warnings.push("Experience.ini skill cap is not base + player level; skill cap unchanged");
    }
    if (/^(?:true|1)$/i.test(experience.buseracialcaps ?? "")) {
      warnings.push("Skill caps now depend on race, which the planner can't model");
    }
    leveling.standardMaxPlayerLevel =
      positiveInteger(experience, "imaxplayerlevel") ?? leveling.standardMaxPlayerLevel;
  } else {
    warnings.push("Experience.ini not found; skill and level caps unchanged");
  }

  if (startingSkills) {
    mechanics.majorSkillBonus = startingSkills.majorBonus;
    mechanics.minorSkillBonus = startingSkills.minorBonus;
  } else {
    warnings.push("Starting Skills.esp not readable; major and minor skill values unchanged");
  }

  return { mechanics, warnings };
}

export async function importMechanics(context) {
  const { mechanics, warnings } = applySkillEconomy(
    loadJsonIfExists(context.paths.mechanicsPath),
    context.economy,
  );

  return {
    files: [["mechanics.json", mechanics]],
    summary: {
      skillPointsPerLevel: mechanics.leveling.skillPointsPerLevel,
      skillLevelCosts: mechanics.leveling.skillLevelCosts.map((tier) => tier.cost),
      economyWarnings: warnings,
    },
  };
}
