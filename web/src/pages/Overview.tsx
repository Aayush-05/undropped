import { Link } from "react-router-dom";
import { Inbox, ChevronRight } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip, StatusDot } from "../components/ui/Status";
import { EmptyState } from "../components/ui/EmptyState";
import { useFixtures } from "../fixtures/store";
import { stateTotals } from "../fixtures/data";
import { incidentMeta, healthMeta } from "../lib/status";
import { absoluteTime, timeAgo } from "../lib/time";
import { buttonClass } from "../components/ui/Button";
import { cn } from "../lib/cn";

function SectionLabel({ children }: { children: string }) {
  return (
    <h2 className="mb-2 text-2xs font-medium uppercase tracking-widest text-ink-3">
      {children}
    </h2>
  );
}

function IncidentRow({ incident }: { incident: ReturnType<typeof useFixtures>["incidents"][number] }) {
  const meta = incidentMeta(incident.status);
  const c = incident.counts;
  return (
    <Link
      to="/incidents"
      className="group flex items-center gap-3 border-b border-line px-4 py-3 last:border-0 hover:bg-subtle/60"
    >
      <StatusChip tone={meta.tone} label={meta.label} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="min-w-0 truncate text-sm font-medium text-ink">
            {incident.destinationName}
          </span>
          <span
            className="text-xs text-ink-3"
            title={absoluteTime(incident.openedAt)}
          >
            began {timeAgo(incident.openedAt)} ago
          </span>
        </div>
        <p className="mt-0.5 truncate text-xs text-ink-2">
          {c.events} events · {c.deliveries} deliveries ·{" "}
          {incident.status === "needs_intervention" ? (
            <>
              <span className="font-medium text-danger">{c.failed} failed</span>
              {c.awaitingRetry > 0 && <> · {c.awaitingRetry} retrying</>}
            </>
          ) : (
            <>
              <span className="font-medium text-ok">{c.delivered} recovered</span>
              {c.awaitingRetry > 0 && <> · {c.awaitingRetry} retrying</>}
            </>
          )}
        </p>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-3 group-hover:text-ink" />
    </Link>
  );
}

function StateStrip() {
  const { events } = useFixtures();
  const t = stateTotals(events);
  const items: Array<{ label: string; value: number; cls?: string }> = [
    { label: "events received", value: events.length },
    { label: "delivered", value: t.delivered },
    { label: "in flight", value: t.inflight },
    { label: "awaiting retry", value: t.awaiting, cls: t.awaiting > 0 ? "text-warn" : undefined },
    { label: "needs replay", value: t.failed, cls: t.failed > 0 ? "text-danger" : undefined },
  ];
  return (
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-md border border-line bg-surface px-4 py-3">
      {items.map((it) => (
        <span key={it.label} className="flex items-baseline gap-1.5">
          <span className={cn("text-sm font-medium tnum", it.cls)}>{it.value}</span>
          <span className="text-xs text-ink-3">{it.label}</span>
        </span>
      ))}
      <span className="ml-auto text-2xs text-ink-3">last 24h</span>
    </div>
  );
}

function DestinationRows() {
  const { destinations } = useFixtures();
  return (
    <div className="rounded-md border border-line bg-surface">
      {destinations.map((d) => {
        const meta = healthMeta(d.health);
        return (
          <div
            key={d.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-3 last:border-0"
          >
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
              {d.name}
            </span>
            <StatusChip tone={meta.tone} label={meta.label} />
            <span className="text-xs text-ink-3 tnum">
              {d.counts24h.delivered} delivered
              {d.counts24h.awaitingRetry > 0 && (
                <span className="text-warn"> · {d.counts24h.awaitingRetry} retrying</span>
              )}
              {d.counts24h.failed > 0 && (
                <span className="text-danger"> · {d.counts24h.failed} failed</span>
              )}
            </span>
            <span className="w-32 text-right text-xs text-ink-3">
              {d.lastFailure
                ? `failing since ${timeAgo(d.lastFailure.at)} ago`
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
  const { incidents, events, scenario } = useFixtures();
  const latest = events[0];

  return (
    <div className="space-y-7">
      <PageHeader
        title="Overview"
        subtitle={
          scenario === "empty" && events.length === 0
            ? "No events received yet."
            : incidents.length > 0
              ? "Recovery status across destinations."
              : "All deliveries are flowing."
        }
      />

      {incidents.length > 0 ? (
        <section aria-labelledby="active-incidents">
          <SectionLabel>Active incidents</SectionLabel>
          <div className="rounded-md border border-line bg-surface">
            {incidents.map((inc) => (
              <IncidentRow key={inc.id} incident={inc} />
            ))}
          </div>
        </section>
      ) : events.length === 0 ? (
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
          <StatusDot tone="ok" />
          <span className="text-sm font-medium text-ink">All destinations healthy</span>
          {latest && (
            <span className="text-xs text-ink-3">
              Last event received {timeAgo(latest.receivedAt)} ago
            </span>
          )}
        </div>
      )}

      {events.length > 0 && (
        <section aria-label="Delivery states">
          <SectionLabel>Delivery states</SectionLabel>
          <StateStrip />
        </section>
      )}

      <section aria-labelledby="destinations">
        <SectionLabel>Destinations</SectionLabel>
        <DestinationRows />
      </section>
    </div>
  );
}
