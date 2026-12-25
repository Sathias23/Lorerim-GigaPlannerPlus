import { describe, expect, it } from "vitest";
import { encodeSavedBuild, getSkillsDroppedByImport } from "@/engine/buildCodec";
import { fitSkillSelections } from "@/engine/buildEngine";
import { formatDroppedSkillsNotice, formatRemainingChoices } from "@/lib/skillSelectionLimits";
import { createSavedBuild } from "@/store/savedBuilds";
import { createTestBuildState, getTestAppData, getTestGameData } from "@/test/helpers";

const game = getTestGameData();

function gameWithLimits(majorSkills: number, minorSkills: number) {
  const limits = { ...game.manifest.limits, majorSkills, minorSkills };
  return { ...game, manifest: { ...game.manifest, limits } };
}

describe("fitSkillSelections", () => {
  it("keeps selections that fit", () => {
    expect(
      fitSkillSelections(gameWithLimits(1, 2), {
        majorSkillIds: ["block"],
        minorSkillIds: ["alchemy", "sneak"],
      }),
    ).toEqual({
      majorSkillIds: ["block"],
      minorSkillIds: ["alchemy", "sneak"],
      droppedSkillIds: [],
    });
  });

  it("drops the last selections over each limit", () => {
    expect(
      fitSkillSelections(gameWithLimits(1, 1), {
        majorSkillIds: ["block", "speech"],
        minorSkillIds: ["alchemy", "sneak"],
      }),
    ).toEqual({
      majorSkillIds: ["block"],
      minorSkillIds: ["alchemy"],
      droppedSkillIds: ["speech", "sneak"],
    });
  });

  it("does not report unknown ids or skills that are still selected", () => {
    expect(
      fitSkillSelections(gameWithLimits(1, 1), {
        majorSkillIds: ["block", "speech"],
        minorSkillIds: ["not-a-skill", "block", "speech"],
      }),
    ).toEqual({ majorSkillIds: ["block"], minorSkillIds: ["speech"], droppedSkillIds: [] });
  });
});

describe("getSkillsDroppedByImport", () => {
  it("covers every variant and names each skill once", () => {
    const main = createTestBuildState({ minorSkillIds: ["alchemy", "sneak"] });
    const later = createTestBuildState({ minorSkillIds: ["alchemy", "sneak", "speech"] });
    const saved = {
      ...createSavedBuild("Shared", main),
      milestones: [{ id: "later", name: "Later", build: later }],
    };

    expect(getSkillsDroppedByImport(encodeSavedBuild(saved, game), gameWithLimits(3, 1))).toEqual([
      "sneak",
      "speech",
    ]);
  });
});

describe("formatDroppedSkillsNotice", () => {
  const template = getTestAppData().ui.labels.panels["build-library"].importedSkillsDropped;

  it("names the removed skills and the current version", () => {
    const message = formatDroppedSkillsNotice(template, game, ["block", "sneak"]);
    expect(message).toContain("Block, Sneak");
    expect(message).toContain(game.manifest.version);
    expect(message).not.toMatch(/[{}]/);
  });

  it("returns null when nothing was removed", () => {
    expect(formatDroppedSkillsNotice(template, game, [])).toBeNull();
  });
});

describe("formatRemainingChoices", () => {
  it("counts what is left, or how far over the limit a build is", () => {
    expect(formatRemainingChoices(2)).toBe("2 left");
    expect(formatRemainingChoices(0)).toBe("0 left");
    expect(formatRemainingChoices(-3)).toBe("3 over the limit");
  });
});
