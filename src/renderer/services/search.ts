import type { ShellShortcut } from "../../types/shell";

const normalize = (value: string) => value.trim().toLowerCase();

export const rankShortcuts = (
  shortcuts: ShellShortcut[],
  query: string,
  pinnedIds: string[],
  recentIds: string[]
): ShellShortcut[] => {
  const needle = normalize(query);
  const visible = shortcuts.filter((shortcut) => !shortcut.hidden);

  if (!needle) {
    return visible.sort((left, right) => {
      const leftPinned = pinnedIds.includes(left.id) ? 0 : 1;
      const rightPinned = pinnedIds.includes(right.id) ? 0 : 1;
      return leftPinned - rightPinned || left.position.row - right.position.row || left.position.column - right.position.column;
    });
  }

  return visible
    .map((shortcut) => {
      const name = normalize(shortcut.name);
      const score =
        name === needle
          ? 0
          : name.startsWith(needle)
            ? 1
            : pinnedIds.includes(shortcut.id)
              ? 2
              : recentIds.includes(shortcut.id)
                ? 3
                : name.includes(needle)
                  ? 4
                  : 99;
      return { shortcut, score };
    })
    .filter((entry) => entry.score < 99)
    .sort((left, right) => left.score - right.score || left.shortcut.name.localeCompare(right.shortcut.name))
    .map((entry) => entry.shortcut);
};
