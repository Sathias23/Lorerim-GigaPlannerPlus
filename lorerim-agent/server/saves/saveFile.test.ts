import { describe, expect, it } from "vitest";
import { parseSave, parseSaveHeader } from "./saveFile";
import { buildSave, createdRef, skyrimRef } from "./testFixtures";

describe("parseSaveHeader", () => {
  it("reads the character, place, and dates from the start of the file alone", () => {
    const file = buildSave({ name: "Ralof", level: 12, saveNumber: 34, savedAt: Date.UTC(2026, 4, 6, 7, 8, 9) });

    expect(parseSaveHeader(file.subarray(0, 200))).toEqual({
      saveNumber: 34,
      characterName: "Ralof",
      level: 12,
      location: "Whiterun",
      playTime: "001.02.03",
      raceEditorId: "BretonRace",
      sex: "female",
      xp: 10,
      xpForNextLevel: 100,
      savedAt: "2026-05-06T07:08:09.000Z",
    });
  });

  it("explains files it cannot read", () => {
    expect(() => parseSaveHeader(Buffer.from("not a save at all, really"))).toThrow(/not a Skyrim save/);
    expect(() => parseSaveHeader(buildSave({ version: 9 }))).toThrow(/version 9 is not supported/);
  });
});

describe("parseSave", () => {
  it.each([0, 1, 2] as const)("reads the body with compression %i", (compression) => {
    const save = parseSave(
      buildSave({
        compression,
        fullPlugins: ["Skyrim.esm", "Requiem.esp"],
        lightPlugins: ["Tiny.esl"],
        globalData: { 0: Buffer.from("stats"), 4: Buffer.from("created") },
        changeForms: [
          { ref: skyrimRef(0x14), flags: 0x80000001, type: 1, data: Buffer.from("plain") },
          { ref: 2, flags: 2, type: 8, data: Buffer.from("packed"), compress: true },
        ],
        formIds: [0x01000abc, 0xfe000123],
      }),
    );

    expect(save.plugins).toEqual({ full: ["Skyrim.esm", "Requiem.esp"], light: ["Tiny.esl"] });
    expect(save.globalData.get(0)?.toString()).toBe("stats");
    expect(save.globalData.get(4)?.toString()).toBe("created");
    expect(save.changeForms.map((form) => [form.formId, form.flags, form.type, form.readData().toString()])).toEqual([
      [0x14, 0x80000001, 1, "plain"],
      [0xfe000123, 2, 8, "packed"],
    ]);
  });

  it("finds the block after the last one the header counts", () => {
    // Without it the form id list would be read from the wrong place.
    const save = parseSave(buildSave({ scriptData: Buffer.from("scripts"), formIds: [0x0100beef] }));

    expect(save.globalData.get(1001)?.toString()).toBe("scripts");
    expect(save.resolveRef(1)).toBe(0x0100beef);
  });

  it("turns references into form ids and keys", () => {
    const save = parseSave(
      buildSave({ fullPlugins: ["Skyrim.esm", "Requiem.esp"], lightPlugins: ["Tiny.esl"], formIds: [0x01000abc, 0xfe000123] }),
    );

    expect(save.resolveRef(0)).toBeNull();
    expect(save.resolveRef(3)).toBeNull();
    expect(save.formKey(save.resolveRef(1)!)).toBe("requiem.esp:abc");
    expect(save.formKey(save.resolveRef(2)!)).toBe("tiny.esl:123");
    expect(save.formKey(save.resolveRef(skyrimRef(0xf))!)).toBe("skyrim.esm:f");
    expect(save.formKey(save.resolveRef(createdRef(0x800))!)).toBe("created:800");
    expect(save.formKey(0x07000001)).toBeNull();
  });

  it("rejects a file cut short", () => {
    const file = buildSave();

    expect(() => parseSave(file.subarray(0, file.length - 4))).toThrow(/bytes/);
  });
});
