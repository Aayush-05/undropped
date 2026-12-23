import { cn } from "../../lib/cn";

/** Designed loading states — previewable via the fixture scenario switch. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-pulse rounded-sm bg-subtle-2",
        className ?? "h-3 w-24",
      )}
    />
  );
}

export function EventListSkeleton({ rows = 7 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-md border border-line bg-surface" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="space-y-2 border-b border-line px-3.5 py-3 last:border-0">
          <div className="flex items-baseline justify-between gap-3">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-2.5 w-7" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Skeleton className="h-2.5 w-24" />
            <Skeleton className="h-2 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SectionSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton className="h-4 w-28" />
      <div className="rounded-md border border-line bg-surface p-4">
        <Skeleton className="h-3.5 w-48" />
        <div className="mt-3 space-y-2">
          <Skeleton className="h-2.5 w-full" />
          <Skeleton className="h-2.5 w-2/3" />
        </div>
      </div>
    </div>
  );
}
