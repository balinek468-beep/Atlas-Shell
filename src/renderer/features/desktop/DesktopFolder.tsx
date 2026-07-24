import { useEffect, useMemo, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { groupApplicationsByIdentity } from "../../services/applications";
import { useShellStore } from "../../stores/shellStore";

export function DesktopFolder() {
  const snapshot = useShellStore((state) => state.snapshot);
  const openFolderId = useShellStore((state) => state.openFolderId);
  const setOpenFolder = useShellStore((state) => state.setOpenFolder);
  const setFolderEditor = useShellStore((state) => state.setFolderEditor);
  const launchShortcut = useShellStore((state) => state.launchShortcut);
  const launchApplication = useShellStore((state) => state.launchApplication);
  const updateFolder = useShellStore((state) => state.updateFolder);
  const [dropActive, setDropActive] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!openFolderId) return;
    setQuery("");
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenFolder(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [openFolderId, setOpenFolder]);

  const data = useMemo(() => {
    if (!snapshot || !openFolderId) return null;
    const folder = snapshot.state.folders.find(item => item.id === openFolderId);
    if (!folder) return null;
    const applicationsByIdentity = new Map(groupApplicationsByIdentity(snapshot.applications).map(application => [application.identityKey, application]));
    const shortcuts = folder.shortcutIds.map(id => snapshot.state.shortcuts.find(shortcut => shortcut.id === id)).filter(Boolean);
    const applications = folder.applicationIdentityKeys.map(identityKey => applicationsByIdentity.get(identityKey)).filter(Boolean);
    return { folder, shortcuts, applications };
  }, [openFolderId, snapshot]);

  if (!snapshot || !openFolderId || !data) return null;
  const { folder, shortcuts, applications } = data;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleShortcuts = shortcuts.filter(item => item?.name.toLocaleLowerCase().includes(normalizedQuery));
  const visibleApplications = applications.filter(item => item?.displayName.toLocaleLowerCase().includes(normalizedQuery));
  const itemCount = shortcuts.length + applications.length;

  const addShortcut = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(false);
    const shortcutId = event.dataTransfer.getData("application/atlas-shortcut");
    if (!shortcutId) return;
    for (const current of snapshot.state.folders) {
      if (current.id !== folder.id && current.shortcutIds.includes(shortcutId)) {
        await updateFolder(current.id, current.name, current.applicationIdentityKeys, current.shortcutIds.filter(id => id !== shortcutId));
      }
    }
    await updateFolder(folder.id, folder.name, folder.applicationIdentityKeys, Array.from(new Set([...folder.shortcutIds, shortcutId])));
  };

  return createPortal(
    <div className="folder-backdrop" role="presentation" onPointerDown={event => event.target === event.currentTarget && setOpenFolder(null)}>
      <GlassSurface
        level={3}
        className={`folder-window ${dropActive ? "is-drop-active" : ""}`}
        ariaLabel={`${folder.name} folder`}
        role="dialog"
      >
        <header className="folder-window__titlebar">
          <div className="folder-window__identity">
            <span className="folder-window__glyph"><i /><i /><i /><i /></span>
            <span><strong>{folder.name}</strong><small>{itemCount} {itemCount === 1 ? "application" : "applications"}</small></span>
          </div>
          <div className="folder-window__controls">
            <button title="Edit folder" onClick={() => { setOpenFolder(null); setFolderEditor({ folderId: folder.id }); }}><i data-control="edit" /></button>
            <button title="Close folder" aria-label="Close folder" onClick={() => setOpenFolder(null)}><i data-control="close" /></button>
          </div>
        </header>
        <div className="folder-window__toolbar">
          <label><i /><input autoFocus value={query} placeholder={`Search ${folder.name}`} onChange={event => setQuery(event.target.value)} />{query ? <button aria-label="Clear search" onClick={() => setQuery("")}>x</button> : null}</label>
          <span>{visibleShortcuts.length + visibleApplications.length} shown</span>
        </div>
        <div className="folder-window__grid">
          {visibleShortcuts.map(shortcut => shortcut ? (
            <button key={`shortcut:${shortcut.id}`} onClick={() => { setOpenFolder(null); void launchShortcut(shortcut.id); }}>
              <span><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></span>
              <strong>{shortcut.name}</strong>
              <small>{shortcut.statusLabel ?? "Shortcut"}</small>
            </button>
          ) : null)}
          {visibleApplications.map(application => application ? (
            <button key={`application:${application.identityKey}`} onClick={() => { setOpenFolder(null); void launchApplication(application.id); }}>
              <span><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span>
              <strong>{application.displayName}</strong>
              <small>{application.source}</small>
            </button>
          ) : null)}
          {itemCount === 0 ? <div className="folder-window__empty"><span>+</span><strong>This folder is empty</strong><button onClick={() => { setOpenFolder(null); setFolderEditor({ folderId: folder.id }); }}>Add applications</button></div> : null}
          {itemCount > 0 && visibleShortcuts.length + visibleApplications.length === 0 ? <div className="folder-window__empty"><strong>No matching applications</strong><span>Try another search.</span></div> : null}
        </div>
        <div
          className="folder-window__drop-zone"
          onDragEnter={event => {
            if (!event.dataTransfer.types.includes("application/atlas-shortcut")) return;
            event.preventDefault();
            setDropActive(true);
          }}
          onDragOver={event => {
            if (!event.dataTransfer.types.includes("application/atlas-shortcut")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
          }}
          onDragLeave={event => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false);
          }}
          onDrop={event => void addShortcut(event)}
        >
          <i aria-hidden="true" /><span>Drop an app to add it to this folder</span>
        </div>
      </GlassSurface>
    </div>,
    document.body
  );
}
