import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Search, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusDot, StatusChip } from "../components/ui/Status";
import { EmptyState } from "../components/ui/EmptyState";
import { Button, buttonClass } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { Dialog } from "../components/ui/Dialog";
import { Input, Select } from "../components/ui/Field";
import { ErrorState } from "../components/ui/ErrorState";
import { AccessScreen } from "../components/ui/AccessScreen";
import { EventListSkeleton } from "../components/ui/Skeleton";
import {
  useEventDetail,
  useEvents,
  useDestinations,
  replayDelivery,
  apiErrorMessage,
  type EventDetail,
  type EventListItem,
} from "../api/data.js";
import { deliveryMeta, outcomeMeta } from "../lib/status";
import {
  absoluteTime,
  clockTime,
  formatBytes,
  inAbout,
  timeAgo,
} from "../lib/time";
import { useMediaQuery } from "../lib/useMediaQuery";
import { cn } from "../lib/cn";

type StatusFilter = "all" | "delivered" | "awaiting" | "failed";

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All states" },
  { value: "delivered", label: "Delivered" },
  { value: "awaiting", label: "Awaiting retry" },
  { value: "failed", label: "Failed" },
];

function rollupLabel(ev: EventListItem): { text: string; tone: "warn" | "danger" } | null {
  const failed = ev.deliveries.filter((d) => d.status === "failed");
  const awaiting = ev.deliveries.filter((d) =>
    ["awaiting_retry", "pending"].includes(d.status),
  );
  if (failed.length > 0) {
    const d = failed[0];
    return {
      text: `${d.destinationName} · ${d.lastError ?? "failed"} (${failed.length} of ${ev.deliveries.length})`,
      tone: "danger",
    };
  }
  if (awaiting.length > 0) {
    const d = awaiting[0];
    return {
      text: `${d.destinationName} · retrying (attempt ${d.attemptCount} of ${d.maxAttempts})`,
      tone: "warn",
    };
  }
  return null;
}

function EventRow({
  ev,
  selected,
  onSelect,
}: {
  ev: EventListItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const failure = rollupLabel(ev);
  return (
    <div
      key={ev.id}
      role="button"
      tabIndex={0}
      aria-selected={selected}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "relative cursor-pointer border-b border-line px-3.5 py-2.5 transition-colors duration-100 last:border-0",
        selected ? "bg-subtle" : "hover:bg-subtle/60",
      )}
    >
      {selected && <span className="absolute inset-y-0 left-0 w-[3px] bg-accent" />}
      <div className="flex items-baseline justify-between gap-3">
        <span
          className={cn(
            "min-w-0 truncate font-mono text-sm text-ink",
            selected ? "font-semibold" : "font-medium",
          )}
          title={ev.type}
        >
          {ev.type}
        </span>
        <span
          className="shrink-0 text-xs text-ink-3 tnum"
          title={absoluteTime(ev.receivedAt)}
        >
          {timeAgo(ev.receivedAt)}
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-2xs text-ink-3">
          {ev.source} · {formatBytes(ev.payloadBytes)}
        </span>
        <span className="flex shrink-0 items-center gap-2" aria-hidden="true">
          {ev.deliveries.map((d) => {
            const meta = deliveryMeta(d.status as never);
            return (
              <StatusDot
                key={d.id}
                tone={meta.tone}
                pulse={meta.pulse}
                className="h-2 w-2"
                title={`${d.destinationName} · ${meta.label}`}
              />
            );
          })}
        </span>
      </div>
      {failure && (
        <p
          className={cn(
            "mt-1 text-xs sm:truncate",
            failure.tone === "danger" ? "text-danger" : "text-warn",
          )}
          title={failure.text}
        >
          {failure.text}
        </p>
      )}
      <span className="sr-only">
        {ev.deliveries
          .map((d) => `${d.destinationName}: ${deliveryMeta(d.status as never).label}`)
          .join(", ")}
      </span>
    </div>
  );
}

/**
 * Attempt history as an aligned readout. Desktop renders a four-column
 * table; mobile stacks identity (attempt, time, code, latency) on one
 * line and the outcome below it.
 */
