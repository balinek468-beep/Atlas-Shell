import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import net, { type Socket } from "node:net";
import path from "node:path";
import type { NativeHostState } from "../../types/shell";

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timeout: NodeJS.Timeout;
};

type NativeEnvelope = {
  id?: string;
  ok?: boolean;
  result?: unknown;
  error?: string;
  event?: string;
  payload?: unknown;
};

export class NativeHostClient extends EventEmitter {
  private readonly pipeName = `atlas-shell-${process.pid}`;
  private readonly pipePath = `\\\\.\\pipe\\${this.pipeName}`;
  private child: ChildProcess | null = null;
  private socket: Socket | null = null;
  private pending = new Map<string, PendingRequest>();
  private sequence = 0;
  private buffer = "";
  private stopping = false;
  private connecting = false;
  private restoreOnNextStart = false;
  private state: NativeHostState = {
    connection: "starting",
    version: null,
    runtime: null,
    pipeSecurity: null,
    globalShortcuts: {},
    lastError: null
  };

  get status(): NativeHostState {
    return this.state;
  }

  get connected(): boolean {
    return Boolean(this.socket && !this.socket.destroyed && this.state.connection === "connected");
  }

  async start(restoreTaskbar = false): Promise<void> {
    this.restoreOnNextStart ||= restoreTaskbar;
    this.stopping = false;
    this.updateState({ connection: "starting", lastError: null });
    this.spawnHost();
    await this.connectWithRetry(40);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    try {
      if (this.connected) await this.request("host.shutdown", {}, 10 * 60 * 1000);
    } catch {
      // Parent-process monitoring in the host remains the final recovery path.
    }
    this.socket?.destroy();
    this.socket = null;
    if (child && !(await this.waitForChildExit(child, 5000))) {
      child.kill();
      await this.waitForChildExit(child, 700);
    }
    this.child = null;
    this.rejectPending(new Error("Native host stopped."));
  }

  async request<T>(command: string, payload: unknown = {}, timeoutMs = 15000): Promise<T> {
    if (!this.socket || this.socket.destroyed || !this.connected) throw new Error("ATLAS Windows Host is unavailable.");
    const id = `${Date.now().toString(36)}-${++this.sequence}`;
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Native host request timed out: ${command}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timeout });
      this.socket?.write(`${JSON.stringify({ id, command, payload })}\n`, "utf8", (error) => {
        if (!error) return;
        clearTimeout(timeout);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  private spawnHost() {
    if (process.platform !== "win32" || this.child) return;
    const executable = this.resolveExecutable();
    if (!executable) {
      this.updateState({ connection: "unavailable", lastError: "Native host executable was not found. Run npm run native:build." });
      return;
    }
    const args = ["--pipe-name", this.pipeName, "--parent-pid", String(process.pid)];
    if (this.restoreOnNextStart) args.push("--restore-taskbar");
    this.restoreOnNextStart = false;
    const child = spawn(executable, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    child.stdout?.on("data", (data) => console.info("[windows-host]", String(data).trim()));
    child.stderr?.on("data", (data) => console.error("[windows-host]", String(data).trim()));
    child.on("exit", (code, signal) => {
      this.child = null;
      this.socket?.destroy();
      this.socket = null;
      if (this.stopping) return;
      this.updateState({ connection: "degraded", lastError: `Native host exited (${code ?? signal ?? "unknown"}). Reconnecting.` });
      setTimeout(() => {
        if (this.stopping) return;
        this.spawnHost();
        void this.connectWithRetry(40);
      }, 900);
    });
    child.on("error", (error) => {
      this.updateState({ connection: "unavailable", lastError: error.message });
    });
  }

  private resolveExecutable(): string | null {
    const candidates = app.isPackaged
      ? [path.join(process.resourcesPath, "native-host", "AtlasShell.WindowsHost.exe")]
      : [
          path.join(process.cwd(), "native", "AtlasShell.WindowsHost", "bin", "Debug", "net10.0-windows", "AtlasShell.WindowsHost.exe"),
          path.join(process.cwd(), "native", "publish", "AtlasShell.WindowsHost.exe")
        ];
    return candidates.find((candidate) => existsSync(candidate)) ?? null;
  }

  private async connectWithRetry(attempts: number): Promise<void> {
    if (this.connecting || this.connected || this.stopping) return;
    this.connecting = true;
    try {
      for (let attempt = 0; attempt < attempts && !this.stopping; attempt++) {
        try {
          await this.connectOnce();
          return;
        } catch (error) {
          if (attempt === attempts - 1) {
            this.updateState({ connection: "degraded", lastError: error instanceof Error ? error.message : String(error) });
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }
    } finally {
      this.connecting = false;
    }
  }

  private connectOnce(): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(this.pipePath);
      const fail = (error: Error) => {
        socket.destroy();
        reject(error);
      };
      socket.once("error", fail);
      socket.once("connect", () => {
        socket.removeListener("error", fail);
        this.socket?.destroy();
        this.socket = socket;
        this.buffer = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => this.onData(chunk));
        socket.on("error", (error) => this.onDisconnect(error));
        socket.on("close", () => this.onDisconnect(new Error("Native host pipe disconnected.")));
        this.updateState({ connection: "connected", lastError: null });
        resolve();
      });
    });
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    while (true) {
      const newline = this.buffer.indexOf("\n");
      if (newline < 0) break;
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      try {
        const envelope = JSON.parse(line) as NativeEnvelope;
        if (envelope.event) {
          if (envelope.event === "host.ready" && envelope.payload && typeof envelope.payload === "object") {
            const status = envelope.payload as Record<string, unknown>;
            this.updateState({
              connection: "connected",
              version: typeof status.version === "string" ? status.version : null,
              runtime: typeof status.runtime === "string" ? status.runtime : null,
              pipeSecurity: typeof status.pipeSecurity === "string" ? status.pipeSecurity : null,
              globalShortcuts: (status.globalShortcuts as Record<string, boolean>) ?? {},
              lastError: typeof status.lastError === "string" ? status.lastError : null
            });
          }
          this.emit("event", envelope.event, envelope.payload);
          continue;
        }
        if (!envelope.id) continue;
        const pending = this.pending.get(envelope.id);
        if (!pending) continue;
        clearTimeout(pending.timeout);
        this.pending.delete(envelope.id);
        if (envelope.ok) pending.resolve(envelope.result);
        else pending.reject(new Error(envelope.error || "Native host request failed."));
      } catch (error) {
        console.error("[windows-host protocol]", error);
      }
    }
  }

  private onDisconnect(error: Error) {
    if (this.stopping || !this.socket) return;
    const disconnectedSocket = this.socket;
    this.socket = null;
    disconnectedSocket.destroy();
    this.rejectPending(error);
    this.updateState({ connection: "reconnecting", lastError: error.message });
    void this.connectWithRetry(40).catch(() => undefined);
  }

  private rejectPending(error: Error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
      const finish = (exited: boolean) => {
        clearTimeout(timeout);
        child.removeListener("exit", onExit);
        resolve(exited);
      };
      const onExit = () => finish(true);
      const timeout = setTimeout(() => finish(false), timeoutMs);
      child.once("exit", onExit);
    });
  }

  private updateState(patch: Partial<NativeHostState>) {
    this.state = { ...this.state, ...patch };
    this.emit("status", this.state);
  }
}
