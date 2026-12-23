import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

export function EmptyState({
  icon,
  headline,
  detail,
  action,
  className,
}: {
  icon?: ReactNode;
  headline: string;
  detail?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-line-strong bg-surface px-6 py-14 text-center",
        className,
      )}
    >
      {icon && <div className="text-ink-3 [&_svg]:h-5 [&_svg]:w-5">{icon}</div>}
      <p className="text-sm font-medium text-ink">{headline}</p>
      {detail && (
        <p className="max-w-sm text-sm text-ink-2">{detail}</p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
