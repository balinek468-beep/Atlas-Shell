import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import type { FileManagerDrive, FileManagerEntry, FileManagerHome, FileOperation, ShellSnapshot } from "../../../types/shell";
import { GlassButton } from "../../components/glass/GlassButton";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";

type ClipboardState = { mode: "copy" | "move"; paths: string[] } | null;
type InputDialog = { type: "create"; title: string; value: string } | { type: "rename"; title: string; value: string; source: string };
type DeleteDialog = { paths: string[]; permanent: boolean };

const describeError = (error: unknown) => error instanceof Error ? error.message : String(error);
const parentPath = (input: string) => {
  const trimmed = input.replace(/[\\/]+$/, "");
  if (/^[A-Za-z]:$/.test(trimmed)) return `${trimmed}\\`;
  const split = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (split <= 2) return `${trimmed.slice(0, 2)}\\`;
  return trimmed.slice(0, split);
};
const formatBytes = (value: number) => {
  if (value <= 0) return "--";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
};

export function FileManagerRoot() {
  const [snapshot, setSnapshot] = useState<ShellSnapshot | null>(null);
  const [home, setHome] = useState<FileManagerHome | null>(null);
  const [drives, setDrives] = useState<FileManagerDrive[]>([]);
  const [entries, setEntries] = useState<FileManagerEntry[]>([]);
  const [currentPath, setCurrentPath] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [selected, setSelected] = useState<string[]>([]);
  const [clipboard, setClipboard] = useState<ClipboardState>(null);
  const [includeHidden, setIncludeHidden] = useState(() => window.localStorage.getItem("atlas-files:include-hidden") !== "false");
  const [view, setView] = useState<"list" | "compact" | "grid">(() => (window.localStorage.getItem("atlas-files:view") as "list" | "compact" | "grid" | null) ?? "list");
  const [filter, setFilter] = useState<"all" | "folders" | "files">("all");
  const [sort, setSort] = useState<"name" | "modified" | "size">("name");
  const [sortDirection, setSortDirection] = useState<"ascending" | "descending">("ascending");
  const [inspectorOpen, setInspectorOpen] = useState(() => window.localStorage.getItem("atlas-files:inspector") !== "false");
  const [dropActive, setDropActive] = useState(false);
  const [query, setQuery] = useState("");
  const [addressEditing, setAddressEditing] = useState(false);
  const [addressValue, setAddressValue] = useState("");
  const [status, setStatus] = useState("Preparing local files...");
  const [inputDialog, setInputDialog] = useState<InputDialog | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<DeleteDialog | null>(null);

  const loadDirectory = useCallback(async (path: string) => {
    try {
      setStatus("Loading folder...");
      const next = await window.atlasShell.listDirectory(path, includeHidden);
      setEntries(next);
      setSelected([]);
      setStatus(`${next.length} items`);
    } catch (error) {
      setStatus(describeError(error));
    }
  }, [includeHidden]);

  const navigate = useCallback((path: string, recordHistory = true) => {
    setCurrentPath(path);
    if (recordHistory) {
      setHistory(previous => [...previous.slice(0, historyIndex + 1), path]);
      setHistoryIndex(index => index + 1);
    }
  }, [historyIndex]);

  useEffect(() => {
    let unsubscribe: () => void = () => undefined;
    void Promise.all([window.atlasShell.ready("file-manager"), window.atlasShell.getFileHome(), window.atlasShell.getDrives()])
      .then(([nextSnapshot, nextHome, nextDrives]) => {
        setSnapshot(nextSnapshot); setHome(nextHome); setDrives(nextDrives);
        setHistory([nextHome.homePath]); setHistoryIndex(0); setCurrentPath(nextHome.homePath);
        unsubscribe = window.atlasShell.onEvent(event => {
          if (event.type === "state" || event.type === "runtime") setSnapshot(event.snapshot);
          if (event.type === "file-progress") setStatus(event.message);
        });
      })
      .catch(error => setStatus(describeError(error)));
    return () => unsubscribe();
  }, []);

  useEffect(() => { if (currentPath) void loadDirectory(currentPath); }, [currentPath, includeHidden, loadDirectory]);
  useEffect(() => { window.localStorage.setItem("atlas-files:include-hidden", String(includeHidden)); }, [includeHidden]);
  useEffect(() => { window.localStorage.setItem("atlas-files:view", view); }, [view]);
  useEffect(() => { window.localStorage.setItem("atlas-files:inspector", String(inspectorOpen)); }, [inspectorOpen]);
  useEffect(() => setAddressValue(currentPath), [currentPath]);

  const visibleEntries = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return entries
      .filter(entry => (filter === "all" || (filter === "folders" ? entry.isDirectory : !entry.isDirectory)) && (!normalizedQuery || entry.name.toLowerCase().includes(normalizedQuery)))
      .sort((left, right) => {
        let comparison = 0;
        if (sort === "modified") comparison = left.modifiedAt - right.modifiedAt;
        else if (sort === "size") comparison = left.size - right.size;
        else comparison = left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" });
        return sortDirection === "ascending" ? comparison : -comparison;
      });
  }, [entries, filter, query, sort, sortDirection]);

  const runOperation = async (operation: FileOperation, refresh = true) => {
    try {
      const result = await window.atlasShell.fileOperation(operation);
      setStatus(result.message);
      if (refresh) await loadDirectory(currentPath);
      return true;
    } catch (error) {
      setStatus(describeError(error));
      return false;
    }
  };

  const openEntry = (entry: FileManagerEntry) => {
    if (entry.isDirectory) navigate(entry.fullPath);
    else void runOperation({ type: "open", path: entry.fullPath }, false);
  };

  const submitAddress = () => {
    const nextPath = addressValue.trim().replace(/^"|"$/g, "");
    if (!nextPath) return;
    setAddressEditing(false);
    navigate(nextPath);
  };

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      const editing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement;
      if (event.ctrlKey && event.key.toLowerCase() === "l") {
        event.preventDefault(); setAddressEditing(true); return;
      }
      if (event.ctrlKey && event.key.toLowerCase() === "h") {
        event.preventDefault(); setIncludeHidden(current => !current); return;
      }
      if (editing) return;
      if (event.ctrlKey && event.key.toLowerCase() === "a") {
        event.preventDefault(); setSelected(visibleEntries.map(entry => entry.fullPath)); return;
      }
      if (event.key === "Backspace" && currentPath) {
        event.preventDefault(); navigate(parentPath(currentPath)); return;
      }
      if (event.key === "Enter" && selected.length === 1) {
        const entry = entries.find(item => item.fullPath === selected[0]);
        if (entry) openEntry(entry);
        return;
      }
      if (event.key === "F2" && selected.length === 1) {
        event.preventDefault();
        const entry = entries.find(item => item.fullPath === selected[0]);
        if (entry) setInputDialog({ type: "rename", title: "Rename item", value: entry.name, source: entry.fullPath });
        return;
      }
      if (event.key === "Delete" && selected.length) {
        event.preventDefault(); setDeleteDialog({ paths: selected, permanent: event.shiftKey });
      }
    };
    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  }, [currentPath, entries, navigate, selected, visibleEntries]);

  const paste = async () => {
    if (!clipboard) return;
    for (const source of clipboard.paths) await runOperation({ type: clipboard.mode, source, destination: currentPath }, false);
    if (clipboard.mode === "move") setClipboard(null);
    await loadDirectory(currentPath);
  };

  const submitInputDialog = async () => {
    if (!inputDialog?.value.trim()) return;
    const operation: FileOperation = inputDialog.type === "create"
      ? { type: "createFolder", parentPath: currentPath, name: inputDialog.value.trim() }
      : { type: "rename", source: inputDialog.source, destination: inputDialog.value.trim() };
    if (await runOperation(operation)) setInputDialog(null);
  };

  const pathParts = useMemo(() => {
    const root = currentPath.match(/^[A-Za-z]:\\/)?.[0] ?? "";
    const rest = currentPath.slice(root.length).split("\\").filter(Boolean);
    const parts: Array<{ label: string; path: string }> = [];
    let cursor = root;
    if (root) parts.push({ label: root, path: root });
    for (const segment of rest) { cursor = `${cursor}${cursor.endsWith("\\") ? "" : "\\"}${segment}`; parts.push({ label: segment, path: cursor }); }
    return parts;
  }, [currentPath]);

  const folderCount = visibleEntries.filter(entry => entry.isDirectory).length;
  const fileCount = visibleEntries.length - folderCount;
  const selectedEntry = selected.length === 1 ? entries.find(entry => entry.fullPath === selected[0]) ?? null : null;

  if (!snapshot || !home) return <main className="files-boot"><strong>ATLAS Files</strong><span>{status}</span></main>;

  return (
    <main className="files-root" data-cursor={snapshot.state.settings.cursorStyle}>
      <div className="files-wallpaper" />
      <header className="files-titlebar glass glass--level-2">
        <div><span className="files-titlebar__mark"><i aria-hidden="true" /></span><span><strong>ATLAS Files</strong><small>{currentPath || home.homePath}</small></span></div>
        <span className={snapshot.nativeHost.connection === "connected" ? "is-connected" : ""}><i />{snapshot.nativeHost.connection === "connected" ? "Windows connected" : "Windows degraded"}</span>
      </header>
      <div className="files-shell">
        <aside className="files-sidebar glass glass--level-2">
          <p className="eyebrow">Places</p>
          {[
            { label: "Home", path: home.homePath, icon: "home" },
            { label: "Desktop", path: home.desktopPath, icon: "desktop" },
            { label: "Documents", path: home.documentsPath, icon: "documents" },
            { label: "Downloads", path: home.downloadsPath, icon: "downloads" },
            { label: "Pictures", path: home.picturesPath, icon: "pictures" },
            { label: "Music", path: home.musicPath, icon: "music" },
            { label: "Videos", path: home.videosPath, icon: "videos" }
          ].filter(item => item.path).map(item =>
            <button key={item.label} className={currentPath === item.path ? "is-active" : ""} onClick={() => navigate(item.path)}><span className={`files-place-icon files-place-icon--${item.icon}`} aria-hidden="true" />{item.label}</button>
          )}
          <p className="eyebrow">Drives</p>
          {drives.map(drive => {
            const usedPercent = drive.totalBytes && drive.availableBytes !== null ? Math.round(((drive.totalBytes - drive.availableBytes) / drive.totalBytes) * 100) : 0;
            return <button key={drive.rootPath} className={currentPath === drive.rootPath ? "is-active" : ""} onClick={() => navigate(drive.rootPath)}><span className="files-place-icon files-place-icon--drive" aria-hidden="true" /><span><strong>{drive.name}</strong><small>{drive.totalBytes ? `${formatBytes(drive.availableBytes ?? 0)} free` : drive.driveType}</small><i className="files-drive-meter"><b style={{ width: `${usedPercent}%` }} /></i></span></button>;
          })}
        </aside>
        <section className="files-workspace glass glass--level-1">
          <div className="files-toolbar">
            <div className="files-nav-buttons">
              <button aria-label="Back" title="Back" disabled={historyIndex <= 0} onClick={() => { const index = historyIndex - 1; setHistoryIndex(index); setCurrentPath(history[index]); }}><i className="files-nav-icon files-nav-icon--back" /></button>
              <button aria-label="Forward" title="Forward" disabled={historyIndex >= history.length - 1} onClick={() => { const index = historyIndex + 1; setHistoryIndex(index); setCurrentPath(history[index]); }}><i className="files-nav-icon files-nav-icon--forward" /></button>
              <button aria-label="Up" title="Up" disabled={parentPath(currentPath) === currentPath} onClick={() => navigate(parentPath(currentPath))}><i className="files-nav-icon files-nav-icon--up" /></button>
              <button aria-label="Refresh" title="Refresh" onClick={() => void loadDirectory(currentPath)}><i className="files-nav-icon files-nav-icon--refresh" /></button>
            </div>
            {addressEditing ? (
              <input
                className="files-address-input"
                autoFocus
                value={addressValue}
                aria-label="Folder address"
                onFocus={event => event.currentTarget.select()}
                onChange={event => setAddressValue(event.target.value)}
                onKeyDown={event => { if (event.key === "Enter") submitAddress(); if (event.key === "Escape") setAddressEditing(false); }}
              />
            ) : (
              <nav className="files-breadcrumbs" aria-label="Current folder" title="Double-click or press Ctrl+L to edit the path" onDoubleClick={() => setAddressEditing(true)}>{pathParts.map(part => <button key={part.path} onClick={() => navigate(part.path)}>{part.label}</button>)}</nav>
            )}
            <label className="files-search-field">
              <i aria-hidden="true" />
              <input className="files-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search this location" />
              {query ? <button aria-label="Clear file search" title="Clear search" onClick={() => setQuery("")}>x</button> : null}
            </label>
          </div>
          <div className="files-overview-bar">
            <div><p className="eyebrow">Current location</p><strong>{pathParts.at(-1)?.label ?? currentPath}</strong></div>
            <span><i data-stat="folders" /><strong>{folderCount}</strong><small>Folders</small></span>
            <span><i data-stat="files" /><strong>{fileCount}</strong><small>Files</small></span>
            <span><i data-stat="selected" /><strong>{selected.length}</strong><small>Selected</small></span>
          </div>
          <div className="files-commandbar">
            <button className="files-command files-command--new" aria-label="New folder" title="New folder" onClick={() => setInputDialog({ type: "create", title: "New folder", value: "New Folder" })}><i /><span>New folder</span></button>
            <button className="files-command files-command--copy" aria-label="Copy selected items" title="Copy" disabled={!selected.length} onClick={() => setClipboard({ mode: "copy", paths: selected })}><i /><span>Copy</span></button>
            <button className="files-command files-command--cut" aria-label="Cut selected items" title="Cut" disabled={!selected.length} onClick={() => setClipboard({ mode: "move", paths: selected })}><i /><span>Cut</span></button>
            <button className="files-command files-command--paste" aria-label="Paste items" title="Paste" disabled={!clipboard} onClick={() => void paste()}><i /><span>Paste</span></button>
            <button className="files-command files-command--rename" aria-label="Rename selected item" title="Rename" disabled={selected.length !== 1} onClick={() => { const entry = entries.find(item => item.fullPath === selected[0]); if (entry) setInputDialog({ type: "rename", title: "Rename item", value: entry.name, source: entry.fullPath }); }}><i /><span>Rename</span></button>
            <button className="files-command files-command--duplicate" aria-label="Duplicate selected item" title="Duplicate" disabled={selected.length !== 1} onClick={() => void runOperation({ type: "duplicate", path: selected[0] })}><i /><span>Duplicate</span></button>
            <button className="files-command files-command--recycle" aria-label="Move selected items to Recycle Bin" title="Recycle" disabled={!selected.length} onClick={() => setDeleteDialog({ paths: selected, permanent: false })}><i /><span>Recycle</span></button>
            <button className="files-command files-command--properties" aria-label="Show properties for selected item" title="Properties" disabled={selected.length !== 1} onClick={() => void runOperation({ type: "properties", path: selected[0] }, false)}><i /><span>Properties</span></button>
            <div className="segmented files-filter" aria-label="Item filter">{(["all", "folders", "files"] as const).map(value => <button key={value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>{value[0].toUpperCase() + value.slice(1)}</button>)}</div>
            <span className="files-commandbar__spacer" />
            <label title="Ctrl+H"><input type="checkbox" checked={includeHidden} onChange={event => setIncludeHidden(event.target.checked)} /> Hidden & system</label>
            <select value={sort} onChange={event => setSort(event.target.value as typeof sort)} aria-label="Sort files"><option value="name">Name</option><option value="modified">Modified</option><option value="size">Size</option></select>
            <button className={`files-sort-direction files-sort-direction--${sortDirection}`} aria-label={`Sort ${sortDirection}`} title={`Sort ${sortDirection}`} onClick={() => setSortDirection(direction => direction === "ascending" ? "descending" : "ascending")}><i /></button>
            <div className="segmented files-view-switcher" aria-label="File layout"><button className={view === "list" ? "is-active" : ""} onClick={() => setView("list")}>List</button><button className={view === "compact" ? "is-active" : ""} onClick={() => setView("compact")}>Compact</button><button className={view === "grid" ? "is-active" : ""} onClick={() => setView("grid")}>Grid</button></div>
            <button className={`files-inspector-toggle ${inspectorOpen ? "is-active" : ""}`} aria-pressed={inspectorOpen} title="Toggle details pane" onClick={() => setInspectorOpen(current => !current)}><i aria-hidden="true" /><span>Details</span></button>
          </div>
          <div className={`files-content-frame ${inspectorOpen ? "has-inspector" : ""}`}>
          <div
            className={`files-content files-content--${view} ${dropActive ? "is-drop-active" : ""}`}
            onClick={event => { if (event.target === event.currentTarget) setSelected([]); }}
            onDragEnter={() => setDropActive(true)}
            onDragOver={event => { event.preventDefault(); setDropActive(true); }}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false); }}
            onDrop={(event: DragEvent<HTMLDivElement>) => {
              event.preventDefault();
              setDropActive(false);
              const external = Array.from(event.dataTransfer.files).map(file => window.atlasShell.getPathForFile(file)).filter(Boolean);
              const internal = event.dataTransfer.getData("application/atlas-file-path");
              const sources = external.length ? external : internal ? [internal] : [];
              const mode = external.length || event.ctrlKey ? "copy" : "move";
              for (const source of sources) void runOperation({ type: mode, source, destination: currentPath });
            }}
          >
            {view === "list" ? <div className="files-list-head"><span>Name</span><span>Date modified</span><span>Type</span><span>Size</span></div> : null}
            {visibleEntries.map(entry => (
              <button
                key={entry.fullPath}
                className={`files-entry ${selected.includes(entry.fullPath) ? "is-selected" : ""} ${entry.hidden ? "is-hidden" : ""}`}
                draggable
                onDragStart={event => { event.dataTransfer.setData("application/atlas-file-path", entry.fullPath); event.dataTransfer.effectAllowed = "copyMove"; }}
                onClick={event => setSelected(previous => event.ctrlKey ? previous.includes(entry.fullPath) ? previous.filter(path => path !== entry.fullPath) : [...previous, entry.fullPath] : [entry.fullPath])}
                onDoubleClick={() => openEntry(entry)}
              >
                <span className="files-entry__identity"><span className="files-entry__icon" data-kind={entry.isDirectory ? "folder" : "file"}>{entry.iconDataUrl ? <ApplicationIcon src={entry.iconDataUrl} name={entry.name} /> : <i aria-hidden="true" />}</span><strong>{entry.name}</strong></span>
                {view === "list" ? <><span>{new Date(entry.modifiedAt).toLocaleString()}</span><span>{entry.isDirectory ? "Folder" : entry.extension || "File"}</span><span>{entry.isDirectory ? "--" : formatBytes(entry.size)}</span></> : <small>{entry.isDirectory ? "Folder" : formatBytes(entry.size)}</small>}
              </button>
            ))}
            {visibleEntries.length === 0 ? <div className="files-empty">No matching items in this folder.</div> : null}
          </div>
          {inspectorOpen ? (
            <aside className="files-inspector">
              {selectedEntry ? (
                <>
                  <div className="files-inspector__preview">
                    <span className="files-entry__icon" data-kind={selectedEntry.isDirectory ? "folder" : "file"}>{selectedEntry.iconDataUrl ? <ApplicationIcon src={selectedEntry.iconDataUrl} name={selectedEntry.name} /> : <i aria-hidden="true" />}</span>
                    <strong title={selectedEntry.name}>{selectedEntry.name}</strong>
                    <small>{selectedEntry.isDirectory ? "Folder" : selectedEntry.extension || "File"}</small>
                  </div>
                  <dl>
                    <div><dt>Location</dt><dd title={parentPath(selectedEntry.fullPath)}>{parentPath(selectedEntry.fullPath)}</dd></div>
                    <div><dt>Modified</dt><dd>{new Date(selectedEntry.modifiedAt).toLocaleString()}</dd></div>
                    <div><dt>Size</dt><dd>{selectedEntry.isDirectory ? "Calculated by Windows" : formatBytes(selectedEntry.size)}</dd></div>
                    <div><dt>Hidden</dt><dd>{selectedEntry.hidden ? "Yes" : "No"}</dd></div>
                  </dl>
                  <div className="files-inspector__actions">
                    <button onClick={() => openEntry(selectedEntry)}>Open</button>
                    <button onClick={() => void runOperation({ type: "properties", path: selectedEntry.fullPath }, false)}>Properties</button>
                    <button onClick={() => void runOperation({ type: "openInExplorer", path: selectedEntry.fullPath }, false)}>Show in Explorer</button>
                  </div>
                </>
              ) : (
                <div className="files-inspector__empty"><i aria-hidden="true" /><strong>Details</strong><span>Select one item to inspect it.</span></div>
              )}
            </aside>
          ) : null}
          </div>
          <footer className="files-status"><span>{visibleEntries.length} shown / {folderCount} folders / {fileCount} files / {status}</span><button onClick={() => void runOperation({ type: "openInExplorer", path: currentPath }, false)}>Open in Windows File Explorer</button></footer>
        </section>
      </div>
      {inputDialog ? <div className="modal-backdrop"><GlassSurface level={3} className="files-dialog" role="dialog" ariaLabel={inputDialog.title}><h2>{inputDialog.title}</h2><input autoFocus value={inputDialog.value} onChange={event => setInputDialog({ ...inputDialog, value: event.target.value })} onKeyDown={event => { if (event.key === "Enter") void submitInputDialog(); if (event.key === "Escape") setInputDialog(null); }} /><div className="button-row"><GlassButton tone="quiet" onClick={() => setInputDialog(null)}>Cancel</GlassButton><GlassButton onClick={() => void submitInputDialog()}>Apply</GlassButton></div></GlassSurface></div> : null}
      {deleteDialog ? <div className="modal-backdrop"><GlassSurface level={3} className="files-dialog" role="alertdialog" ariaLabel="Confirm deletion"><h2>{deleteDialog.permanent ? "Delete permanently?" : "Move to Recycle Bin?"}</h2><p>{deleteDialog.paths.length} selected item{deleteDialog.paths.length === 1 ? "" : "s"}.</p><label className="toggle-row"><span>Delete permanently</span><input type="checkbox" checked={deleteDialog.permanent} onChange={event => setDeleteDialog({ ...deleteDialog, permanent: event.target.checked })} /></label><div className="button-row"><GlassButton tone="quiet" onClick={() => setDeleteDialog(null)}>Cancel</GlassButton><GlassButton tone="danger" onClick={() => void runOperation({ type: "delete", paths: deleteDialog.paths, permanent: deleteDialog.permanent }).then(ok => { if (ok) setDeleteDialog(null); })}>Delete</GlassButton></div></GlassSurface></div> : null}
    </main>
  );
}
