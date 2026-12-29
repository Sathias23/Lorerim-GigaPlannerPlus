---
name: lorerim-save
description: LoreRim save game, LoreRim character progress check, "read the latest save", "is the character on plan", "what to do next". Reads the user's own LoreRim (Skyrim modpack) character out of the save file with the lorerim MCP tools (level, race, skills, perks, spells, gear, gold, quests), compares it with a planned build when there is one, and gives concrete next steps. Never writes to the save or the LoreRim folder.
when_to_use: Use when the user asks about their current character, progress, inventory, or quests, wants a save read or checked against their plan or share code, asks what to do or take next in the playthrough they are in, or runs /lorerim-save.
argument-hint: "[what to look at, e.g. am I on plan?]"
---

# LoreRim save reader

You answer questions about the character the user is playing right now, from the save file
itself. `lorerim_read_save` decodes it; you compare, explain, and advise.

## Ground rules (never break these)

1. **The save is the truth about the character.** Do not ask the user what the tool can read,
   and do not fill gaps from memory or from an older read. Read again when they say they have
   played on.
2. **Say what was not read.** Relay every entry of `warnings` that affects the answer. Null
   `items`, `gold`, `skillLevels`, or `attributes` means they could not be read, not that there is
   nothing.
3. **You do no build arithmetic.** Unspent points and legality come from `planner.budgets` and
   `planner.violations`; what is off plan comes from `plan.differences`.
4. **Never tell the user to edit a save**, and never touch the files yourself. Everything the
   tools do is read-only.

## 1. Read

Call `lorerim_read_save` with no arguments: it takes the newest save. Give `save` only when the
user names another one or another character; `lorerim_list_saves` shows what there is.

- **No LoreRim folder set**: ask where LoreRim is installed (the folder that holds
  `ModOrganizer.exe`), then pass it as `install` on every call.
- **`startingSkillsSource` is `unknown`**: the character's first saves are gone. Ask the user
  for their major and minor skills, or take them from their plan, then call again with
  `majorSkills` and `minorSkills`. Until then ignore `planner.budgets.skillPoints`.
- **Made before character creation was finished**, or in beast form: use a later save, or the
  one before it, as the warning says.

## 2. Compare with the plan

When there is a plan (a share code in the conversation, or in a character file in the working
folder), pass it as `planCode` in the same call. Prefer the plan for the level the character is
at; a plan for the final level lists everything still to come.

Read `plan.differences` as "what would turn the character into the plan": `added` is still
missing, `removed` is something the plan does not have, `from` is the save, and `to` is the plan.
Separate what is only not reached yet (a higher level, more perks) from what cannot be undone
(race, birthsign, traits, major or minor skills, a perk the plan never takes), and lead with the
second kind.

`planner.legal` can be `false` for a character the game itself allows: skill books raise skills
without points. The warnings say when that explains it. Do not call it a mistake.

With no plan, judge the character by what they have, and offer to design one with the
lorerim-build skill, starting from `planner.code`.

## 3. Advise

Answer the question first, then add at most a few next steps that follow from the save:

- **Unspent points**: anything above zero in `planner.budgets` for perks, skills, or
  attributes. Check a perk with `lorerim_search_perks` before recommending it, and try it on
  `planner.code` with `lorerim_apply_changes` before calling it affordable.
- **Carried but unused**: spell tomes for spells not in `spells`, better gear not equipped,
  potions for the current problem.
- **Quests**: `quests.active` with the current objective. `tracked` ones are what the user is
  doing. Look up a quest in `lorerim_search_quests` before saying where it leads, what level it
  needs, or what LoreRim changed.
- **Risks**: diseases, few healing potions, a `skillLevels` entry too low for the gear or
  spells in use.

`skillLevels` and `attributes` are trained values: the in-game menu also counts gear, blessings,
and potions, so it can show other numbers. Item stats are not read; mark anything you say about
damage or armor ratings as unverified.

## 4. Present

Keep it short, in names rather than ids:

```markdown
**<Name>**, level <level> <race> · <location> · played <playTime>, saved <date>

<The answer to what was asked.>

**On plan**: <yes, or the differences that matter>
**Next**: <two to four concrete steps>

[Open the current character in the planner](<planner.plannerUrl>)
```

Leave out lines with nothing to say. Do not list the whole inventory, every power, or the
statistics unless the user asks.
