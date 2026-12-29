import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRecordIndex } from "./pluginRecords";
import { ByteWriter, buildPlugin, textField, u32Field } from "./testFixtures";

describe("buildRecordIndex", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "lorerim-agent-plugins-"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const index = (plugins: Record<string, Buffer>) =>
    buildRecordIndex(
      Object.entries(plugins).map(([pluginName, content]) => {
        const path = join(dir, pluginName);
        writeFileSync(path, content);
        return { pluginName, path };
      }),
    );

  it("lets the last plugin that changes a record win, whichever file defined it", () => {
    const { records, unreadable } = index({
      "Base.esm": buildPlugin([
        { type: "WEAP", formId: 0x000800, fields: [textField("EDID", "Sword"), textField("FULL", "Sword")] },
        { type: "MISC", formId: 0x000801, fields: [textField("EDID", "Rock")] },
      ]),
      "Patch.esp": buildPlugin(
        [
          { type: "WEAP", formId: 0x00000800, fields: [textField("EDID", "Sword"), textField("FULL", "Better Sword")] },
          { type: "WEAP", formId: 0x01000800, fields: [textField("EDID", "Axe"), textField("FULL", "Axe")], compress: true },
        ],
        { masters: ["Base.esm"] },
      ),
    });

    expect(unreadable).toEqual([]);
    expect(records.get("base.esm:800")?.name).toBe("Better Sword");
    expect(records.get("patch.esp:800")?.name).toBe("Axe");
    expect(records.get("base.esm:801")).toEqual({ type: "MISC", editorId: "Rock", name: "" });
  });

  it("keeps known text when a plugin stores its text in separate files", () => {
    const fields = [textField("EDID", "Sword")];
    const { records } = index({
      "A.esm": buildPlugin([{ type: "WEAP", formId: 0x800, fields: [...fields, textField("FULL", "Sword")] }]),
      "B.esm": buildPlugin([{ type: "WEAP", formId: 0x800, fields: [...fields, u32Field("FULL", 1234)] }], {
        masters: ["A.esm"],
        localized: true,
      }),
      "C.esm": buildPlugin([{ type: "WEAP", formId: 0x800, fields: [...fields, u32Field("FULL", 1234)] }], {
        localized: true,
      }),
    });

    expect(records.get("a.esm:800")?.name).toBe("Sword");
    expect(records.get("c.esm:800")?.name).toBe("");
  });

  it("reads what each record type adds", () => {
    const { records } = index({
      "Skyrim.esm": buildPlugin([
        {
          type: "QUST",
          formId: 0x900,
          fields: [
            textField("FULL", "Lost"),
            ["QOBJ", new ByteWriter().u16(10).build()],
            textField("NNAM", "Find <Alias=Item>"),
            u32Field("ALST", 3),
            textField("ALID", "Item"),
          ],
        },
        { type: "SPEL", formId: 0x901, fields: [u32Field("SPIT", 0, 0, 2, 0)] },
        { type: "SPEL", formId: 0x902, fields: [u32Field("SPIT", 0, 0, 5, 0)] },
        { type: "PERK", formId: 0x903, fields: [u32Field("NNAM", 0x904)] },
        { type: "PERK", formId: 0x904, fields: [u32Field("NNAM", 0)] },
        { type: "AVIF", formId: 0x905, fields: [u32Field("PNAM", 0), u32Field("PNAM", 0x903)] },
        { type: "NPC_", formId: 0x7, fields: [u32Field("SPLO", 0x901), u32Field("CNTO", 0xf, 25)] },
        { type: "NPC_", formId: 0x8, fields: [textField("FULL", "Someone"), u32Field("CNTO", 0xf, 25)] },
      ]),
    });

    const quest = records.get("skyrim.esm:900");
    expect(quest?.objectives?.get(10)).toBe("Find <Alias=Item>");
    expect(quest?.aliases?.get(3)).toBe("Item");
    expect(records.get("skyrim.esm:901")?.spellKind).toBe("power");
    expect(records.get("skyrim.esm:902")).not.toHaveProperty("spellKind");
    expect(records.get("skyrim.esm:903")?.nextRank).toBe("skyrim.esm:904");
    expect(records.get("skyrim.esm:904")).not.toHaveProperty("nextRank");
    expect(records.get("skyrim.esm:905")?.treePerks).toEqual(["skyrim.esm:903"]);
    expect(records.get("skyrim.esm:7")).toMatchObject({
      items: [{ key: "skyrim.esm:f", count: 25 }],
      spells: ["skyrim.esm:901"],
    });
    expect(records.get("skyrim.esm:8")).toEqual({ type: "NPC_", editorId: "", name: "Someone" });
  });

  it("steps over fields too large for their own size number", () => {
    const { records } = index({
      "Big.esp": buildPlugin([
        { type: "BOOK", formId: 0x800, fields: [["VMAD", Buffer.alloc(70_000, 1)], textField("FULL", "After it")] },
      ]),
    });

    expect(records.get("big.esp:800")?.name).toBe("After it");
  });

  it("names a damaged plugin and still reads the others", () => {
    const { records, unreadable } = index({
      "Broken.esp": Buffer.from("this is not a plugin file"),
      "Fine.esp": buildPlugin([{ type: "MISC", formId: 0x800, fields: [textField("FULL", "Fine")] }]),
    });

    expect(unreadable).toEqual(["Broken.esp"]);
    expect(records.get("fine.esp:800")?.name).toBe("Fine");
  });
});
