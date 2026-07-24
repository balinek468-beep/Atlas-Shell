import { app, safeStorage } from "electron";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PublisherStatus, ShellNotification } from "../../types/shell";

const owner = "balinek468-beep";
const repo = "Atlas-Shell";
const repository = `${owner}/${repo}`;
const apiVersion = "2022-11-28";

type PublisherConfig = { sourceRoot: string };
type ReleaseInput = { version: string; title: string; notes: string; notificationMessage?: string };

export class PublisherService extends EventEmitter {
  private readonly configPath = path.join(app.getPath("userData"), "publisher-mode.json");
  private readonly tokenPath = path.join(app.getPath("userData"), "publisher-token.bin");
  private config: PublisherConfig | null = null;
  private busy = false;
  private message = "Publisher mode is disabled.";

  async initialize(developmentRoot?: string): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.configPath, "utf8")) as PublisherConfig;
      if (parsed.sourceRoot && path.isAbsolute(parsed.sourceRoot)) this.config = parsed;
    } catch {
      if (developmentRoot && existsSync(path.join(developmentRoot, "package.json"))) {
        this.config = { sourceRoot: developmentRoot };
      }
    }
    this.message = this.config ? "Publisher mode ready." : "Publisher mode is disabled on this computer.";
  }

  get status(): PublisherStatus {
    return {
      enabled: Boolean(this.config),
      tokenConfigured: existsSync(this.tokenPath),
      sourceRoot: this.config?.sourceRoot ?? null,
      repository,
      busy: this.busy,
      message: this.message
    };
  }

  async saveToken(token: string): Promise<PublisherStatus> {
    if (!this.config) throw new Error("Publisher mode is not enabled on this computer.");
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption is unavailable.");
    const normalized = token.trim();
    if (!normalized.startsWith("github_pat_") && !normalized.startsWith("ghp_")) throw new Error("Enter a GitHub personal access token.");
    const response = await this.github("/repos/balinek468-beep/Atlas-Shell", { token: normalized });
    if (!response.ok) throw new Error(`GitHub rejected the token (${response.status}).`);
    await writeFile(this.tokenPath, safeStorage.encryptString(normalized), { mode: 0o600 });
    this.message = "GitHub token verified and encrypted for this Windows account.";
    this.emitStatus();
    return this.status;
  }

  async publishNotification(input: Pick<ShellNotification, "title" | "message" | "level">): Promise<ShellNotification> {
    const token = await this.readToken();
    const current = await this.readRemoteNotifications(token);
    const notification: ShellNotification = {
      id: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      source: "developer",
      level: input.level,
      title: input.title.trim(),
      message: input.message.trim(),
      time: Date.now(),
      read: false
    };
    const payload = {
      schemaVersion: 1,
      notifications: [notification, ...current.notifications].slice(0, 100)
    };
    const response = await this.github(`/repos/${repository}/contents/notifications.json`, {
      token,
      method: "PUT",
      body: {
        message: `Publish developer notification: ${notification.title}`,
        content: Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8").toString("base64"),
        sha: current.sha,
        branch: "main"
      }
    });
    if (!response.ok) throw new Error(`GitHub notification publish failed (${response.status}): ${await response.text()}`);
    this.message = "Developer notification published.";
    this.emitStatus();
    return notification;
  }

  async publishRelease(input: ReleaseInput): Promise<{ releaseUrl: string }> {
    if (!this.config) throw new Error("Publisher mode is not enabled.");
    if (this.busy) throw new Error("A release is already being prepared.");
    const token = await this.readToken();
    const root = this.config.sourceRoot;
    this.busy = true;
    try {
      this.setMessage("Synchronizing source with GitHub...");
      await this.run("git.exe", ["pull", "--ff-only", "origin", "main"], root, token);
      this.setMessage(`Setting version ${input.version}...`);
      await this.run("npm.cmd", ["version", input.version, "--no-git-tag-version"], root);
      this.setMessage("Building Windows installer and update metadata...");
      await this.run("npm.cmd", ["run", "pack:installer"], root);
      this.setMessage("Committing release source...");
      await this.run("git.exe", ["add", "-A"], root);
      await this.run("git.exe", ["commit", "-m", `Release v${input.version}`], root);
      await this.run("git.exe", ["push", "origin", "main"], root, token);

      this.setMessage("Creating GitHub Release...");
      const releaseResponse = await this.github(`/repos/${repository}/releases`, {
        token,
        method: "POST",
        body: {
          tag_name: `v${input.version}`,
          target_commitish: "main",
          name: input.title.trim() || `ATLAS Shell ${input.version}`,
          body: input.notes.trim(),
          draft: false,
          prerelease: false
        }
      });
      if (!releaseResponse.ok) throw new Error(`GitHub release creation failed (${releaseResponse.status}): ${await releaseResponse.text()}`);
      const release = await releaseResponse.json() as { id: number; html_url: string };
      const dist = path.join(root, "dist");
      const assetPaths = [
        path.join(dist, `ATLAS-Shell-${input.version}-setup.exe`),
        path.join(dist, `ATLAS-Shell-${input.version}-setup.exe.blockmap`),
        path.join(dist, "latest.yml")
      ];
      for (const assetPath of assetPaths) {
        if (!existsSync(assetPath)) throw new Error(`Release asset is missing: ${assetPath}`);
        this.setMessage(`Uploading ${path.basename(assetPath)}...`);
        await this.uploadAsset(release.id, assetPath, token);
      }
      if (input.notificationMessage?.trim()) {
        await this.publishNotification({
          title: input.title.trim() || `ATLAS Shell ${input.version}`,
          message: input.notificationMessage.trim(),
          level: "success"
        });
      }
      this.setMessage(`Release v${input.version} published.`);
      return { releaseUrl: release.html_url };
    } finally {
      this.busy = false;
      this.emitStatus();
    }
  }

  private async readToken(): Promise<string> {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows credential encryption is unavailable.");
    try {
      return safeStorage.decryptString(await readFile(this.tokenPath));
    } catch {
      throw new Error("Publisher token is not configured.");
    }
  }

  private async readRemoteNotifications(token: string): Promise<{ notifications: ShellNotification[]; sha?: string }> {
    const response = await this.github(`/repos/${repository}/contents/notifications.json?ref=main`, { token });
    if (response.status === 404) return { notifications: [] };
    if (!response.ok) throw new Error(`GitHub notifications could not be loaded (${response.status}).`);
    const body = await response.json() as { content: string; sha: string };
    const parsed = JSON.parse(Buffer.from(body.content.replace(/\n/g, ""), "base64").toString("utf8")) as { notifications?: ShellNotification[] };
    return { notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [], sha: body.sha };
  }

  private async uploadAsset(releaseId: number, assetPath: string, token: string): Promise<void> {
    const name = path.basename(assetPath);
    const response = await fetch(`https://uploads.github.com/repos/${repository}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: this.headers(token, "application/octet-stream"),
      body: await readFile(assetPath)
    });
    if (!response.ok) throw new Error(`Uploading ${name} failed (${response.status}): ${await response.text()}`);
  }

  private github(endpoint: string, options: { token: string; method?: string; body?: unknown }): Promise<Response> {
    return fetch(`https://api.github.com${endpoint}`, {
      method: options.method ?? "GET",
      headers: this.headers(options.token, "application/vnd.github+json"),
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
  }

  private headers(token: string, accept: string): Record<string, string> {
    return {
      accept,
      authorization: `Bearer ${token}`,
      "x-github-api-version": apiVersion,
      "user-agent": "ATLAS-Shell-Publisher"
    };
  }

  private run(executable: string, args: string[], cwd: string, token?: string): Promise<void> {
    const environment = { ...process.env };
    if (token) {
      const encoded = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
      environment.GIT_CONFIG_COUNT = "1";
      environment.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
      environment.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${encoded}`;
    }
    return new Promise((resolve, reject) => {
      const child = spawn(executable, args, { cwd, env: environment, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      child.stdout?.on("data", data => { output += String(data); });
      child.stderr?.on("data", data => { output += String(data); });
      child.once("error", reject);
      child.once("exit", code => code === 0 ? resolve() : reject(new Error(`${executable} ${args[0]} failed (${code}). ${output.slice(-3000)}`)));
    });
  }

  private setMessage(message: string): void {
    this.message = message;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.emit("status", this.status);
  }
}
