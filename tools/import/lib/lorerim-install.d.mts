/** Types for the parts of `lorerim-install.mjs` that TypeScript code (the agent server) imports. */

export interface InstalledPlugin {
  pluginName: string;
  path: string;
  modName: string;
}

export function resolveLorerimInstall(path: string): string;

export function resolveActiveProfile(installDir: string): { profile: string; profileDir: string };

export function discoverInstall(installPath: string): {
  installDir: string;
  profile: string;
  profileDir: string;
  loadOrder: string[];
  enabledMods: string[];
  plugins: InstalledPlugin[];
};
