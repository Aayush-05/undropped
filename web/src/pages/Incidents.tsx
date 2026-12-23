import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip } from "../components/ui/Status";
import { EmptyState } from "../components/ui/EmptyState";
import { Button, buttonClass } from "../components/ui/Button";
import { OutcomeBar } from "../components/ui/OutcomeBar";
import { ErrorState } from "../components/ui/ErrorState";
import { SectionSkeleton } from "../components/ui/Skeleton";
import { useFixtures } from "../fixtures/store";
import type { Incident } from "../fixtures/types";
import { incidentMeta, sortIncidents } from "../lib/status";
import { absoluteTime, timeAgo } from "../lib/time";
import { cn } from "../lib/cn";

function SectionLabel({ children }: { children: string }) {
  return (
    <h2 className="mb-2.5 text-2xs font-medium uppercase tracking-widest text-ink-3">
      {children}
    </h2>
  );
}

function Stat({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone?: "ok" | "warn" | "danger";
}) {
  return (
    <div className="min-w-0">
      <p
        className={cn(
          "text-lg font-semibold leading-none tnum",
          tone === "ok"
            ? "text-ok"
            : tone === "warn"
              ? "text-warn"
              : tone === "danger"
                ? "text-danger"
                : "text-ink",
        )}
      >
        {value}
      </p>
      <p className="mt-1.5 text-2xs font-medium uppercase tracking-wide text-ink-3">
        {label}
      </p>
    </div>
  );
}

function IncidentBlock({ inc }: { inc: Incident }) {
  const meta = incidentMeta(inc.status);
  const c = inc.counts;

  return (
    <section className="rounded-md border border-line bg-surface">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 border-b border-line px-5 py-4">
        <h3 className="text-base font-semibold tracking-tight text-ink">
          {inc.destinationName}
        </h3>
        <StatusChip tone={meta.tone} label={meta.label} />
        <span
          className="ml-auto text-xs text-ink-3"
          title={absoluteTime(inc.openedAt)}
        >
          began {timeAgo(inc.openedAt)} ago
        </span>
      </div>

      <div className="space-y-4 px-5 py-4">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4 sm:gap-x-8">
          <Stat value={c.events} label="events affected" />
          <Stat value={c.delivered} label="recovered automatically" tone="ok" />
          <Stat
            value={c.awaitingRetry}
            label="still retrying"
            tone={c.awaitingRetry > 0 ? "warn" : undefined}
          />
          <Stat
            value={c.failed}
            label="need replay"
            tone={c.failed > 0 ? "danger" : undefined}
          />
        </div>

        <OutcomeBar
          delivered={c.delivered}
          awaiting={c.awaitingRetry}
          failed={c.failed}
          className="h-1.5"
        />

        <p className="text-sm leading-relaxed text-ink-2">
          {inc.status === "needs_intervention" ? (
            <>
              Automatic retries stopped after {inc.destinationName} failed six
              times in a row.{" "}
              <span className="font-medium text-danger">
                {c.failed} deliveries are parked as failed
              </span>{" "}
              and will not be retried again until you replay them.
            </>
          ) : inc.status === "recovering" ? (
            <>
              {inc.destinationName} failed intermittently and is back within its
              retry budget.{" "}
              <span className="font-medium text-ink">
                Recovery is automatic — deliveries that are already succeeding
                are never replayed.
              </span>
            </>
          ) : (
            <>Every delivery in this episode recovered automatically.</>
          )}
        </p>

        {inc.lastFailure && (
          <p className="text-xs text-ink-3">
            Last failure {timeAgo(inc.lastFailure.at)} ago —{" "}
            {inc.lastFailure.reason}
            {inc.lastSuccessAt &&
              ` · last success ${timeAgo(inc.lastSuccessAt)} ago`}
          </p>
        )}

        <div className="space-y-2 border-t border-line pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            {c.failed > 0 ? (
              <Button
                size="sm"
                variant="primary"
                disabled
                title="Replays only the failed deliveries of this episode — wired in Milestone 4"
              >
                Replay {c.failed} failed deliveries
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                disabled
                title="Nothing to replay — automatic recovery is handling the backlog"
              >
                Nothing to replay
              </Button>
            )}
            <Link
              to={`/events?destination=${inc.destinationId}&status=${inc.status === "needs_intervention" ? "failed" : "awaiting"}`}
              className={cn(buttonClass("secondary", "sm"), "no-underline")}
            >
              View affected events
            </Link>
          </div>
          <p className="text-xs text-ink-3">
            Replay is scoped to this episode — deliveries may arrive more than
            once, so destinations should deduplicate by delivery id.
            {c.failed > 0
              ? " The replay action activates when the live pipeline connects (Milestone 4); until then this is fixture preview data."
              : ""}
          </p>
        </div>
      </div>
    </section>
  );
}

function ResolvedRow({ inc }: { inc: Incident }) {
  const c = inc.counts;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2.5 text-ink-3 last:border-0">
      <CheckCircle2 className="h-4 w-4 text-ok" />
      <span className="text-sm font-medium text-ink-2">
        {inc.destinationName}
      </span>
      <span className="min-w-0 truncate text-xs" title={`${absoluteTime(inc.openedAt)} → ${inc.closedAt ? absoluteTime(inc.closedAt) : ""}`}>
        {timeAgo(inc.openedAt)} ago → {inc.closedAt ? `${timeAgo(inc.closedAt)} ago` : "recently"}
      </span>
      <span className="ml-auto text-xs tnum">
        {c.events} events · {c.deliveries} deliveries · all recovered
      </span>
    </div>
  );
}

export function IncidentsPage() {
  const { incidents, scenario } = useFixtures();
  const active = sortIncidents(incidents.filter((i) => i.status !== "resolved"));
  const resolved = incidents.filter((i) => i.status === "resolved");

  if (scenario === "loading") {
    return (
      <div className="space-y-7">
        <PageHeader title="Incidents" subtitle="Loading incidents…" />
        <SectionSkeleton />
        <SectionSkeleton />
      </div>
    );
  }
  if (scenario === "error") {
    return (
      <div className="space-y-7">
        <PageHeader title="Incidents" subtitle="Recovery workspace" />
        <ErrorState resource="incidents" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Incidents"
        subtitle={
          active.length > 0
            ? "Failures grouped by destination episode — one problem, not a hundred rows."
            : resolved.length > 0
              ? "No open incidents. Resolved episodes stay visible below."
              : "When a destination starts failing, its deliveries group here automatically."
        }
      />

      {active.length > 0 ? (
        <section aria-label="Active incidents" className="space-y-5">
          <SectionLabel>Active</SectionLabel>
          {active.map((inc) => (
            <IncidentBlock key={inc.id} inc={inc} />
          ))}
        </section>
      ) : (
        <EmptyState
          icon={<CheckCircle2 />}
          headline="No open incidents"
          detail="Recovery decisions belong here: when a destination degrades, undropped groups every affected delivery into one episode with its own recovery progress, so hundreds of failures stay one problem."
        />
      )}

      {resolved.length > 0 && (
        <section aria-label="Resolved incidents">
          <SectionLabel>Resolved — last 24h</SectionLabel>
          <div className="rounded-md border border-line bg-surface">
            {resolved.map((inc) => (
              <ResolvedRow key={inc.id} inc={inc} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
