import { cn } from "../../lib/cn";

/** Coarse counts used inside incident rows: dot + number + word. */

/** A 4px stacked bar of delivery outcomes inside an incident. Data, not decoration. */
export function OutcomeBar({
  delivered,
  awaiting,
  failed,
  className,
}: {
  delivered: number;
  awaiting: number;
  failed: number;
  className?: string;
}) {
  const total = Math.max(1, delivered + awaiting + failed);
  return (
    <div
      className={cn(
        "flex h-1 w-full overflow-hidden rounded-full bg-subtle-2",
        className,
      )}
      role="img"
      aria-label={`${delivered} delivered, ${awaiting} awaiting retry, ${failed} failed`}
    >
      <div className="bg-ok" style={{ width: `${(delivered / total) * 100}%` }} />
      <div className="bg-warn" style={{ width: `${(awaiting / total) * 100}%` }} />
      <div className="bg-danger" style={{ width: `${(failed / total) * 100}%` }} />
    </div>
  );
}
