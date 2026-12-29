import { describe, expect, it } from "vitest";
import { readScriptInstances } from "./papyrus";
import { parseSave } from "./saveFile";
import { buildSave, buildScriptData } from "./testFixtures";

const read = (scriptData: Buffer, ...names: string[]) =>
  readScriptInstances(parseSave(buildSave({ scriptData })), new Set(names));

describe("readScriptInstances", () => {
  it("names variables, the parent script's first, and fills in arrays", () => {
    const data = buildScriptData([
      { name: "Other", variables: { ignored: ["x"] } },
      {
        name: "Faith_Quest",
        parent: { name: "Base_Quest", variables: { "::Ready_var": true } },
        variables: { "::Index_var": 1, "::Names_var": ["Akatosh", "Mara"], Note: "hello", Weight: 0.5, Nothing: null },
      },
    ]);

    const [script, ...rest] = read(data, "faith_quest");

    expect(rest).toEqual([]);
    expect(script?.scriptName).toBe("Faith_Quest");
    expect(Object.fromEntries(script!.variables)).toEqual({
      "::ready_var": true,
      "::index_var": 1,
      "::names_var": ["Akatosh", "Mara"],
      note: "hello",
      weight: 0.5,
      nothing: null,
    });
  });

  it("returns nothing for scripts the save does not have", () => {
    expect(read(buildScriptData([]), "faith_quest")).toEqual([]);
  });
});
