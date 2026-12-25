import type { GameData } from "@/data/schemas";

/** Message naming the skills an import removed, or null when it removed none. */
export function formatDroppedSkillsNotice(
  template: string,
  game: GameData,
  droppedSkillIds: string[],
): string | null {
  if (droppedSkillIds.length === 0) return null;
  const names = droppedSkillIds.map(
    (skillId) => game.skills.find((skill) => skill.id === skillId)?.name ?? skillId,
  );
  return template
    .replace("{currentVersion}", game.manifest.version)
    .replace("{skills}", names.join(", "));
}

/** Picker counter; a saved build can hold more choices than the current modpack allows. */
export function formatRemainingChoices(remaining: number): string {
  return remaining < 0 ? `${-remaining} over the limit` : `${remaining} left`;
}
