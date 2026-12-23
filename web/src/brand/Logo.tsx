import { cn } from "../lib/cn";

/** The undropped mark: an event (dot) held in a catch basin (bracket). */
export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("h-4 w-4", className)} aria-hidden="true">
      <path
        d="M6 4v9a6 6 0 0 0 12 0V4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="12" cy="8.5" r="2.6" fill="var(--color-accent)" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "font-sans text-sm font-semibold tracking-tight text-ink",
        className,
      )}
    >
      undropped
    </span>
  );
}
