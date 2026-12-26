import {
  forwardRef,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
} from "react";
import { cn } from "../../lib/cn";

const fieldClass =
  "h-10 w-full rounded-md border border-line-strong bg-surface px-2.5 text-sm text-ink " +
  "placeholder:text-ink-3 hover:border-ink-3 focus:border-accent focus:outline-none " +
  "disabled:bg-subtle disabled:text-ink-3";

export const Input = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldClass, className)} {...props} />
));
Input.displayName = "Input";

export const Select = forwardRef<
  HTMLSelectElement,
  SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select ref={ref} className={cn(fieldClass, "pr-7", className)} {...props} />
));
Select.displayName = "Select";
