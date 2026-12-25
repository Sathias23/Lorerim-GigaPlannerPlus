// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeBuild } from "@/engine/buildCodec";
import { isAllocatableSkill } from "@/engine/buildEngine";
import { createTestBuildState, getTestGameData } from "@/test/helpers";
import { LIBRARY_STORAGE_KEY } from "@/store/savedBuilds";
import { getModpackMajorVersion } from "@/lib/modpackVersion";
import { applyUrlBuildImport } from "@/lib/urlBuildImport";

describe("applyUrlBuildImport", () => {
  const replaceState = vi.fn();
  const game = getTestGameData();

  beforeEach(() => {
    window.history.replaceState = replaceState;
    window.localStorage.clear();
    window.history.pushState({}, "", "/Lorerim-GigaPlannerPlus/planner");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("imports a build from the URL even when a library is already persisted", () => {
    const importedBuild = createTestBuildState({ description: "Shared build" });
    const code = encodeBuild(importedBuild, game);
    window.history.pushState({}, "", `/Lorerim-GigaPlannerPlus/planner?build=${encodeURIComponent(code)}`);
    window.localStorage.setItem(LIBRARY_STORAGE_KEY, '{"state":{"savedBuilds":[]}}');

    const importSharedBuild = vi.fn();

    const result = applyUrlBuildImport(game, importSharedBuild);
    expect(result.status).toBe("imported");
    if (result.status === "imported") {
      expect(result.versionMismatch).toBeNull();
      expect(result.droppedSkillIds).toEqual([]);
    }
    expect(importSharedBuild).toHaveBeenCalledOnce();

    const nextUrl = replaceState.mock.calls.at(-1)?.[2] as string;
    expect(nextUrl).not.toContain("build=");
  });

  it("imports a cross-patch shared build from the URL", () => {
    const importedBuild = createTestBuildState({ description: "Shared build" });
    const otherVersion = `${getModpackMajorVersion(game.manifest.version)}.999.0`;
    const otherGame = {
      ...game,
      manifest: { ...game.manifest, version: otherVersion },
    };
    const code = encodeBuild(importedBuild, otherGame);
    window.history.pushState({}, "", `/Lorerim-GigaPlannerPlus/planner?build=${encodeURIComponent(code)}`);

    const importSharedBuild = vi.fn();

    const result = applyUrlBuildImport(game, importSharedBuild);
    expect(result.status).toBe("imported");
    if (result.status === "imported") {
      expect(result.versionMismatch).toEqual({
        level: "warning",
        sourceVersion: otherVersion,
        currentVersion: game.manifest.version,
      });
    }
    expect(importSharedBuild).toHaveBeenCalledOnce();
  });

  it("reports the skills a build loses when the modpack allows fewer of them", () => {
    const skillIds = game.skills
      .map((skill) => skill.id)
      .filter((skillId) => isAllocatableSkill(game, skillId));
    const { majorSkills, minorSkills } = game.manifest.limits;
    const minorSkillIds = skillIds.slice(majorSkills, majorSkills + minorSkills);
    const code = encodeBuild(
      createTestBuildState({ majorSkillIds: skillIds.slice(0, majorSkills), minorSkillIds }),
      game,
    );
    window.history.pushState({}, "", `/Lorerim-GigaPlannerPlus/planner?build=${encodeURIComponent(code)}`);
    const stricterGame = {
      ...game,
      manifest: {
        ...game.manifest,
        limits: { ...game.manifest.limits, minorSkills: minorSkills - 1 },
      },
    };

    const result = applyUrlBuildImport(stricterGame, vi.fn());
    expect(result).toMatchObject({
      status: "imported",
      droppedSkillIds: minorSkillIds.slice(-1),
    });
  });

  it("skips when the URL has no build parameter", () => {
    const importSharedBuild = vi.fn();

    expect(applyUrlBuildImport(game, importSharedBuild)).toEqual({ status: "skipped-no-build" });
    expect(importSharedBuild).not.toHaveBeenCalled();
  });

  it("skips invalid build codes without throwing", () => {
    window.history.pushState({}, "", "/Lorerim-GigaPlannerPlus/planner?build=not-a-valid-code");
    const importSharedBuild = vi.fn();

    expect(applyUrlBuildImport(game, importSharedBuild)).toEqual({ status: "skipped-invalid" });
    expect(importSharedBuild).not.toHaveBeenCalled();
  });
});
