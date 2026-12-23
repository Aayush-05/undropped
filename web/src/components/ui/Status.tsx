import { cn } from "../../lib/cn";

type Tone = "ok" | "warn" | "danger" | "neutral" | "accent";

export type { Tone };

export const toneDot: Record<Tone, string> = {
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-danger",
  neutral: "bg-ink-3",
  accent: "bg-accent",
};

export const toneText: Record<Tone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-danger",
  neutral: "text-ink-2",
  accent: "text-accent",
};

export function StatusDot({
  tone,
  pulse = false,
  className,
  title,
}: {
  tone: Tone;
  pulse?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={cn(
        "inline-block h-[7px] w-[7px] shrink-0 rounded-full",
        toneDot[tone],
        pulse && "pulse-dot",
        className,
      )}
      title={title}
      aria-hidden="true"
    />
  );
}

/** Status always reads as dot + label, never color alone. */
export function StatusChip({
  tone,
  label,
  pulse = false,
  className,
}: {
  tone: Tone;
  label: string;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium",
        toneText[tone],
        className,
      )}
    >
      <StatusDot tone={tone} pulse={pulse} />
      {label}
    </span>
  );
}
