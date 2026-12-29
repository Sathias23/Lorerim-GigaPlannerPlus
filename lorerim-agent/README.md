# lorerim-agent

An MCP server and a Claude Code plugin that let Claude design LoreRim characters with the
GigaPlanner engine and `data/`. The engine decides legality and cost; Claude interprets the
request and chooses.

- `server/` — the MCP server (`lorerim_search_perks`, `lorerim_get_entity`,
  `lorerim_evaluate_build`, `lorerim_apply_changes`, `lorerim_search_quests`,
  `lorerim_list_saves`, `lorerim_read_save`), bundled into one self-contained `dist/server.js`
  with the engine, game data, and quest corpus index inlined.
- `server/saves/` — the save game decoder behind the last two tools; see
  [Reading save games](#reading-save-games).
- `knowledge/quests/` — the LoreRim quest and area corpus. `lorerim_search_quests` searches its
  `index.json` (titles, summaries, start conditions, quest and location names, mods); the
  markdown articles are not bundled.
- `plugin/` — the Claude Code plugin source: `.claude-plugin/plugin.json`, `.mcp.json`, and
  the `lorerim-build` and `lorerim-save` skills.
- `packaging/` — assembles `dist/plugin/` from `plugin/` plus a copy of `dist/server.js`.

## Build and test

From the repo root, after the root `npm ci`:

```sh
npm --prefix lorerim-agent ci
npm run agent:build   # dist/server.js and the self-contained plugin in dist/plugin/
npm run agent:test
```

Node 22 or later must be on `PATH` as `node`; the plugin launches the server with it.

## Install in Claude Code

Load the built plugin (server and skill) by absolute path:

```sh
claude --plugin-dir /abs/path/to/Lorerim-GigaPlannerPlus/lorerim-agent/dist/plugin
```

Then ask for a character in plain language, or run the skill directly:

```text
/lorerim-build a stealth archer vampire, level 40
/lorerim-save am I on plan?
```

Check the plugin with `claude plugin validate lorerim-agent/dist/plugin`. `dist/plugin/` is
self-contained, so it can be copied or zipped anywhere; the launch config runs
`node ${CLAUDE_PLUGIN_ROOT}/server.js`.

### Permissions

Claude Code asks before the first call to each `lorerim_*` tool, and before the skill reads
its own `references/` files (they live outside the project directory). Every tool only reads:
game data, share codes, the quest index, and for the two save tools the LoreRim folder. So it is
safe to allow them for the session.
To skip the prompts, allow them up front, e.g. for a headless run:

```sh
claude -p "/lorerim-build a stealth archer vampire, level 40" \
  --plugin-dir /abs/path/to/lorerim-agent/dist/plugin \
  --add-dir /abs/path/to/lorerim-agent/dist/plugin \
  --allowedTools mcp__plugin_lorerim_lorerim
```

`--add-dir` grants read access to the skill's reference files; `mcp__plugin_lorerim_lorerim`
allows every tool of the plugin's `lorerim` server. Without them a headless run cannot call
the tools (the skill then stops rather than guessing ids) or read the references.

### Server only

To add just the tools (no skill), register the bundled server directly. The `--` is required,
and the path must be absolute; never launch it through `npx`:

```sh
claude mcp add --scope user lorerim -- node /abs/path/to/Lorerim-GigaPlannerPlus/lorerim-agent/dist/server.js
```

## Planner links

`lorerim_evaluate_build` and `lorerim_apply_changes` return a `plannerUrl` that opens the
build in the web planner: `<base>/planner?build=<share code>`. The base defaults to the
upstream (watchis) live planner, `https://watchis.github.io/Lorerim-GigaPlannerPlus`, not a
fork's own deployment. Codes encoded from this repo's data decode there only while its data
and codec match upstream; if they diverge, point `LORERIM_PLANNER_URL` at a planner built
from this repo, such as a fork's own Pages site or a local dev server. Set
`LORERIM_PLANNER_URL` in the environment Claude Code runs in to point links elsewhere, such
as a local dev server (a trailing slash is fine):

```sh
LORERIM_PLANNER_URL=http://localhost:5173/Lorerim-GigaPlannerPlus/ claude --plugin-dir …
```

A code opens as the same build only when the planner and the server use the same data
version; every tool response carries `dataVersion`.

## Reading save games

`lorerim_read_save` decodes a LoreRim save on this computer into the character it holds: planner
ids for race, birthsign, deity, traits, perks, and skills, plus spells, items, gold, quests, and a
share code of the character as they are. `lorerim_list_saves` lists the saves by character. Both
read the active Mod Organizer profile, write nothing, and send nothing anywhere: what they return
goes to the Claude session that called them.

Set `LORERIM_INSTALL` to the LoreRim folder (the one with `ModOrganizer.exe`) in the environment
Claude Code runs in, or in the `env` block of a project's `.claude/settings.json`. Without it
Claude asks for the folder and passes it with each call.

```json
{ "env": { "LORERIM_INSTALL": "C:/Games/LoreRim" } }
```

How it works, in `server/saves/`:

| File | Reads |
| --- | --- |
| `saveFile.ts` | the `.ess` container: header, LZ4 or zlib body, plugin lists, change forms, reference ids |
| `playerForm.ts` | the player's change form: items, actor values, spells, perks |
| `journal.ts` | quest change forms: status, objectives, and what the quest text names |
| `globalData.ts` | the statistics page, and brewed potions and enchantments |
| `papyrus.ts` | script variables: the followed deity and the levelling settings in use |
| `pluginRecords.ts` | names of items, perks, spells, and quests, from the installed plugins in load order |
| `plannerMatch.ts` | game records to planner ids |

Things worth knowing before changing it:

- The game's third global data table holds one block more than its count says, and entry 1 of the
  form id list is the first one. Getting either wrong shifts every name.
- Between the items and the actor values the player's data is undocumented, so the values, spells,
  and perks are found by shape: chained counted lists in which every entry must be valid. A save
  where they are not found gets a warning, never a guess.
- Item counts are stored as differences from the player record's starting items. LoreRim's start
  removes those, and the game then stops counting some of them (gold, arrows); a starting count is
  added only when a save of the character shows that item as lost.
- The save does not store the major and minor skills. They are worked out from the skill levels of
  the character's first finished level 1 save, or asked for when that save is gone.
- Perks are placed in trees by the skill records in the plugins and the Destiny tree's own file,
  then matched by name within the tree. Lichdom and claimed quest rewards are not detected, and
  vampire and werewolf detection has not been checked against a real save.

Tests build small synthetic saves and plugins (`server/saves/testFixtures.ts`). Never commit a
real save: it holds the player's name and history.

## Evals

`evals/` measures whether the `lorerim-build` skill makes Claude's builds better (CAP-9). The
owner runs interactive Claude Code sessions in two prepared folders outside the repo: `skill`
(the plugin installed from the local `lorerim-local` marketplace that `agent:build` writes to
`dist/.claude-plugin/marketplace.json`) and `baseline` (the same server from `.mcp.json`, no
skill). Both deny Bash, PowerShell, Write, Edit, WebFetch, and WebSearch and pre-allow the
lorerim tools. The eval CLIs run with Node's type stripping, so they need Node 22.18 or later.

```sh
npm run agent:build
npm run agent:eval:setup                  # ~/lorerim-evals/{skill,baseline}; -- --root <dir> to change
# run the sessions: lorerim-agent/evals/RUN_SHEET.md
npm run agent:eval:score                  # -> lorerim-agent/evals/results/ (git-ignored)
npm run agent:eval:judge -- --model haiku # optional, calls claude -p twice per pair
```

- **Setup** makes no model calls. It runs `claude plugin marketplace add` and
  `claude plugin install lorerim@lorerim-local --scope project` in the skill folder, writes the
  baseline's `.mcp.json`, and writes `.claude/settings.local.json` in both. It is idempotent
  and refuses a root inside the repo, whose `AGENTS.md` would brief both variants.
- **Scenarios** live in `evals/scenarios.json`: the prompt, the level target, forbidden
  skills, and the supernatural path each run is checked against.
- **Score** reads `~/.claude/projects/<folder slug>/*.jsonl` (or under `CLAUDE_CONFIG_DIR`),
  keeps sessions whose `cwd` is the folder, and matches each to a scenario by the prompt in its
  first answered message. It re-checks every final code with `dist/server.js` over stdio:
  legality, violations, and budgets from `lorerim_evaluate_build`; id existence and perk skills
  from `lorerim_get_entity`. It writes `scores.json` (identical for identical transcripts),
  `report.md`, the blind `pairwise.md`, and its `pairwise-key.json`. It calls no model.
- **Judge** is the only eval command that calls Claude: per pair, `claude -p` in both A/B
  orders with no tools, no saved session, a JSON-schema verdict, and `--max-budget-usd` per
  call (default 0.25). A build wins only if it wins both orders; it writes `judge.json` and adds
  a Fit column to `report.md`. The owner's own pairwise verdicts are final.
