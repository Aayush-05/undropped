import { useState } from "react";
import { MoreHorizontal, Plus } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip } from "../components/ui/Status";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { Dialog } from "../components/ui/Dialog";
import { Input, Select } from "../components/ui/Field";
import { ErrorState } from "../components/ui/ErrorState";
import { AccessScreen } from "../components/ui/AccessScreen";
import { SectionSkeleton } from "../components/ui/Skeleton";
import {
  RowMenu,
  RowMenuContent,
  RowMenuItem,
  RowMenuTrigger,
} from "../components/ui/RowMenu";
import {
  useDestinations,
  createDestination,
  setDestinationPaused,
  apiErrorMessage,
  type DestinationDraft,
} from "../api/data.js";
import { healthMeta } from "../lib/status";
import { timeAgo } from "../lib/time";

const GRID =
  "md:grid md:grid-cols-[minmax(0,2.6fr)_minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,0.9fr)_auto] md:items-center md:gap-4";

function AddDestinationDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<DestinationDraft>({
    name: "",
    url: "",
    eventFilter: null,
    timeoutMs: 5000,
    concurrency: 5,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await createDestination({
        ...draft,
        name: draft.name.trim(),
        url: draft.url.trim(),
        eventFilter: draft.eventFilter?.trim() || null,
      });
      await onCreated();
      onOpenChange(false);
      setDraft({ name: "", url: "", eventFilter: null, timeoutMs: 5000, concurrency: 5 });
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add destination"
      description="Every accepted event whose type matches the filter fans out to this destination independently."
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void submit()}
            disabled={busy || !draft.name.trim() || !draft.url.trim()}
          >
            {busy ? "Adding…" : "Add destination"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className="text-xs font-medium text-ink-2">Name</span>
          <Input
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder="orders-service"
            className="mt-1.5"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-ink-2">URL</span>
          <Input
            value={draft.url}
            onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
            placeholder="https://your-service.example/webhook"
            className="mt-1.5 font-mono text-xs"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-ink-2">
            Event filter · comma-separated type prefixes, empty for all events
          </span>
          <Input
            value={draft.eventFilter ?? ""}
            onChange={(e) =>
              setDraft((d) => ({ ...d, eventFilter: e.target.value || null }))
            }
            placeholder="payment_intent.,charge."
            className="mt-1.5 font-mono text-xs"
          />
        </label>
        <div className="flex gap-3">
          <label className="flex-1">
            <span className="text-xs font-medium text-ink-2">Timeout</span>
            <Select
              value={String(draft.timeoutMs)}
              onChange={(e) =>
                setDraft((d) => ({ ...d, timeoutMs: Number(e.target.value) }))
              }
              className="mt-1.5"
            >
              {[1000, 2000, 5000, 10000, 30000].map((ms) => (
                <option key={ms} value={ms}>
                  {ms / 1000}s
                </option>
              ))}
            </Select>
          </label>
          <label className="flex-1">
            <span className="text-xs font-medium text-ink-2">Concurrent deliveries</span>
            <Input
              type="number"
              min={1}
              max={50}
              value={draft.concurrency}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  concurrency: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                }))
              }
              className="mt-1.5"
            />
          </label>
        </div>
        {error && (
          <p className="rounded-sm border-l-2 border-danger bg-danger-soft px-3 py-2 text-xs text-ink-2">
            {error}
          </p>
        )}
        <p className="text-xs text-ink-3">
          In demo mode, destination URLs are restricted to undropped’s
          simulated endpoints. Self-hosted deployments can deliver to any URL
          behind SSRF guards.
        </p>
      </div>
    </Dialog>
  );
}

export function DestinationsPage() {
  const { data, loading, error, stale, needsAuth, refresh } = useDestinations();
  const [addOpen, setAddOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const togglePaused = async (id: string, paused: boolean) => {
    setActionError(null);
    try {
      await setDestinationPaused(id, paused);
      await refresh();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-7">
        <PageHeader title="Destinations" subtitle="Loading destinations…" />
        <SectionSkeleton />
        <SectionSkeleton />
        <SectionSkeleton />
      </div>
    );
  }
  if (needsAuth) {
    return <AccessScreen onAccess={refresh} />;
  }
  if (error && !data) {
    return (
      <div className="space-y-7">
        <PageHeader title="Destinations" subtitle="Destination management" />
        <ErrorState resource="destinations" />
      </div>
    );
  }
  const destinations = data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Destinations"
        subtitle="Each accepted event fans out to every active destination independently · one slow or failing destination never blocks the others."
        actions={
          <Button variant="primary" size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add destination
          </Button>
        }
      />

      {stale && (
        <p className="rounded-sm border-l-2 border-warn bg-warn-soft px-3 py-2 text-xs text-ink-2">
          Can’t reach the server right now · showing the last known state.
        </p>
      )}
      {actionError && (
        <p className="rounded-sm border-l-2 border-danger bg-danger-soft px-3 py-2 text-xs text-ink-2">
          {actionError}
        </p>
      )}

      <div className={GRID}>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Destination
        </span>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Health
        </span>
        <span className="hidden text-2xs font-medium uppercase tracking-widest text-ink-3 md:block">
          Deliveries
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
                  {d.paused && (
                    <span className="ml-2 rounded-sm bg-subtle-2 px-1.5 py-0.5 text-2xs text-ink-2">
                      paused
                    </span>
                  )}
                </p>
                <p className="mt-0.5 flex items-center gap-1">
                  <span className="min-w-0 truncate font-mono text-2xs text-ink-3" title={d.url}>
                    {d.url}
                  </span>
                  <CopyButton value={d.url} title="Copy URL" />
                </p>
                <p className="mt-0.5 font-mono text-2xs text-ink-3" title={d.eventFilter ?? undefined}>
                  {d.eventFilter
                    ? d.eventFilter.split(",").join(" · ")
                    : "all events"}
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
                        previous failure {timeAgo(d.lastFailure.at)} ago · recovered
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
                    <RowMenuItem
                      onSelect={() => void togglePaused(d.id, !d.paused)}
                    >
                      <span>
                        {d.paused ? "Resume" : "Pause"}
                        <span className="mt-0.5 block text-2xs font-normal text-ink-3">
                          {d.paused
                            ? "Drains the queue · new and held deliveries resume flowing"
                            : "Holds its deliveries as pending · nothing is discarded"}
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

      <AddDestinationDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onCreated={refresh}
      />
    </div>
  );
}
