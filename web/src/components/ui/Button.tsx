import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md";

const variants: Record<Variant, string> = {
  primary:
    "bg-accent text-white hover:bg-accent-strong active:bg-accent-strong disabled:bg-subtle-2 disabled:text-ink-3",
  secondary:
    "border border-line-strong bg-surface text-ink hover:border-ink-3 hover:bg-subtle disabled:text-ink-3 disabled:hover:border-line-strong disabled:hover:bg-surface",
  ghost:
    "text-ink-2 hover:bg-subtle hover:text-ink disabled:text-ink-3 disabled:hover:bg-transparent",
  danger:
    "bg-danger text-white hover:brightness-90 disabled:bg-subtle-2 disabled:text-ink-3",
};

const sizes: Record<Size, string> = {
  sm: "min-h-9 gap-1.5 rounded-md px-3 py-1.5 text-sm",
  md: "min-h-10 gap-2 rounded-md px-4 py-2 text-sm",
};

/** Class string for anchors that must look like buttons. */
export function buttonClass(variant: Variant = "secondary", size: Size = "md") {
  return cn(
    "inline-flex select-none items-center justify-center font-medium transition-colors duration-100",
    variants[variant],
    sizes[size],
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "secondary", size = "md", className, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        buttonClass(variant, size),
        "disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    />
  ),
);
Button.displayName = "Button";
