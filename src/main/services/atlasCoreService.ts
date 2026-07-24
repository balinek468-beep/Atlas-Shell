import type { AtlasCapabilities, AtlasConnectionSnapshot } from "../../types/shell";

const offlineCapabilities: AtlasCapabilities = {
  voice: false,
  memory: false,
  devices: false,
  tv: false,
  automation: false,
  intelligentSearch: false
};

const capabilityKeys = Object.keys(offlineCapabilities) as Array<keyof AtlasCapabilities>;

export class AtlasCoreService {
  async connect(endpoint: string): Promise<AtlasConnectionSnapshot> {
    const checkedAt = Date.now();
    try {
      const base = new URL(endpoint);
      if (!["http:", "https:"].includes(base.protocol)) throw new Error("ATLAS Core endpoint must use HTTP or HTTPS.");
      const statusUrl = new URL("/api/status", base);
      const response = await fetch(statusUrl, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(3500)
      });
      if (!response.ok) throw new Error(`ATLAS Core returned HTTP ${response.status}.`);
      const body = await response.json() as { capabilities?: Partial<AtlasCapabilities>; message?: string };
      const capabilities = capabilityKeys.reduce((result, key) => {
        result[key] = body.capabilities?.[key] === true;
        return result;
      }, { ...offlineCapabilities });
      return {
        state: "connected",
        capabilities,
        lastCheckedAt: checkedAt,
        message: typeof body.message === "string" && body.message.trim() ? body.message.trim() : "ATLAS Core connected"
      };
    } catch (error) {
      return {
        state: "offline",
        capabilities: offlineCapabilities,
        lastCheckedAt: checkedAt,
        message: error instanceof Error ? error.message : String(error)
      };
    }
  }
}
