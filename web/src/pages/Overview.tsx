import { Link } from "react-router-dom";
import { Inbox } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip, StatusDot } from "../components/ui/Status";
import { EmptyState } from "../components/ui/EmptyState";
import { OutcomeBar } from "../components/ui/OutcomeBar";
import { Button, buttonClass } from "../components/ui/Button";
import { ErrorState } from "../components/ui/ErrorState";
import { AccessScreen } from "../components/ui/AccessScreen";
import { SectionSkeleton, Skeleton } from "../components/ui/Skeleton";
import { useOverview } from "../api/data.js";
import type { Incident } from "../fixtures/types.js";
import { incidentMeta, healthMeta } from "../lib/status";
import { absoluteTime, timeAgo } from "../lib/time";
import { cn } from "../lib/cn";

function SectionLabel({ children }: { children: string }) {
  return (
    <h2 className="mb-2.5 text-2xs font-medium uppercase tracking-widest text-ink-3">
      {children}
    </h2>
  );
}

/** The dominant focal point: does anything need intervention, right now? */
function StatusHeadline({
  incidents,
  latestEventAt,
  empty,
}: {
  incidents: Incident[];
  latestEventAt?: string;
  empty: boolean;
}) {
  if (empty) {
    return (
      <div className="flex items-center gap-3">
        <StatusDot tone="neutral" className="h-2.5 w-2.5" />
        <h2 className="text-xl font-semibold tracking-tight text-ink">
          No events received yet
        </h2>
      </div>
    );
  }

  const needsAttention = incidents.filter((i) => i.status === "needs_intervention");
  const recovering = incidents.filter((i) => i.status === "recovering");

  if (needsAttention.length > 0) {
    const failed = needsAttention.reduce((n, i) => n + i.counts.failed, 0);
    const names = needsAttention.map((i) => i.destinationName).join(", ");
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-3">
          <StatusDot tone="danger" className="h-2.5 w-2.5" />
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            {names} {needsAttention.length === 1 ? "needs" : "need"} replay
          </h2>
        </div>
        <p className="text-sm text-ink-2">
          {failed} deliveries exhausted all retries —{" "}
          <span className="font-medium text-danger">
            automatic recovery has stopped for them.
          </span>{" "}
          {recovering.length > 0 &&
            `${recovering[0].destinationName} is recovering automatically in the background.`}
        </p>
      </div>
    );
  }

  if (recovering.length > 0) {
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-3">
          <StatusDot tone="warn" className="h-2.5 w-2.5" />
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            {recovering[0].destinationName} is recovering
          </h2>
        </div>
        <p className="text-sm text-ink-2">
          Automatic retries are succeeding —{" "}
          <span className="font-medium text-ink">no action needed right now.</span>{" "}
          {latestEventAt && `Last event received ${timeAgo(latestEventAt)} ago.`}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-3">
        <StatusDot tone="ok" className="h-2.5 w-2.5" />
        <h2 className="text-xl font-semibold tracking-tight text-ink">
          All destinations healthy
        </h2>
      </div>
      {latestEventAt && (
        <p className="text-sm text-ink-2">
          Last event received {timeAgo(latestEventAt)} ago. Every accepted
          event is stored before delivery begins.
        </p>
      )}
    </div>
  );
}

/** Compact incident card with recovery progress — the actionable summary. */
function IncidentCard({ inc }: { inc: Incident }) {
  const meta = incidentMeta(inc.status);
  const c = inc.counts;
  return (
    <div className="space-y-3 rounded-md border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-sm font-semibold text-ink">
          {inc.destinationName}
        </span>
        <StatusChip tone={meta.tone} label={meta.label} />
        <span
          className="ml-auto text-xs text-ink-3"
          title={absoluteTime(inc.openedAt)}
        >
          began {timeAgo(inc.openedAt)} ago
        </span>
      </div>

      <div>
        <div className="grid grid-cols-3 gap-3">
          <span>
            <span className="block text-sm font-semibold text-ok tnum">
              {c.delivered}
            </span>
            <span className="text-2xs text-ink-2">delivered</span>
          </span>
          <span>
            <span
              className={cn(
                "block text-sm font-semibold tnum",
                c.awaitingRetry > 0 ? "text-warn" : "text-ink-3",
              )}
            >
              {c.awaitingRetry}
            </span>
            <span className="text-2xs text-ink-2">retrying</span>
          </span>
          <span>
            <span
              className={cn(
                "block text-sm font-semibold tnum",
                c.failed > 0 ? "text-danger" : "text-ink-3",
              )}
            >
              {c.failed}
            </span>
            <span className="text-2xs text-ink-2">need replay</span>
          </span>
        </div>
        <OutcomeBar
          delivered={c.delivered}
          awaiting={c.awaitingRetry}
          failed={c.failed}
          className="mt-2.5 h-1.5"
        />
      </div>

      <p className="text-xs text-ink-2">
        {c.events} events affected
        {inc.lastFailure && (
          <>
            {" "}· last failure {timeAgo(inc.lastFailure.at)} ago — {inc.lastFailure.reason}
          </>
        )}
      </p>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {c.failed > 0 ? (
          <Link to="/incidents" className={buttonClass("primary", "sm")}>
            Replay {c.failed} failed
          </Link>
        ) : (
          <span className="text-xs font-medium text-ok">
            Automatic recovery is handling the backlog
          </span>
        )}
        <Link
          to="/incidents"
          className={cn(buttonClass("secondary", "sm"), "no-underline")}
        >
          Open incident
        </Link>
      </div>
    </div>
  );
}

