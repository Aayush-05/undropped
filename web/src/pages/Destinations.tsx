import { MoreHorizontal, Plus } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip } from "../components/ui/Status";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import {
  RowMenu,
  RowMenuContent,
  RowMenuItem,
  RowMenuTrigger,
} from "../components/ui/RowMenu";
import { useFixtures } from "../fixtures/store";
import { healthMeta } from "../lib/status";
import { timeAgo } from "../lib/time";

export function DestinationsPage() {
  const { destinations } = useFixtures();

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

      <div className="hidden gap-3 px-4 text-2xs font-medium uppercase tracking-widest text-ink-3 md:flex">
        <span className="min-w-0 flex-[2.4]">Destination</span>
        <span className="min-w-0 flex-1">Health</span>
        <span className="min-w-0 flex-1">Last 24h</span>
        <span className="min-w-0 flex-[0.7]">Config</span>
        <span className="w-8" aria-hidden="true" />
      </div>

      <div className="overflow-hidden rounded-md border border-line bg-surface">
        {destinations.map((d) => {
          const meta = healthMeta(d.health);
          return (
            <div
              key={d.id}
              className="flex flex-col gap-2 border-b border-line px-4 py-3.5 last:border-0 md:flex-row md:items-center md:gap-3"
            >
              <div className="min-w-0 md:flex-[2.4]">
                <p className="truncate text-sm font-medium text-ink">{d.name}</p>
                <p className="mt-0.5 flex items-center gap-1 truncate font-mono text-2xs text-ink-3">
                  <span className="truncate">{d.url}</span>
                  <CopyButton value={d.url} title="Copy URL" />
                </p>
                <p className="mt-0.5 font-mono text-2xs text-ink-3">
                  {d.eventFilter ? `filter: ${d.eventFilter}` : "all events"}
                </p>
              </div>

              <div className="min-w-0 md:flex-1">
                <StatusChip tone={meta.tone} label={meta.label} />
                {d.lastFailure && (
                  <p className="mt-0.5 truncate text-xs text-danger">
                    {d.lastFailure.reason} · {timeAgo(d.lastFailure.at)} ago
                  </p>
                )}
              </div>

              <p className="text-xs text-ink-2 tnum md:flex-1">
                {d.counts24h.delivered} delivered
                {d.counts24h.awaitingRetry > 0 && (
                  <span className="text-warn"> · {d.counts24h.awaitingRetry} retrying</span>
                )}
                {d.counts24h.failed > 0 && (
                  <span className="text-danger"> · {d.counts24h.failed} failed</span>
                )}
              </p>

              <p className="font-mono text-2xs text-ink-3 md:flex-[0.7]">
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
                    <RowMenuItem
                      disabled
                      onSelect={() => undefined}
                    >
                      <span
                        title={
                          d.paused
                            ? "Resume delivers queued events (Milestone 4)"
                            : "Pause holds new deliveries; queued ones keep retrying (Milestone 4)"
                        }
                      >
                        {d.paused ? "Resume" : "Pause"}
                      </span>
                    </RowMenuItem>
                    <RowMenuItem
                      disabled
                      destructive
                      onSelect={() => undefined}
                    >
                      <span title="Removing a destination requires the live pipeline (Milestone 4)">
                        Remove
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
        In demo mode, destination URLs are restricted to undropped's simulated
        endpoints. Self-hosted deployments can deliver to any URL behind SSRF
        guards.
      </p>
    </div>
  );
}