function AttemptTable({
  attempts,
  exhausted,
}: {
  attempts: NonNullable<EventDetail["deliveries"][number]["attempts"]>;
  exhausted: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-sm border border-line">
      <div className="hidden grid-cols-[2.25rem_4.5rem_3.5rem_minmax(0,1fr)] gap-x-2 border-b border-line bg-subtle/70 px-2.5 py-1.5 text-2xs font-medium uppercase tracking-wide text-ink-3 sm:grid">
        <span>#</span>
        <span>time</span>
        <span>code</span>
        <span>outcome</span>
      </div>
      <ul>
        {attempts.map((a, i) => {
          const meta = outcomeMeta(a.outcome as never, a.statusCode);
          const isFinal = exhausted && i === attempts.length - 1;
          return (
            <li
              key={a.id}
              className="border-b border-line px-2.5 py-1.5 text-xs last:border-0 hover:bg-subtle/50 sm:grid sm:grid-cols-[2.25rem_4.5rem_3.5rem_minmax(0,1fr)] sm:items-baseline sm:gap-x-2"
            >
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 sm:contents">
                <span className="font-mono text-ink-3 tnum">{a.attemptNumber}</span>
                <span className="font-mono text-ink-3">{clockTime(a.startedAt)}</span>
                <span
                  className={cn(
                    "font-mono font-medium",
                    meta.tone === "ok"
                      ? "text-ok"
                      : meta.tone === "danger"
                        ? "text-danger"
                        : "text-warn",
                  )}
                >
                  {meta.code}
                </span>
                {a.latencyMs != null && (
                  <span className="font-mono text-ink-3 tnum sm:hidden">
                    {a.latencyMs}ms
                  </span>
                )}
              </div>
              <div className="mt-1 flex min-w-0 items-baseline justify-between gap-2 sm:mt-0">
                <span
                  className={cn(
                    "min-w-0 break-words",
                    isFinal ? "font-medium text-danger" : "text-ink-2",
                  )}
                  title={a.detail ?? meta.reason}
                >
                  {isFinal
                    ? "Retries exhausted · attempt limit reached"
                    : a.outcome === "success"
                      ? "delivered"
                      : (a.detail ?? meta.reason)}
                </span>
                {a.latencyMs != null && (
                  <span className="hidden shrink-0 font-mono text-ink-3 tnum sm:inline">
                    {a.latencyMs}ms
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DeliveryBlock({
  d,
  onReplay,
}: {
  d: NonNullable<EventDetail["deliveries"][number]>;
  onReplay: (deliveryId: string, destinationName: string) => void;
}) {
  const meta = deliveryMeta(d.status as never);
  const exhausted = d.status === "failed";
  return (
    <div className="rounded-md border border-line bg-surface p-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-sm font-semibold text-ink">{d.destinationName}</span>
        <StatusChip tone={meta.tone} label={meta.label} pulse={meta.pulse} />
        <span className="ml-auto text-2xs text-ink-3 tnum">
          {exhausted
            ? `${d.attemptCount} of ${d.maxAttempts} · limit reached`
            : `attempt ${d.attemptCount} of ${d.maxAttempts}`}
        </span>
      </div>
      <p className="mt-1.5 flex items-center gap-1.5">
        <span className="font-mono text-2xs text-ink-3">{d.id}</span>
        <span className="text-2xs text-ink-3">· stable across retries</span>
        <CopyButton value={d.id} title="Copy delivery id" />
      </p>

      {d.status === "awaiting_retry" && d.nextAttemptAt && (
        <p className="mt-2.5 flex flex-wrap items-baseline gap-x-1.5 rounded-sm bg-warn-soft px-2.5 py-1.5 text-xs text-ink-2">
          Next attempt in{" "}
          <span className="font-semibold text-warn tnum">
            {inAbout(new Date(d.nextAttemptAt).getTime() - Date.now())}
          </span>{" "}
          · attempt {d.attemptCount + 1} of {d.maxAttempts}
        </p>
      )}
      {d.status === "in_flight" && (
        <p className="mt-2.5 flex items-center gap-2 rounded-sm bg-subtle px-2.5 py-1.5 text-xs text-ink-2">
          <StatusDot tone="neutral" pulse />
          Attempt in progress…
        </p>
      )}

      {d.attempts?.length > 0 && (
        <div className="mt-3">
          <AttemptTable attempts={d.attempts} exhausted={exhausted} />
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-2">
          {d.status === "delivered" &&
            (d.attemptCount === 1
              ? "Delivered on first attempt"
              : `Delivered on attempt ${d.attemptCount} (cycle ${d.cycle})`)}
          {d.status === "failed" && (
            <span className="text-danger">
              Terminal · will not retry until replayed
            </span>
          )}
          {d.status === "pending" && "Queued for delivery"}
          {d.status === "awaiting_retry" && "Backing off before the next attempt"}
          {d.status === "in_flight" && "Request is en route"}
        </p>
        {d.status === "failed" && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => onReplay(d.id, d.destinationName)}
          >
            Replay delivery
          </Button>
        )}
      </div>
    </div>
  );
}

function ArrivalBlock({ ev }: { ev: EventDetail }) {
  const rows: Array<{ k: string; v: React.ReactNode }> = [
    {
      k: "event id",
      v: (
        <span className="flex items-center gap-1">
          <span className="font-mono text-xs">{ev.id}</span>
          <CopyButton value={ev.id} title="Copy event id" />
        </span>
      ),
    },
    {
      k: "received",
      v: (
        <span>
          {absoluteTime(ev.receivedAt)}{" "}
          <span className="text-ink-3">({timeAgo(ev.receivedAt)} ago)</span>
        </span>
      ),
    },
    { k: "source", v: <span className="font-mono text-xs">{ev.source}</span> },
    { k: "endpoint", v: <span className="font-mono text-xs">{ev.endpoint}</span> },
    { k: "payload", v: formatBytes(ev.payloadBytes) },
  ];
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows.map((r) => (
        <div key={r.k} className="col-span-full grid grid-cols-subgrid">
          <dt className="text-xs text-ink-3">{r.k}</dt>
          <dd className="min-w-0 break-words text-ink">{r.v}</dd>
        </div>
      ))}
    </dl>
  );
}

function PayloadBlock({ ev }: { ev: EventDetail }) {
  const [expanded, setExpanded] = useState(false);
  const text = useMemo(() => JSON.stringify(ev.payload, null, 2), [ev.payload]);
  const LIMIT = 20000;
  const truncated = text.length > LIMIT && !expanded;

  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
          Payload
        </h3>
        <span className="flex items-center gap-2 text-xs text-ink-3 tnum">
          {formatBytes(ev.payloadBytes)}
          <CopyButton value={text} label="Copy JSON" title="Copy formatted payload" />
        </span>
      </div>
      <pre className="mt-2 max-h-96 overflow-auto rounded-md border border-line bg-subtle/50 p-3 font-mono text-xs leading-relaxed text-ink">
        {truncated ? text.slice(0, LIMIT) : text}
      </pre>
      {truncated && (
        <Button
          size="sm"
          variant="ghost"
          className="mt-2"
          onClick={() => setExpanded(true)}
        >
          Show full payload ({formatBytes(ev.payloadBytes)})
        </Button>
      )}
    </div>
  );
}

export function EventsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDetailId, setMobileDetailId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const isDesktop = useMediaQuery("(min-width: 1024px)");

  const statusFilter = (searchParams.get("status") as StatusFilter) ?? "all";
  const destFilter = searchParams.get("destination") ?? "all";
  const { data: destinations } = useDestinations();

  const events = useEvents({
    q: query || undefined,
    destinationId: destFilter !== "all" ? destFilter : undefined,
    status: statusFilter,
  });
  const list = events.data ?? [];
  const selectedListId = isDesktop ? selectedId : mobileDetailId;
  const detail = useEventDetail(selectedListId);

  // Replay confirmation.
  const [replayTarget, setReplayTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [replayBusy, setReplayBusy] = useState(false);
  const [replayResult, setReplayResult] = useState<
    { ok: boolean; text: string } | null
  >(null);

  useEffect(() => {
    if (replayTarget === null) setReplayResult(null);
  }, [replayTarget]);

  // "/" focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        e.key === "/" &&
        !target.isContentEditable &&
        target.tagName !== "INPUT" &&
        target.tagName !== "SELECT" &&
        target.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onSelect = (id: string) => {
    setReplayResult(null);
    if (isDesktop) setSelectedId(id);
    else setMobileDetailId(id);
  };

  const doReplay = async (id: string) => {
    setReplayBusy(true);
    setReplayResult(null);
    try {
      const n = await replayDelivery(id);
      setReplayResult({ ok: true, text: `${n} delivery queued for retry.` });
      setReplayTarget(null);
      await Promise.all([events.refresh(), detail.refresh()]);
    } catch (err) {
      setReplayResult({ ok: false, text: apiErrorMessage(err) });
    } finally {
      setReplayBusy(false);
    }
  };

  const activeDestName =
    destFilter !== "all"
      ? destinations?.find((d) => d.id === destFilter)?.name
      : null;

  const ev = detail.data;

  if (events.needsAuth) {
    return <AccessScreen onAccess={() => events.refresh()} />;
  }

  if (!isDesktop && mobileDetailId && ev) {
    return (
      <div className="space-y-6">
        <EventDetailPane
          ev={ev}
          onReplay={(id, name) => setReplayTarget({ id, name })}
          onBack={() => setMobileDetailId(null)}
          stale={detail.stale}
        />
        <ReplayDialog
          target={replayTarget}
          busy={replayBusy}
          onClose={() => setReplayTarget(null)}
          onConfirm={() => void doReplay(replayTarget!.id)}
          result={replayResult}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Events"
        subtitle={
          activeDestName
            ? `Filtered to ${activeDestName} · from the incident workspace`
            : "Every accepted event, with its delivery outcomes per destination."
        }
      />

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by type, source, or id… (press /)"
            className="pl-8"
            aria-label="Filter events"
          />
        </div>
        <div className="flex gap-2.5">
          <Select
            value={statusFilter}
            onChange={(e) => {
              const v = e.target.value;
              const next = new URLSearchParams(searchParams);
              if (v === "all") next.delete("status");
              else next.set("status", v);
              setSearchParams(next, { replace: true });
            }}
            aria-label="Filter by delivery state"
            className="flex-1 sm:w-36"
          >
            {STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          <Select
            value={destFilter}
            onChange={(e) => {
              const v = e.target.value;
              const next = new URLSearchParams(searchParams);
              if (v === "all") next.delete("destination");
              else next.set("destination", v);
              setSearchParams(next, { replace: true });
            }}
            aria-label="Filter by destination"
            className="flex-1 sm:w-44"
          >
            <option value="all">All destinations</option>
            {(destinations ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0">
          <p className="mb-1.5 px-0.5 text-xs text-ink-3 tnum">
            {list.length} event{list.length === 1 ? "" : "s"}
          </p>
          {events.loading && !events.data ? (
            <EventListSkeleton />
          ) : events.error && !events.data ? (
            <ErrorState resource="events" />
          ) : list.length === 0 ? (
            <EmptyState
              icon={<SlidersHorizontal />}
              headline="No events match the current filters"
              detail={
                query || statusFilter !== "all" || destFilter !== "all"
                  ? "Adjust the search or clear the state and destination filters."
                  : "Nothing has been accepted yet. Sample events can be sent from the playground."
              }
              action={
                query || statusFilter !== "all" || destFilter !== "all" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setQuery("");
                      setSearchParams(new URLSearchParams(), { replace: true });
                    }}
                  >
                    Clear filters
                  </Button>
                ) : (
                  <Link to="/playground" className={buttonClass("primary", "sm")}>
                    Send sample events
                  </Link>
                )
              }
            />
          ) : (
            <div className="overflow-hidden rounded-md border border-line bg-surface">
              {list.map((e) => (
                <EventRow
                  key={e.id}
                  ev={e}
                  selected={selectedListId === e.id}
                  onSelect={() => onSelect(e.id)}
                />
              ))}
            </div>
          )}
        </div>

        {isDesktop && (
          <div className="min-w-0 lg:sticky lg:top-8 lg:max-h-[calc(100dvh-5rem)] lg:self-start lg:overflow-y-auto lg:pr-1">
            {ev ? (
              <EventDetailPane
                ev={ev}
                onReplay={(id, name) => setReplayTarget({ id, name })}
                stale={detail.stale}
              />
            ) : (
              <EmptyState
                headline="Select an event"
                detail="Choose an event to inspect its arrival, delivery attempts and payload."
                className="lg:mt-6"
              />
            )}
          </div>
        )}
      </div>

      <ReplayDialog
        target={replayTarget}
        busy={replayBusy}
        onClose={() => setReplayTarget(null)}
        onConfirm={() => void doReplay(replayTarget!.id)}
        result={replayResult}
      />
    </div>
  );
}

function EventDetailPane({
  ev,
  onReplay,
  onBack,
  stale,
}: {
  ev: EventDetail;
  onReplay: (id: string, name: string) => void;
  onBack?: () => void;
  stale: boolean;
}) {
  return (
    <div className="min-w-0 space-y-6">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 text-sm text-ink-2 hover:text-ink lg:hidden"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to events
        </button>
      )}

      {stale && (
        <p className="rounded-sm border-l-2 border-warn bg-warn-soft px-3 py-2 text-xs text-ink-2">
          Showing the last known state for this event.
        </p>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="font-mono text-base font-semibold tracking-tight text-ink break-all">
            {ev.type}
          </h2>
          <CopyButton value={ev.id} label={ev.id} title="Copy event id" />
        </div>
        <ArrivalBlock ev={ev} />
      </div>

      <section className="space-y-2.5">
        <h3 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
          Deliveries
        </h3>
        {ev.deliveries.map((d) => (
          <DeliveryBlock key={d.id} d={d} onReplay={onReplay} />
        ))}
      </section>

      <PayloadBlock ev={ev} />
    </div>
  );
}

function ReplayDialog({
  target,
  busy,
  onClose,
  onConfirm,
  result,
}: {
  target: { id: string; name: string } | null;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  result: { ok: boolean; text: string } | null;
}) {
  return (
    <>
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
        title="Replay this delivery?"
        description={`The delivery to ${target?.name ?? ""} will be sent again as a new retry cycle. Deliveries may arrive more than once · destinations should deduplicate by delivery id.`}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={onConfirm}
              disabled={busy}
            >
              {busy ? "Replaying…" : "Replay delivery"}
            </Button>
          </>
        }
      />
      {result && (
        <p
          role="status"
          className={cn(
            "rounded-sm border-l-2 px-3 py-2 text-xs",
            result.ok
              ? "border-ok bg-ok-soft text-ink-2"
              : "border-danger bg-danger-soft text-ink-2",
          )}
        >
          {result.text}
        </p>
      )}
    </>
  );
}
