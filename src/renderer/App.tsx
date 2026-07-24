import { useEffect } from "react";
import { ShellRoot } from "./ShellRoot";
import { FileManagerRoot } from "./features/files/FileManagerRoot";
import { useShellStore } from "./stores/shellStore";

export default function App() {
  if (new URLSearchParams(window.location.search).get("window") === "file-manager") return <FileManagerRoot />;
  return <ShellApplication />;
}

function ShellApplication() {
  const initialize = useShellStore((state) => state.initialize);
  const snapshot = useShellStore((state) => state.snapshot);
  const bootError = useShellStore((state) => state.bootError);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  if (bootError) {
    return (
      <main className="boot-shell boot-shell--error">
        <div className="boot-shell__mark">ATLAS</div>
        <h1>Shell startup paused</h1>
        <p>{bootError}</p>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="boot-shell">
        <div className="boot-shell__mark">ATLAS</div>
        <p>Preparing local Shell...</p>
      </main>
    );
  }

  return <ShellRoot />;
}