function DestinationRows({
  destinations,
}: {
  destinations: import("../fixtures/types.js").Destination[];
}) {
  return (
    <div className="rounded-md border border-line bg-surface">
      {destinations.map((d) => {
        const meta = healthMeta(d.health);
        const failingNow = d.health === "failing" || d.health === "degraded";
        return (
          <div
            key={d.id}
            className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-0 sm:flex-row sm:items-center sm:gap-4"
          >
            <span className="min-w-0 sm:w-44">
              <span className="block truncate text-sm font-medium text-ink" title={d.name}>
                {d.name}
              </span>
              <StatusChip tone={meta.tone} label={meta.label} className="mt-0.5" />
            </span>
            <span className="text-xs text-ink-3 tnum">
              {d.counts24h.delivered} delivered
              {d.counts24h.inFlight > 0 && ` · ${d.counts24h.inFlight} in flight`}
              {d.counts24h.awaitingRetry > 0 && (
                <span className="text-warn"> · {d.counts24h.awaitingRetry} retrying</span>
              )}
              {d.counts24h.failed > 0 && (
                <span className="text-danger"> · {d.counts24h.failed} failed</span>
              )}
            </span>
            <span
              className="min-w-0 flex-1 truncate text-xs text-ink-3 sm:text-right"
              title={d.lastFailure?.reason}
            >
              {d.lastFailure
                ? failingNow
                  ? `last failure ${timeAgo(d.lastFailure.at)} ago`
                  : `previous failure ${timeAgo(d.lastFailure.at)} ago`
                : d.lastDeliveryAt
                  ? `last delivery ${timeAgo(d.lastDeliveryAt)} ago`
                  : "no deliveries yet"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function OverviewPage() {
  const { data, loading, error, stale, needsAuth, refresh } = useOverview();

  if (loading && !data) {
    return (
      <div className="space-y-8">
        <PageHeader title="Overview" subtitle="Loading pipeline status…" />
        <Skeleton className="h-6 w-64" />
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
      <div className="space-y-8">
        <PageHeader title="Overview" subtitle="Pipeline status" />
        <ErrorState resource="pipeline status" />
      </div>
    );
  }
  if (!data) return null;

  const active = data.incidents;
  const empty = data.totals.events === 0;

  return (
    <div className="space-y-8">
      <PageHeader
        title="Overview"
        subtitle={
          empty
            ? "Point a provider at an ingestion endpoint to begin."
            : active.length > 0
              ? "Recovery status across destinations."
              : "All deliveries are flowing."
        }
        actions={
          stale ? (
            <Button size="sm" variant="secondary" onClick={() => void refresh()}>
              Last known state — retry
            </Button>
          ) : undefined
        }
      />

      {stale && (
        <p className="rounded-sm border-l-2 border-warn bg-warn-soft px-3 py-2 text-xs text-ink-2">
          Can’t reach the server right now — showing the last known state.
          Accepted events remain stored and delivery attempts continue in the
          worker.
        </p>
      )}

      <StatusHeadline
        incidents={active}
        latestEventAt={data.latestEventAt}
        empty={empty}
      />

      {active.length > 0 ? (
        <section aria-label="Active incidents">
          <SectionLabel>Active incidents</SectionLabel>
          <div className="grid gap-4 md:grid-cols-2">
            {active.map((inc) => (
              <IncidentCard key={inc.id} inc={inc} />
            ))}
          </div>
        </section>
      ) : empty ? (
        <EmptyState
          icon={<Inbox />}
          headline="No events yet"
          detail="Accepted events are stored before any delivery begins. Send sample events from the playground, or point a provider at an ingestion endpoint."
          action={
            <Link to="/playground" className={buttonClass("primary", "sm")}>
              Open playground
            </Link>
          }
        />
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-line bg-surface px-4 py-3">
          <StatusChip tone="ok" label="Nothing to do" />
          <span className="text-xs text-ink-3">
            Delivery failures will open an incident here automatically.
          </span>
        </div>
      )}

      <section aria-label="Destinations">
        <SectionLabel>Destinations</SectionLabel>
        <DestinationRows destinations={data.destinations} />
      </section>

      {!empty && (
        <section aria-label="Delivery states">
          <SectionLabel>Delivery states</SectionLabel>
          <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 rounded-md border border-line bg-surface px-4 py-2.5 text-xs text-ink-3">
            <span className="tnum">
              <span className="font-medium text-ink-2">{data.totals.events}</span> events ·{" "}
              <span className="font-medium text-ink-2">{data.totals.deliveries}</span>{" "}
              deliveries
            </span>
            <span className="tnum">
              <span className="font-medium text-ink-2">{data.totals.delivered}</span>{" "}
              delivered
            </span>
            {data.totals.inFlight > 0 && (
              <span className="tnum">{data.totals.inFlight} in flight</span>
            )}
            <span className="tnum">
              <span className={data.totals.awaiting > 0 ? "font-medium text-warn" : "font-medium text-ink-2"}>
                {data.totals.awaiting}
              </span>{" "}
              awaiting retry
            </span>
            <span className="tnum">
              <span className={data.totals.failed > 0 ? "font-medium text-danger" : "font-medium text-ink-2"}>
                {data.totals.failed}
              </span>{" "}
              need replay
            </span>
          </p>
        </section>
      )}
    </div>
  );
}
