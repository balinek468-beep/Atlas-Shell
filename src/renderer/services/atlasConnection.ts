import type { AtlasCapabilities, AtlasConnectionSnapshot } from "../../types/shell";

const offlineCapabilities: AtlasCapabilities = {
  voice: false,
  memory: false,
  devices: false,
  tv: false,
  automation: false,
  intelligentSearch: false
};

export class AtlasConnectionService {
  private state: AtlasConnectionSnapshot = {
    state: "offline",
    capabilities: offlineCapabilities,
    lastCheckedAt: null,
    message: "Shell running locally"
  };

  getState(): AtlasConnectionSnapshot {
    return this.state;
  }

  async connect(): Promise<AtlasConnectionSnapshot> {
    this.state = {
      state: "offline",
      capabilities: offlineCapabilities,
      lastCheckedAt: Date.now(),
      message: "ATLAS Core is not connected. Local Shell actions remain available."
    };
    return this.state;
  }

  disconnect(): AtlasConnectionSnapshot {
    this.state = {
      state: "offline",
      capabilities: offlineCapabilities,
      lastCheckedAt: Date.now(),
      message: "Shell running locally"
    };
    return this.state;
  }

  getCapabilities(): AtlasCapabilities {
    return this.state.capabilities;
  }
}

export const atlasConnectionService = new AtlasConnectionService();
