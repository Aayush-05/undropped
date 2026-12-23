import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip } from "../components/ui/Status";
import { EmptyState } from "../components/ui/EmptyState";
import { Button, buttonClass } from "../components/ui/Button";
import { cn } from "../lib/cn";
import { OutcomeBar } from "../components/ui/OutcomeBar";
import { useFixtures } from "../fixtures/store";
import type { Incident } from "../fixtures/types";
import { incidentMeta } from "../lib/status";
import { absoluteTime, timeAgo } from "../lib/time";

function SectionLabel({ children }: { children: string }) {
  return (
    <h2 className="mb-2 text-2xs font-medium uppercase tracking-widest text-ink-3">
      {children}
    </h2>
  );
}

function IncidentBlock({ inc }: { inc: Incident }) {
  const meta = incidentMeta(inc.status);
  const c = inc.counts;

  return (
    <section className="rounded-md border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line px-4 py-3">
        <StatusChip tone={meta.tone} label={meta.label} />
        <span className="text-sm font-medium text-ink">{inc.destinationName}</span>
        <span
          className="text-xs text-ink-3"
          title={absoluteTime(inc.openedAt)}
        >
          began {timeAgo(inc.openedAt)} ago
        </span>
      </div>

      <div className="space-y-3.5 px-4 py-3.5">
        <div>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="flex items-baseline gap-1">
              <span className="text-sm font-medium text-ok tnum">{c.delivered}</span>
              <span className="text-xs text-ink-2">delivered</span>
            </span>
            <span className="flex items-baseline gap-1">
              <span
                className={cn(
                  "text-sm font-medium tnum",
                  c.awaitingRetry > 0 ? "text-warn" : "text-ink-3",
                )}
              >
                {c.awaitingRetry}
              </span>
              <span className="text-xs text-ink-2">awaiting retry</span>
            </span>
            <span className="flex items-baseline gap-1">
              <span
                className={cn(
                  "text-sm font-medium tnum",
                  c.failed > 0 ? "text-danger" : "text-ink-3",
                )}
              >
                {c.failed}
              </span>
              <span className="text-xs text-ink-2">failed</span>
            </span>
            <span className="ml-auto text-xs text-ink-3">
              {c.events} events affected
            </span>
          </div>
          <OutcomeBar
            delivered={c.delivered}
            awaiting={c.awaitingRetry}
            failed={c.failed}
            className="mt-2.5"
          />
        </div>

        <p className="text-sm text-ink-2">
          {inc.status === "recovering" ? (
            <>
              Automatic recovery is in progress —{" "}
              <span className="font-medium text-ink">
                no action needed while retries are succeeding.
              </span>
            </>
          ) : (
            <>
              Automatic retries have stopped for{" "}
              <span className="font-medium text-danger">
                {c.failed} deliveries
              </span>
              . Replay them once{" "}
              <span className="font-mono text-xs">{inc.destinationName}</span>{" "}
              is accepting requests again.
            </>
          )}
        </p>

        <p className="text-xs text-ink-3">
          {inc.lastFailure && (
            <>
              Last failure {timeAgo(inc.lastFailure.at)} ago — {inc.lastFailure.reason}
            </>
          )}
          {inc.lastFailure && inc.lastSuccessAt && " · "}
          {inc.lastSuccessAt && (
            <>Last success {timeAgo(inc.lastSuccessAt)} ago</>
          )}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={c.failed > 0 ? "primary" : "secondary"}
            disabled
            title={
              c.failed > 0
                ? "Replays failed deliveries scoped to this incident (Milestone 4)"
                : "Nothing to replay — automatic recovery is handling the backlog"
            }
          >
            {c.failed > 0 ? `Replay ${c.failed} failed` : "Nothing to replay"}
          </Button>
          <Link
            to={`/events?destination=${inc.destinationId}&status=failed`}
            className={cn(buttonClass("secondary", "sm"), "no-underline")}
          >
            View failed events
          </Link>
        </div>
      </div>
    </section>
  );
}

export function IncidentsPage() {
  const { incidents, scenario } = useFixtures();
  const active = incidents.filter((i) => i.status !== "resolved");
  const resolved = incidents.filter((i) => i.status === "resolved");

  return (
    <div className="space-y-7">
      <PageHeader
        title="Incidents"
        subtitle={
          active.length > 0
            ? "Failures grouped by destination episode. Replay is scoped — recovering deliveries are left alone."
            : "Destination failures group here automatically."
        }
      />

      {active.length > 0 || resolved.length > 0 ? (
        <>
          {active.length > 0 && (
            <section aria-label="Active incidents" className="space-y-4">
              <SectionLabel>Active</SectionLabel>
              {active.map((inc) => (
                <IncidentBlock key={inc.id} inc={inc} />
              ))}
            </section>
          )}

          {resolved.length > 0 && (
            <section aria-label="Resolved incidents">
              <SectionLabel>Resolved</SectionLabel>
              <div className="rounded-md border border-line bg-surface">
                {resolved.map((inc) => (
                  <div
                    key={inc.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-3 text-ink-3 last:border-0"
                  >
                    <CheckCircle2 className="h-4 w-4 text-ok" />
                    <span className="text-sm font-medium text-ink-2">
                      {inc.destinationName}
                    </span>
                    <span className="text-xs">
                      {absoluteTime(inc.openedAt)} → {inc.closedAt
                        ? absoluteTime(inc.closedAt)
                        : "recently"}
                    </span>
                    <span className="ml-auto text-xs tnum">
                      {inc.counts.deliveries} deliveries · all recovered
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <EmptyState
          icon={<CheckCircle2 />}
          headline={scenario === "empty" ? "No incidents" : "No open incidents"}
          detail="When a destination starts failing, undropped groups every affected delivery into one episode and tracks recovery here — so hundreds of failures stay one problem, not hundreds."
        />
      )}
    </div>
  );
}
