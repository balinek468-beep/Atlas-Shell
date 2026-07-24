import type { AtlasShellApi } from "../preload/preload";

declare global {
  interface Window {
    atlasShell: AtlasShellApi;
  }
}

export {};
