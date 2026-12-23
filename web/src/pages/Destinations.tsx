import { MoreHorizontal, Plus } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip } from "../components/ui/Status";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { ErrorState } from "../components/ui/ErrorState";
import { SectionSkeleton } from "../components/ui/Skeleton";
import {
  RowMenu,
  RowMenuContent,
  RowMenuItem,
  RowMenuTrigger,
} from "../components/ui/RowMenu";
import { useFixtures } from "../fixtures/store";
import { healthMeta } from "../lib/status";
import { timeAgo } from "../lib/time";

const GRID =
  "md:grid md:grid-cols-[minmax(0,2.6fr)_minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_auto] md:items-center md:gap-4";

export function DestinationsPage() {
  const { destinations, scenario } = useFixtures();

  if (scenario === "loading") {
    return (
      <div className="space-y-7">
        <PageHeader title="Destinations" subtitle="Loading destinations…" />
        <SectionSkeleton />
        <SectionSkeleton />
        <SectionSkeleton />
      </div>
    );
  }
  if (scenario === "error") {
    return (
      <div className="space-y-7">
        <PageHeader title="Destinations" subtitle="Destination management" />
        <ErrorState resource="destinations" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Destinations"
        subtitle="Each accepted event fans out to every active destination independently — one slow or failing destination never blocks the others."
        actions={
          <Button
            variant="primary"
            size="sm"
            disabled
            title="Destination creation connects to the live pipeline in Milestone 4"
          >
            <Plus className="h-3.5 w-3.5" />
            Add destination
          </Button>
        }
      />

      <div className={GRID}>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Destination
        </span>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Health
        </span>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Deliveries · 24h
        </span>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Config
        </span>
        <span className="hidden w-8 md:block" aria-hidden="true" />
      </div>

      <div className="overflow-hidden rounded-md border border-line bg-surface">
        {destinations.map((d) => {
          const meta = healthMeta(d.health);
          const failingNow = d.health === "failing" || d.health === "degraded";
          return (
            <div
              key={d.id}
              className={`${GRID} flex-col gap-1.5 border-b border-line px-4 py-2.5 last:border-0 md:flex-row md:gap-4 md:py-3.5`}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink" title={d.name}>
                  {d.name}
                </p>
                <p className="mt-0.5 flex items-center gap-1">
                  <span className="min-w-0 truncate font-mono text-2xs text-ink-3" title={d.url}>
                    {d.url}
                  </span>
                  <CopyButton value={d.url} title="Copy URL" />
                </p>
                <p className="mt-0.5 font-mono text-2xs text-ink-3" title={d.eventFilter ?? undefined}>
                  {d.eventFilter ? (
                    d.eventFilter.split(",").join(" · ")
                  ) : (
                    <span title="Receives every accepted event type">all events</span>
                  )}
                </p>
              </div>

              <div className="min-w-0">
                <StatusChip tone={meta.tone} label={meta.label} />
                {d.lastFailure && (
                  <p className="mt-0.5 text-xs">
                    {failingNow ? (
                      <>
                        <span className="text-danger">{d.lastFailure.reason}</span>
                        <span className="text-ink-3"> · last failure {timeAgo(d.lastFailure.at)} ago</span>
                      </>
                    ) : (
                      <span className="text-ink-3">
                        previous failure {timeAgo(d.lastFailure.at)} ago — recovered
                      </span>
                    )}
                  </p>
                )}
              </div>

              <p className="text-xs text-ink-3 tnum">
                {d.counts24h.delivered} delivered
                {d.counts24h.inFlight > 0 && ` · ${d.counts24h.inFlight} in flight`}
                {d.counts24h.awaitingRetry > 0 && (
                  <span className="text-warn"> · {d.counts24h.awaitingRetry} retrying</span>
                )}
                {d.counts24h.failed > 0 && (
                  <span className="text-danger"> · {d.counts24h.failed} failed</span>
                )}
              </p>

              <p className="font-mono text-2xs text-ink-3">
                {d.timeoutMs / 1000}s timeout · {d.concurrency} concurrent
              </p>

              <div className="flex md:w-8 md:justify-end">
                <RowMenu>
                  <RowMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Actions for ${d.name}`}
                      className="rounded-sm p-1.5 text-ink-3 hover:bg-subtle hover:text-ink"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </RowMenuTrigger>
                  <RowMenuContent>
                    <RowMenuItem disabled onSelect={() => undefined}>
                      <span>
                        {d.paused ? "Resume" : "Pause"}
                        <span className="mt-0.5 block text-2xs font-normal text-ink-3">
                          {d.paused
                            ? "Resumes queued deliveries — Milestone 4"
                            : "Holds new deliveries; queued ones retry — Milestone 4"}
                        </span>
                      </span>
                    </RowMenuItem>
                    <RowMenuItem disabled destructive onSelect={() => undefined}>
                      <span>
                        Remove
                        <span className="mt-0.5 block text-2xs font-normal text-ink-3">
                          Requires the live pipeline — Milestone 4
                        </span>
                      </span>
                    </RowMenuItem>
                  </RowMenuContent>
                </RowMenu>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs text-ink-3">
        In demo mode, destination URLs are restricted to undropped’s simulated
        endpoints. Self-hosted deployments can deliver to any URL behind SSRF
        guards.
      </p>
    </div>
  );
}
