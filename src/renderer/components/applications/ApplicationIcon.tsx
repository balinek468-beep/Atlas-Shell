import { useEffect, useState } from "react";

type ApplicationIconProps = {
  src?: string | null;
  name: string;
  fallback?: string;
  className?: string;
};

export function ApplicationIcon({ src, name, fallback, className = "" }: ApplicationIconProps) {
  const [failed, setFailed] = useState(false);
  const cropRoundFrame = /(^|\s)steam($|\s)/i.test(name);
  const fallbackKind = fallback ? ({ FE: "folder", WS: "settings", AP: "project", AS: "atlas", SP: "music", AT: "atlas" } as const)[fallback as "FE" | "WS" | "AP" | "AS" | "SP" | "AT"] : undefined;
  useEffect(() => setFailed(false), [src]);

  if (src && !failed) {
    return <img className={`application-icon application-icon--real ${cropRoundFrame ? "application-icon--round-crop" : ""} ${className}`} src={src} alt="" draggable={false} onError={() => { setFailed(true); void window.atlasShell.reportRendererError("application-icon", `Icon could not be rendered for ${name}.`); }} />;
  }
  return (
    <span className={`application-icon application-icon--fallback ${fallbackKind ? `application-icon--${fallbackKind}` : ""} ${className}`} aria-hidden="true" title={fallback ? `${name} icon unavailable` : undefined}>
      <i /><i /><i /><i />
    </span>
  );
}
