import type { Effect, GameData, Perk } from "@/data/schemas";

/** For each effect of a perk, by index, the higher ranks that also grant that stat. */
type SupersedingRanks = string[][];

const supersedingRanksByGame = new WeakMap<GameData["perkById"], Map<string, SupersedingRanks>>();

function isSameStat(left: Effect, right: Effect): boolean {
  const stat = (effect: Effect) => ("stat" in effect ? effect.stat : null);
  const isPercent = (effect: Effect) => "isPercent" in effect && effect.isPercent === true;
  return (
    left.type === right.type && stat(left) === stat(right) && isPercent(left) === isPercent(right)
  );
}

/** Higher ranks are separate perks named `<id>-r2`, `<id>-r3`, and so on. */
function indexSupersedingRanks(perkById: GameData["perkById"]): Map<string, SupersedingRanks> {
  const index = new Map<string, SupersedingRanks>();
  for (const baseId of Object.keys(perkById)) {
    const ranks: Perk[] = [perkById[baseId]!];
    for (let next = perkById[`${baseId}-r2`]; next; next = perkById[`${baseId}-r${ranks.length + 1}`]) {
      ranks.push(next);
    }
    ranks.slice(0, -1).forEach((perk, rankIndex) => {
      const higher = ranks.slice(rankIndex + 1);
      index.set(
        perk.id,
        perk.effects.map((effect) =>
          higher
            .filter((rank) => rank.effects.some((other) => isSameStat(effect, other)))
            .map((rank) => rank.id),
        ),
      );
    });
  }
  return index;
}

/**
 * Effects a selected perk contributes. Every rank states the total at that rank, so a stat that a
 * higher selected rank also grants is left out. Stats only this rank grants still apply.
 *
 * The rank index is cached per game data: this runs for every perk on each build calculation.
 */
export function getRankedPerkEffects(
  game: GameData,
  perk: Perk,
  selectedPerkIds: string[],
): Effect[] {
  let index = supersedingRanksByGame.get(game.perkById);
  if (!index) {
    index = indexSupersedingRanks(game.perkById);
    supersedingRanksByGame.set(game.perkById, index);
  }
  const superseding = index.get(perk.id);
  if (!superseding) return perk.effects;
  return perk.effects.filter(
    (_, effectIndex) => !superseding[effectIndex]!.some((id) => selectedPerkIds.includes(id)),
  );
}
