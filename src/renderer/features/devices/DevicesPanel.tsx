import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";

export function DevicesPanel() {
  const snapshot = useShellStore(state => state.snapshot);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const controls = snapshot?.systemControls;
  const deviceGroups = [
    { name: "Windows Host", state: snapshot?.nativeHost.connection ?? "unavailable", online: snapshot?.nativeHost.connection === "connected" },
    { name: "Audio outputs", state: controls ? `${controls.audioDevices.length} detected` : "Unavailable", online: Boolean(controls?.audioDevices.length) },
    { name: "Battery", state: controls?.batteryPercent === null ? "No battery detected" : controls?.batteryPercent === undefined ? "Unavailable" : `${controls.batteryPercent}%`, online: controls?.batteryPercent !== undefined },
    { name: "Network", state: controls?.networkName ?? controls?.networkStatus ?? "Unavailable", online: controls?.networkStatus === "connected" },
    { name: "Bluetooth", state: controls?.bluetoothSupported ? "Native control available" : "Open Windows Settings", online: Boolean(controls?.bluetoothSupported) },
    { name: "ATLAS Devices", state: snapshot?.state.atlas.state === "connected" ? "ATLAS Core connected" : "ATLAS Core offline", online: snapshot?.state.atlas.state === "connected" }
  ];
  return (
    <GlassSurface level={2} className="side-panel panel-enter" role="dialog" ariaLabel="Devices panel">
      <div className="panel-heading"><div><p className="eyebrow">Devices</p><h2>Windows and ATLAS</h2></div><PanelCloseButton onClick={() => void setActivePanel(null)} label="Close devices" /></div>
      <div className="device-list">{deviceGroups.map(group => <div key={group.name} className="device-row"><span className={`status-dot ${group.online ? "" : "status-dot--offline"}`} /><div><strong>{group.name}</strong><small>{group.state}</small></div></div>)}</div>
      {!controls?.bluetoothSupported ? <GlassButton tone="quiet" onClick={() => void window.atlasShell.systemAction({ type: "openSettings", destination: "bluetooth" })}>Open Bluetooth settings</GlassButton> : null}
    </GlassSurface>
  );
}
