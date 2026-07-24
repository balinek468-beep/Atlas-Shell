import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ShellSettings, TaskbarRuntimeState } from "../../types/shell";
import type { NativeHostClient } from "./nativeHostClient";

export class TaskbarService {
  private hiddenByShell = false;
  private windowsTaskbarVisible = true;
  private recoveryArmed = false;
  private temporaryWindowsTrayMode = false;

  constructor(
    private readonly nativeHost: NativeHostClient,
    private readonly recoveryFlagPath: string
  ) {}

  get canControlTaskbar(): boolean {
    return process.platform === "win32" && this.nativeHost.status.connection === "connected";
  }

  get state(): TaskbarRuntimeState {
    return {
      hidden: this.hiddenByShell,
      windowsTaskbarVisible: this.windowsTaskbarVisible,
      recoveryArmed: this.recoveryArmed,
      temporaryWindowsTrayMode: this.temporaryWindowsTrayMode
    };
  }

  async hasUncleanRecoveryFlag(): Promise<boolean> {
    try {
      const raw = await readFile(this.recoveryFlagPath, "utf8");
      const data = JSON.parse(raw) as { hidden?: boolean };
      this.recoveryArmed = data.hidden === true;
      return this.recoveryArmed;
    } catch {
      this.recoveryArmed = false;
      return false;
    }
  }

  async applyPreference(settings: ShellSettings, shellReady: boolean): Promise<string> {
    if (!settings.hideWindowsTaskbar) {
      await this.restoreTaskbar();
      return "Windows taskbar is available.";
    }
    if (!shellReady) return "Custom Taskbar Mode is waiting for the ATLAS taskbar to become ready.";
    if (!this.nativeHost.connected) return "Custom Taskbar Mode is unavailable while the native host is disconnected.";
    await this.armRecovery("custom_taskbar_mode");
    try {
      await this.nativeHost.request("taskbar.set", { hide: true });
      this.hiddenByShell = true;
      this.windowsTaskbarVisible = false;
      this.temporaryWindowsTrayMode = false;
      return "Custom Taskbar Mode enabled. Ctrl+Alt+Shift+F12 restores Windows.";
    } catch (error) {
      await this.clearRecoveryFlag();
      throw error;
    }
  }

  async restoreTaskbar(): Promise<boolean> {
    const wasHiddenByShell = this.hiddenByShell;
    let restored = false;
    try {
      if (this.nativeHost.connected) {
        const result = await this.nativeHost.request<{ restored: boolean }>("taskbar.restore", {}, 3500);
        restored = result.restored;
      }
    } catch {
      restored = false;
    }
    this.hiddenByShell = false;
    if (restored) this.windowsTaskbarVisible = true;
    else if (wasHiddenByShell) this.windowsTaskbarVisible = false;
    if (restored) await this.clearRecoveryFlag();
    return restored;
  }

  async showWindowsTrayTemporarily(): Promise<boolean> {
    const restored = await this.restoreTaskbar();
    if (restored) this.temporaryWindowsTrayMode = true;
    return restored;
  }

  async returnToAtlasTaskbar(settings: ShellSettings, shellReady: boolean): Promise<string> {
    if (!settings.hideWindowsTaskbar) {
      this.temporaryWindowsTrayMode = false;
      return "Custom Taskbar Mode is disabled in Shell Settings.";
    }
    const message = await this.applyPreference(settings, shellReady);
    this.temporaryWindowsTrayMode = false;
    return message;
  }

  async markEmergencyRecoveryActive(trigger: string): Promise<void> {
    await this.armRecovery(trigger);
  }

  disableCustomTaskbarMode(): void {
    this.hiddenByShell = false;
    this.temporaryWindowsTrayMode = false;
  }

  wasHiddenByShell(): boolean {
    return this.hiddenByShell;
  }

  private async armRecovery(trigger: string) {
    await mkdir(path.dirname(this.recoveryFlagPath), { recursive: true });
    await writeFile(this.recoveryFlagPath, JSON.stringify({ hidden: true, armedAt: Date.now(), ownerPid: process.pid, trigger }), "utf8");
    this.recoveryArmed = true;
  }

  private async clearRecoveryFlag() {
    try {
      await rm(this.recoveryFlagPath, { force: true });
      this.recoveryArmed = false;
    } catch {
      this.recoveryArmed = true;
    }
  }
}
