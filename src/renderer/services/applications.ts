import type { DiscoveredApplication } from "../../types/shell";

const sourcePriority = (application: DiscoveredApplication) => {
  if (application.source === "manual") return 0;
  if (application.targetType === "startMenuShortcut") return 1;
  if (application.source.startsWith("app-paths")) return 2;
  if (application.targetType === "packaged") return 3;
  return 4;
};

export const groupApplicationsByIdentity = (applications: DiscoveredApplication[]): DiscoveredApplication[] => {
  const grouped = new Map<string, DiscoveredApplication>();
  for (const application of applications) {
    const current = grouped.get(application.identityKey);
    if (!current) {
      grouped.set(application.identityKey, application);
      continue;
    }
    const currentScore = (current.iconDataUrl ? 0 : 10) + sourcePriority(current);
    const candidateScore = (application.iconDataUrl ? 0 : 10) + sourcePriority(application);
    if (candidateScore < currentScore) grouped.set(application.identityKey, application);
  }
  const byDisplayName = new Map<string, DiscoveredApplication>();
  for (const application of grouped.values()) {
    const displayKey = application.displayName.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const current = byDisplayName.get(displayKey);
    if (!current) {
      byDisplayName.set(displayKey, application);
      continue;
    }
    const currentScore = (current.iconDataUrl ? 0 : 10) + sourcePriority(current);
    const candidateScore = (application.iconDataUrl ? 0 : 10) + sourcePriority(application);
    if (candidateScore < currentScore) byDisplayName.set(displayKey, application);
  }
  return Array.from(byDisplayName.values()).sort((left, right) => left.displayName.localeCompare(right.displayName));
};
