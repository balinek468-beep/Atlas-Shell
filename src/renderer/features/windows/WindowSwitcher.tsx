import { useEffect, useState } from "react";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";

export function WindowSwitcher() {
  const snapshot = useShellStore(state => state.snapshot);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const windowAction = useShellStore(state => state.windowAction);
  const updateSettings = useShellStore(state => state.updateSettings);
  const runShellAction = useShellStore(state => state.runShellAction);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const windows = snapshot?.windows ?? [];
  const applicationGroups = Array.from(
    windows.reduce((groups, item) => {
      const key = item.applicationId || item.applicationName;
      const group = groups.get(key) ?? { name: item.applicationName, iconDataUrl: item.iconDataUrl, windows: [] };
      group.windows.push(item);
      groups.set(key, group);
      return groups;
    }, new Map<string, { name: string; iconDataUrl?: string | null; windows: typeof windows }>())
  ).map(([key, group]) => ({ key, ...group }));

  useEffect(() => {
    if (selectedIndex >= windows.length) setSelectedIndex(Math.max(0, windows.length - 1));
  }, [selectedIndex, windows.length]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex(index => windows.length ? (index + 1) % windows.length : 0);
      }
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex(index => windows.length ? (index - 1 + windows.length) % windows.length : 0);
      }
      if (event.key === "Enter" && windows[selectedIndex]) {
        void windowAction(windows[selectedIndex].handle, "activate").then(() => setActivePanel(null));
      }
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [selectedIndex, setActivePanel, windowAction, windows]);

  const useScene = async (scene: "desktop" | "focus" | "create") => {
    if (scene === "desktop") {
      await runShellAction("showDesktop");
    } else if (scene === "focus") {
      await updateSettings({ desktopLayoutPreset: "focused", performanceProfile: "balanced" });
    } else {
      await updateSettings({ desktopLayoutPreset: "standard", performanceProfile: "high-quality" });
    }
    await setActivePanel(null);
  };

  return (
    <GlassSurface level={3} className="window-switcher panel-enter" role="dialog" ariaLabel="Window switcher">
      <header className="window-switcher__heading">
        <div><p className="eyebrow">Mission Control</p><h2>Windows and workspaces</h2><small>Arrow keys select a window. Enter brings it forward.</small></div>
        <PanelCloseButton onClick={() => void setActivePanel(null)} label="Close window switcher" />
      </header>
      <nav className="window-spaces" aria-label="Workspace scenes">
        <button onClick={() => void useScene("desktop")}><i data-scene="desktop" /><span><strong>Desktop</strong><small>Clear the workspace</small></span></button>
        <button onClick={() => void useScene("focus")}><i data-scene="focus" /><span><strong>Focus</strong><small>Quiet layout</small></span></button>
        <button onClick={() => void useScene("create")}><i data-scene="create" /><span><strong>Create</strong><small>High quality</small></span></button>
      </nav>
      <div className="window-switcher__workspace">
        <aside className="window-stage-rail" aria-label="Application groups">
          <span>Groups</span>
          {applicationGroups.map(group => (
            <button
              key={group.key}
              title={`${group.name}, ${group.windows.length} windows`}
              onClick={() => {
                const index = windows.findIndex(item => (item.applicationId || item.applicationName) === group.key);
                if (index >= 0) setSelectedIndex(index);
              }}
            >
              <ApplicationIcon src={group.iconDataUrl} name={group.name} />
              <small>{group.windows.length}</small>
            </button>
          ))}
        </aside>
        <div className="window-switcher__grid">
          {windows.map((item, index) => (
            <article
              key={item.handle}
              role="button"
              tabIndex={0}
              className={`window-card ${item.foreground ? "is-active" : ""} ${selectedIndex === index ? "is-selected" : ""}`}
              onMouseEnter={() => setSelectedIndex(index)}
              onClick={() => void windowAction(item.handle, "activate").then(() => setActivePanel(null))}
              onKeyDown={event => { if (event.key === "Enter") void windowAction(item.handle, "activate").then(() => setActivePanel(null)); }}
            >
              <div className="window-card__preview"><span><ApplicationIcon src={item.iconDataUrl} name={item.applicationName} /></span></div>
              <footer>
                <span className="window-switcher__icon"><ApplicationIcon src={item.iconDataUrl} name={item.applicationName} /></span>
                <span><strong>{item.applicationName}</strong><small>{item.title}</small></span>
                <span className="window-switcher__actions">
                  <button className="window-action window-action--minimize" aria-label={`Minimize ${item.title}`} title="Minimize" onClick={event => { event.stopPropagation(); void windowAction(item.handle, "minimize"); }}><i /></button>
                  <button className="window-action window-action--close" aria-label={`Close ${item.title}`} title="Close" onClick={event => { event.stopPropagation(); void windowAction(item.handle, "close"); }}><i /></button>
                </span>
              </footer>
              {item.foreground ? <i className="window-card__foreground" aria-label="Foreground window" /> : null}
            </article>
          ))}
          {windows.length === 0 ? <div className="window-switcher__empty"><i /><strong>Your workspace is clear</strong><small>Open an application and it will appear here.</small></div> : null}
        </div>
      </div>
    </GlassSurface>
  );
}
