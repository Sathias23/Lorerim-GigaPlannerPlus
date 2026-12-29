/** Types for the part of `destiny-config.mjs` that TypeScript code (the agent server) imports. */

export interface DestinyNode {
  index: number;
  enabled: boolean;
  links: number[];
  /** Form id inside `perkFile`. */
  perkId?: number;
  perkFile?: string;
}

/** The Destiny tree of an install, or null when it has none. */
export function loadDestinyConfig(installDir: string): DestinyNode[] | null;
