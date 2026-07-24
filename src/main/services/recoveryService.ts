import { mkdir, appendFile } from "node:fs/promises";
import path from "node:path";
import type { ShellRecoveryEntry } from "../../types/shell";

export class RecoveryService {
  constructor(private readonly logPath: string) {}

  get path(): string {
    return this.logPath;
  }

  async write(entry: ShellRecoveryEntry): Promise<void> {
    await mkdir(path.dirname(this.logPath), { recursive: true });
    const line = `${new Date(entry.time).toISOString()} ${entry.reason} result=${entry.result ?? "completed"} taskbarRestoreAttempted=${entry.taskbarRestoreAttempted} taskbarRestored=${entry.taskbarRestored ?? entry.taskbarRestoreAttempted} windowHidden=${entry.windowHidden}\n`;
    await appendFile(this.logPath, line, "utf8");
  }

  async writeMessage(message: string): Promise<void> {
    await mkdir(path.dirname(this.logPath), { recursive: true });
    await appendFile(this.logPath, `${new Date().toISOString()} ${message}\n`, "utf8");
  }
}
