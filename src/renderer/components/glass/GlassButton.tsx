import type { ButtonHTMLAttributes, PropsWithChildren } from "react";

type GlassButtonProps = PropsWithChildren<
  ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "default" | "quiet" | "danger" | "selected" }
>;

export function GlassButton({ tone = "default", className = "", children, ...props }: GlassButtonProps) {
  return (
    <button className={`glass-button glass-button--${tone} ${className}`} {...props}>
      {children}
    </button>
  );
}
