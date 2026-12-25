import { useEffect, useState } from "react";
import { BugReportButton } from "@/components/BugReportButton";
import { ImportNotice } from "@/components/ImportNotice";
import { ImportedBuildVersionWarning } from "@/components/ImportedBuildVersionWarning";
import { LevelBar } from "@/components/LevelBar";
import { LayoutRenderer } from "@/layout/LayoutRenderer";
import { formatDroppedSkillsNotice } from "@/lib/skillSelectionLimits";
import { applyUrlBuildImport } from "@/lib/urlBuildImport";
import type { ImportedBuildVersionMismatch } from "@/lib/modpackVersion";
import { useBuildStore } from "@/store/buildStore";
import { useThemeConfig } from "@/theme/ThemeProvider";

export function PlannerPage() {
  const { labels } = useThemeConfig();
  const buildLibraryLabels = labels.panels["build-library"];
  const layout = useBuildStore((s) => s.gameData?.ui.layout);
  const game = useBuildStore((s) => s.gameData?.game);
  const importSharedBuild = useBuildStore((s) => s.importSharedBuild);
  const [importVersionWarning, setImportVersionWarning] =
    useState<ImportedBuildVersionMismatch | null>(null);
  const [droppedSkillIds, setDroppedSkillIds] = useState<string[]>([]);

  useEffect(() => {
    if (!game) return;
    const result = applyUrlBuildImport(game, importSharedBuild);
    if (result.status === "imported") {
      if (result.versionMismatch) setImportVersionWarning(result.versionMismatch);
      if (result.droppedSkillIds.length > 0) setDroppedSkillIds(result.droppedSkillIds);
    }
  }, [game, importSharedBuild]);
  if (!layout || !game) return null;

  const droppedSkillsNotice = formatDroppedSkillsNotice(
    buildLibraryLabels.importedSkillsDropped,
    game,
    droppedSkillIds,
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <LevelBar />
      {importVersionWarning && (
        <div className="shrink-0 border-b border-[var(--color-border)]/60 bg-[var(--color-surface)] px-4 py-2 sm:px-6">
          <ImportedBuildVersionWarning
            mismatch={importVersionWarning}
            warningLabel={buildLibraryLabels.importedVersionWarning}
            errorLabel={buildLibraryLabels.importedVersionMismatchError}
            dismissLabel={buildLibraryLabels.dismissImportedVersionWarning}
            onDismiss={() => setImportVersionWarning(null)}
          />
        </div>
      )}
      {droppedSkillsNotice && (
        <div className="shrink-0 border-b border-[var(--color-border)]/60 bg-[var(--color-surface)] px-4 py-2 sm:px-6">
          <ImportNotice
            level="warning"
            message={droppedSkillsNotice}
            dismissLabel={buildLibraryLabels.dismissImportedSkillsDropped}
            onDismiss={() => setDroppedSkillIds([])}
          />
        </div>
      )}
      <LayoutRenderer layout={layout} />
      <BugReportButton />
    </div>
  );
}
