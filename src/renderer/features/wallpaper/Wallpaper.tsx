import { useShellStore } from "../../stores/shellStore";

export function Wallpaper() {
  const settings = useShellStore((state) => state.snapshot?.state.settings);

  return (
    <div className={`wallpaper wallpaper--${settings?.wallpaperStyle ?? "obsidian"}`} aria-hidden="true">
      <div className="wallpaper__base" />
      <div className="wallpaper__horizon" />
      <div className="wallpaper__silk" />
      <div className="wallpaper__grain" />
      <div className={settings?.ambientAnimation ? "wallpaper__ambient" : "wallpaper__ambient wallpaper__ambient--still"} />
      <div className="wallpaper__vignette" />
      <div className="wallpaper__dim" />
    </div>
  );
}
