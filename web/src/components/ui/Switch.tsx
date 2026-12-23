import { cn } from "../../lib/cn";

/**
 * A switch used for playground simulator modes. Purely presentational in
 * Milestone 2 (disabled with reasons); wired to the real pipeline in M4.
 */
export function Switch({
  checked,
  onCheckedChange,
  disabled,
  label,
  className,
}: {
  checked: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-100",
        "before:absolute before:-inset-2.5 before:content-['']",
        checked
          ? "border-ok bg-ok/15"
          : "border-line-strong bg-subtle-2",
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
        className,
      )}
      onClick={() => onCheckedChange?.(!checked)}
    >
      <span
        className={cn(
          "inline-block h-3.5 w-3.5 rounded-full transition-transform duration-100",
          checked ? "translate-x-[18px] bg-ok" : "translate-x-0.5 bg-ink-3",
        )}
      />
    </button>
  );
}
