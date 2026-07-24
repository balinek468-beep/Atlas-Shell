import { useCallback, useEffect, useState } from "react";
import type { CleanupMode, CleanupResult, CleanupScan } from "../../../types/shell";
import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";

const formatBytes = (bytes: number) => {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
};

const modes: Array<{ id: CleanupMode; label: string; detail: string }> = [
  { id: "safe", label: "Safe", detail: "Older than 7 days" },
  { id: "standard", label: "Standard", detail: "Older than 24 hours" },
  { id: "thorough", label: "Thorough", detail: "Older than 1 hour" }
];

export function StorageCleanupDialog({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<CleanupMode>("safe");
  const [scan, setScan] = useState<CleanupScan | null>(null);
  const [result, setResult] = useState<CleanupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const analyze = useCallback(async (nextMode: CleanupMode) => {
    setBusy(true);
    setError(null);
    setResult(null);
    setConfirming(false);
    try { setScan(await window.atlasShell.scanCleanup(nextMode)); }
    catch (scanError) { setScan(null); setError(scanError instanceof Error ? scanError.message : String(scanError)); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => { void analyze(mode); }, [analyze, mode]);

  const clean = async () => {
    setBusy(true);
    setError(null);
    try {
      const nextResult = await window.atlasShell.runCleanup(mode);
      setResult(nextResult);
      setConfirming(false);
      setScan(await window.atlasShell.scanCleanup(mode));
    } catch (cleanupError) {
      setError(cleanupError instanceof Error ? cleanupError.message : String(cleanupError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && !busy && onClose()}>
      <GlassSurface level={3} className="cleanup-dialog" role="dialog" ariaLabel="Temporary file cleanup">
        <header className="cleanup-dialog__header">
          <div><p className="eyebrow">Local storage</p><h2>Temporary File Cleanup</h2><p>Only fixed Windows temporary locations are scanned. Locked and recent files are skipped.</p></div>
          <button className="icon-command" aria-label="Close cleanup" title="Close" disabled={busy} onClick={onClose}>×</button>
        </header>

        <div className="cleanup-modes" aria-label="Cleanup mode">
          {modes.map(item => (
            <button key={item.id} className={mode === item.id ? "is-active" : ""} disabled={busy} onClick={() => setMode(item.id)}>
              <strong>{item.label}</strong><span>{item.detail}</span>
            </button>
          ))}
        </div>

        <section className="cleanup-summary" aria-live="polite">
          <div><span>Reclaimable</span><strong>{busy && !scan ? "Analyzing..." : formatBytes(scan?.eligibleBytes ?? 0)}</strong></div>
          <div><span>Eligible files</span><strong>{scan?.eligibleFiles ?? 0}</strong></div>
          <div><span>Minimum age</span><strong>{scan ? scan.minimumAgeHours >= 24 ? `${Math.round(scan.minimumAgeHours / 24)} days` : `${scan.minimumAgeHours} hours` : "--"}</strong></div>
        </section>

        <div className="cleanup-locations">
          {scan?.locations.map(location => (
            <div key={location.id}>
              <span className="cleanup-location__mark" aria-hidden="true" />
              <div><strong>{location.label}</strong><small title={location.path}>{location.path}</small></div>
              <span>{location.eligibleFiles} files · {formatBytes(location.eligibleBytes)}</span>
            </div>
          ))}
          {busy && !scan ? <p className="muted">Scanning allowlisted temporary folders...</p> : null}
        </div>

        {result ? <div className="cleanup-result"><strong>{result.message}</strong><span>{formatBytes(result.freedBytes)} reclaimed · {result.skippedFiles} locked or changed files skipped</span></div> : null}
        {error ? <div className="cleanup-error" role="alert">{error}</div> : null}

        <footer className="cleanup-dialog__footer">
          <span>{scan?.locations.some(location => location.truncated) ? "Scan limit reached; results are partial." : "Recent and active temporary files remain untouched."}</span>
          <div>
            <GlassButton tone="quiet" disabled={busy} onClick={() => void analyze(mode)}>Analyze again</GlassButton>
            {confirming ? (
              <><GlassButton tone="quiet" disabled={busy} onClick={() => setConfirming(false)}>Cancel</GlassButton><GlassButton tone="danger" disabled={busy} onClick={() => void clean()}>{busy ? "Cleaning..." : "Confirm cleanup"}</GlassButton></>
            ) : <GlassButton disabled={busy || !scan?.eligibleFiles} onClick={() => setConfirming(true)}>Clean {formatBytes(scan?.eligibleBytes ?? 0)}</GlassButton>}
          </div>
        </footer>
      </GlassSurface>
    </div>
  );
}
