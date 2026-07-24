import { useEffect, useMemo, useState } from "react";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { groupApplicationsByIdentity } from "../../services/applications";
import { useShellStore } from "../../stores/shellStore";

export function FolderEditorDialog() {
  const snapshot = useShellStore(state => state.snapshot);
  const editor = useShellStore(state => state.folderEditor);
  const setFolderEditor = useShellStore(state => state.setFolderEditor);
  const createFolder = useShellStore(state => state.createFolder);
  const updateFolder = useShellStore(state => state.updateFolder);
  const deleteFolder = useShellStore(state => state.deleteFolder);
  const [name, setName] = useState("New Folder");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedShortcuts, setSelectedShortcuts] = useState<string[]>([]);

  const folder = snapshot?.state.folders.find(item => item.id === editor?.folderId);
  const applications = useMemo(
    () => groupApplicationsByIdentity(snapshot?.applications.filter(application => application.available) ?? []),
    [snapshot?.applications]
  );

  useEffect(() => {
    if (!editor) return;
    setName(folder?.name ?? "New Folder");
    setQuery("");
    setSelected(Array.from(new Set([
      ...(folder?.applicationIdentityKeys ?? []),
      ...(editor.initialApplicationIdentityKey ? [editor.initialApplicationIdentityKey] : [])
    ])));
    setSelectedShortcuts(folder?.shortcutIds ?? []);
  }, [editor?.folderId, editor?.initialApplicationIdentityKey, folder?.name]);

  if (!snapshot || !editor) return null;

  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredApplications = applications.filter(application =>
    !normalizedQuery || application.displayName.toLocaleLowerCase().includes(normalizedQuery)
  );
  const desktopShortcuts = snapshot.state.shortcuts.filter(shortcut => !shortcut.hidden);
  const toggleApplication = (identityKey: string) => {
    setSelected(current => current.includes(identityKey)
      ? current.filter(item => item !== identityKey)
      : [...current, identityKey]);
  };
  const toggleShortcut = (shortcutId: string) => {
    setSelectedShortcuts(current => current.includes(shortcutId)
      ? current.filter(item => item !== shortcutId)
      : [...current, shortcutId]);
  };
  const save = async () => {
    const normalizedName = name.trim();
    if (!normalizedName) return;
    if (folder) await updateFolder(folder.id, normalizedName, selected, selectedShortcuts);
    else {
      const created = await createFolder(normalizedName, undefined, selected, selectedShortcuts);
      if (created) setFolderEditor(null);
    }
  };
  const addToExistingFolder = async (folderId: string) => {
    const target = snapshot.state.folders.find(item => item.id === folderId);
    if (!target || !editor.initialApplicationIdentityKey) return;
    await updateFolder(target.id, target.name, Array.from(new Set([...target.applicationIdentityKeys, editor.initialApplicationIdentityKey])), target.shortcutIds);
  };

  return (
    <div className="modal-backdrop" onMouseDown={event => event.target === event.currentTarget && setFolderEditor(null)}>
      <GlassSurface level={3} className="folder-editor" role="dialog" ariaLabel={folder ? `Edit ${folder.name}` : "Create application folder"}>
        <header className="folder-editor__header">
          <div>
            <p className="eyebrow">Application folder</p>
            <h2>{folder ? "Edit folder" : "New folder"}</h2>
          </div>
          <PanelCloseButton onClick={() => setFolderEditor(null)} label="Close folder editor" />
        </header>

        {!folder && editor.initialApplicationIdentityKey && snapshot.state.folders.length ? (
          <section className="folder-editor__existing">
            <strong>Add to an existing folder</strong>
            <div>
              {snapshot.state.folders.map(item => (
                <button key={item.id} onClick={() => void addToExistingFolder(item.id)}>{item.name}</button>
              ))}
            </div>
          </section>
        ) : null}

        <label className="folder-editor__name">
          <span>Folder name</span>
          <input value={name} maxLength={48} autoFocus onChange={event => setName(event.target.value)} />
        </label>

        <div className="folder-editor__toolbar">
          <input
            className="search-field"
            value={query}
            placeholder="Search installed applications"
            aria-label="Search installed applications"
            onChange={event => setQuery(event.target.value)}
          />
          <span>{selected.length + selectedShortcuts.length} selected</span>
        </div>

        <section className="folder-editor__shortcut-section">
          <header><strong>Desktop shortcuts</strong><small>{selectedShortcuts.length} included</small></header>
          <div className="folder-editor__shortcuts" role="listbox" aria-label="Desktop shortcuts in folder" aria-multiselectable="true">
            {desktopShortcuts.map(shortcut => {
              const isSelected = selectedShortcuts.includes(shortcut.id);
              return (
                <button key={shortcut.id} className={isSelected ? "is-selected" : ""} role="option" aria-selected={isSelected} onClick={() => toggleShortcut(shortcut.id)}>
                  <ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} />
                  <span>{shortcut.name}</span>
                  <i aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </section>

        <div className="folder-editor__apps" role="listbox" aria-label="Applications in folder" aria-multiselectable="true">
          {filteredApplications.map(application => {
            const isSelected = selected.includes(application.identityKey);
            return (
              <button
                key={application.identityKey}
                className={isSelected ? "is-selected" : ""}
                role="option"
                aria-selected={isSelected}
                onClick={() => toggleApplication(application.identityKey)}
              >
                <ApplicationIcon src={application.iconDataUrl} name={application.displayName} />
                <span>{application.displayName}</span>
                <i aria-hidden="true" />
              </button>
            );
          })}
          {filteredApplications.length === 0 ? <p className="muted">No applications match this search.</p> : null}
        </div>

        <footer className="folder-editor__footer">
          {folder ? (
            <button
              className="danger-command"
              onClick={() => window.confirm(`Delete ${folder.name}?`) && void deleteFolder(folder.id)}
            >Delete folder</button>
          ) : <span />}
          <div>
            <button onClick={() => setFolderEditor(null)}>Cancel</button>
            <button className="primary-command" disabled={!name.trim()} onClick={() => void save()}>{folder ? "Save" : "Create folder"}</button>
          </div>
        </footer>
      </GlassSurface>
    </div>
  );
}
