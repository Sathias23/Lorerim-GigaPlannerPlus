import { ImportNotice } from "@/components/ImportNotice";
import {
  formatImportedBuildVersionWarning,
  type ImportedBuildVersionMismatch,
} from "@/lib/modpackVersion";

interface ImportedBuildVersionWarningProps {
  mismatch: ImportedBuildVersionMismatch;
  warningLabel: string;
  errorLabel: string;
  dismissLabel: string;
  onDismiss: () => void;
  className?: string;
}

export function ImportedBuildVersionWarning({
  mismatch,
  warningLabel,
  errorLabel,
  dismissLabel,
  onDismiss,
  className,
}: ImportedBuildVersionWarningProps) {
  return (
    <ImportNotice
      level={mismatch.level}
      message={formatImportedBuildVersionWarning(
        mismatch.level === "error" ? errorLabel : warningLabel,
        mismatch,
      )}
      dismissLabel={dismissLabel}
      onDismiss={onDismiss}
      className={className}
    />
  );
}
