import { lstat, readdir, rmdir, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CleanupLocationResult, CleanupMode, CleanupResult, CleanupScan } from "../../types/shell";

type CleanupRoot = { id: string; label: string; rootPath: string };
type Candidate = { path: string; size: number };
type RootScan = CleanupLocationResult & { candidates: Candidate[]; directories: string[] };

const modeAgeMs: Record<CleanupMode, number> = {
  safe: 7 * 24 * 60 * 60 * 1000,
  standard: 24 * 60 * 60 * 1000,
  thorough: 60 * 60 * 1000
};

const isWithinRoot = (rootPath: string, candidatePath: string): boolean => {
  const root = path.resolve(rootPath).toLocaleLowerCase();
  const candidate = path.resolve(candidatePath).toLocaleLowerCase();
  return candidate.startsWith(`${root}${path.sep}`);
};

export class CleanupService {
  private roots(mode: CleanupMode): CleanupRoot[] {
    const roots: CleanupRoot[] = [{ id: "user-temp", label: "User temporary files", rootPath: os.tmpdir() }];
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) roots.push({ id: "crash-dumps", label: "Application crash dumps", rootPath: path.join(localAppData, "CrashDumps") });
    const windowsRoot = process.env.WINDIR;
    if (windowsRoot && mode !== "safe") roots.push({ id: "windows-temp", label: "Windows temporary files", rootPath: path.join(windowsRoot, "Temp") });
    return Array.from(new Map(roots.map(root => [path.resolve(root.rootPath).toLocaleLowerCase(), root])).values());
  }

  private async scanRoot(root: CleanupRoot, cutoff: number): Promise<RootScan> {
    const candidates: Candidate[] = [];
    const directories: string[] = [];
    const pending = [root.rootPath];
    let scannedFiles = 0;
    let skippedFiles = 0;
    let truncated = false;

    while (pending.length) {
      if (scannedFiles + directories.length >= 100_000) {
        truncated = true;
        break;
      }
      const directory = pending.pop()!;
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch {
        skippedFiles += 1;
        continue;
      }
      for (const entry of entries) {
        const fullPath = path.join(directory, entry.name);
        if (!isWithinRoot(root.rootPath, fullPath)) {
          skippedFiles += 1;
          continue;
        }
        let stat;
        try {
          stat = await lstat(fullPath);
        } catch {
          skippedFiles += 1;
          continue;
        }
        if (stat.isSymbolicLink()) {
          skippedFiles += 1;
          continue;
        }
        if (stat.isDirectory()) {
          directories.push(fullPath);
          pending.push(fullPath);
          continue;
        }
        if (!stat.isFile()) continue;
        scannedFiles += 1;
        if (stat.mtimeMs < cutoff) candidates.push({ path: fullPath, size: stat.size });
      }
    }

    return {
      id: root.id,
      label: root.label,
      path: root.rootPath,
      scannedFiles,
      eligibleFiles: candidates.length,
      eligibleBytes: candidates.reduce((total, candidate) => total + candidate.size, 0),
      skippedFiles,
      truncated,
      candidates,
      directories
    };
  }

  private async collect(mode: CleanupMode): Promise<RootScan[]> {
    const cutoff = Date.now() - modeAgeMs[mode];
    return Promise.all(this.roots(mode).map(root => this.scanRoot(root, cutoff)));
  }

  async scan(mode: CleanupMode): Promise<CleanupScan> {
    const locations = await this.collect(mode);
    return {
      mode,
      minimumAgeHours: Math.round(modeAgeMs[mode] / 3_600_000),
      locations: locations.map(({ candidates: _candidates, directories: _directories, ...location }) => location),
      eligibleFiles: locations.reduce((total, location) => total + location.eligibleFiles, 0),
      eligibleBytes: locations.reduce((total, location) => total + location.eligibleBytes, 0),
      scannedAt: Date.now()
    };
  }

  async clean(mode: CleanupMode): Promise<CleanupResult> {
    const cutoff = Date.now() - modeAgeMs[mode];
    const locations = await this.collect(mode);
    let deletedFiles = 0;
    let freedBytes = 0;
    let skippedFiles = 0;

    for (const location of locations) {
      for (const candidate of location.candidates) {
        if (!isWithinRoot(location.path, candidate.path)) {
          skippedFiles += 1;
          continue;
        }
        try {
          const stat = await lstat(candidate.path);
          if (!stat.isFile() || stat.isSymbolicLink() || stat.mtimeMs >= cutoff) {
            skippedFiles += 1;
            continue;
          }
          await unlink(candidate.path);
          deletedFiles += 1;
          freedBytes += stat.size;
        } catch {
          skippedFiles += 1;
        }
      }
      for (const directory of location.directories.sort((left, right) => right.length - left.length)) {
        if (!isWithinRoot(location.path, directory)) continue;
        try { await rmdir(directory); } catch { }
      }
    }

    return {
      mode,
      deletedFiles,
      freedBytes,
      skippedFiles,
      completedAt: Date.now(),
      message: deletedFiles ? `Removed ${deletedFiles} temporary files.` : "No eligible temporary files needed removal."
    };
  }
}
