import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";

export function MediaPanel() {
  const setActivePanel = useShellStore((state) => state.setActivePanel);
  const snapshot = useShellStore((state) => state.snapshot);
  const setToast = useShellStore((state) => state.setToast);
  const controls = snapshot?.systemControls;
  const sendMediaAction = (action: "previous" | "playPause" | "next") => {
    void window.atlasShell.systemAction({ type: "mediaControl", action })
      .then(result => setToast(result.message))
      .catch(error => setToast(error instanceof Error ? error.message : String(error)));
  };
  return (
    <GlassSurface level={2} className="side-panel panel-enter" role="dialog" ariaLabel="Media panel">
      <div className="panel-heading"><div><p className="eyebrow">Media</p><h2>Playback</h2></div><PanelCloseButton onClick={() => void setActivePanel(null)} label="Close media" /></div>
      <div className="media-card"><div className="media-card__art">ME</div><div><h3>Windows media controls</h3><p>Control the active Windows media session. Track metadata remains owned by the playing application.</p></div></div>
      <div className="media-controls" aria-label="Media transport controls"><button onClick={() => sendMediaAction("previous")}>Prev</button><button onClick={() => sendMediaAction("playPause")}>Play / Pause</button><button onClick={() => sendMediaAction("next")}>Next</button></div>
      <label className="range-control"><span>Master volume</span><input type="range" min="0" max="1" step="0.01" value={controls?.volume ?? 0} disabled={!controls} onChange={event => void window.atlasShell.systemAction({ type: "setVolume", volume: Number(event.target.value) }).then(result => setToast(result.message)).catch(error => setToast(error instanceof Error ? error.message : String(error)))} /><strong>{controls ? `${Math.round(controls.volume * 100)}%` : "Unavailable"}</strong></label>
    </GlassSurface>
  );
}
