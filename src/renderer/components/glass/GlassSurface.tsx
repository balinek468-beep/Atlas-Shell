import type { PropsWithChildren } from "react";

type GlassSurfaceProps = PropsWithChildren<{
  level?: 1 | 2 | 3;
  className?: string;
  role?: string;
  ariaLabel?: string;
}>;

export function GlassSurface({ level = 1, className = "", role, ariaLabel, children }: GlassSurfaceProps) {
  return (
    <section className={`glass glass--level-${level} ${className}`} role={role} aria-label={ariaLabel}>
      {children}
    </section>
  );
}
