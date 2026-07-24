import type { HTMLAttributes, PropsWithChildren } from "react";

type GlassSurfaceProps = PropsWithChildren<Omit<HTMLAttributes<HTMLElement>, "aria-label"> & {
  level?: 1 | 2 | 3;
  className?: string;
  ariaLabel?: string;
}>;

export function GlassSurface({ level = 1, className = "", role, ariaLabel, children, ...attributes }: GlassSurfaceProps) {
  return (
    <section {...attributes} className={`glass glass--level-${level} ${className}`} role={role} aria-label={ariaLabel}>
      {children}
    </section>
  );
}
