import { useState, type DragEvent } from "react";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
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

  if (!snapshot || !openFolderId) return null;
  const folder = snapshot.state.folders.find((item) => item.id === openFolderId);
  if (!folder) return null;
  const shortcuts = folder.shortcutIds.map((id) => snapshot.state.shortcuts.find((shortcut) => shortcut.id === id)).filter(Boolean);
  const applicationsByIdentity = new Map(groupApplicationsByIdentity(snapshot.applications).map(application => [application.identityKey, application]));
  const applications = folder.applicationIdentityKeys.map(identityKey => applicationsByIdentity.get(identityKey)).filter(Boolean);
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
    setOpenFolder(folder.id);
  };

  return (
    <div className="folder-backdrop" onPointerDown={event => event.target === event.currentTarget && setOpenFolder(null)}>
      <div onPointerDown={(event) => event.stopPropagation()}>
        <GlassSurface
          level={3}
          className={`folder-panel ${dropActive ? "is-drop-active" : ""}`}
          ariaLabel={`${folder.name} folder`}
          role="dialog"
        >
          <div className="folder-panel__heading">
            <div><strong>{folder.name}</strong><small>{itemCount} {itemCount === 1 ? "application" : "applications"}</small></div>
            <div>
              <button onClick={() => { setOpenFolder(null); setFolderEditor({ folderId: folder.id }); }}>Edit</button>
              <PanelCloseButton onClick={() => setOpenFolder(null)} label="Close folder" />
            </div>
          </div>
          <div className="folder-panel__grid">
            {shortcuts.map((shortcut) =>
              shortcut ? (
                <button key={`shortcut:${shortcut.id}`} onClick={() => { setOpenFolder(null); void launchShortcut(shortcut.id); }}>
                  <span><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></span>
                  <strong>{shortcut.name}</strong>
                </button>
              ) : null
            )}
            {applications.map(application => application ? (
              <button key={`application:${application.identityKey}`} onClick={() => { setOpenFolder(null); void launchApplication(application.id); }}>
                <span><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span>
                <strong>{application.displayName}</strong>
              </button>
            ) : null)}
            {itemCount === 0 ? <p className="muted">This folder is empty. Use Edit to add applications.</p> : null}
          </div>
          <div
            className="folder-panel__drop-zone"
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
            <i aria-hidden="true" />
            <span>Drop an app here</span>
          </div>
        </GlassSurface>
      </div>
    </div>
  );
}
