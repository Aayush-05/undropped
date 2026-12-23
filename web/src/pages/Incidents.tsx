import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { StatusChip } from "../components/ui/Status";
import { EmptyState } from "../components/ui/EmptyState";
import { Button, buttonClass } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { OutcomeBar } from "../components/ui/OutcomeBar";
import { ErrorState } from "../components/ui/ErrorState";
import { AccessScreen } from "../components/ui/AccessScreen";
import { SectionSkeleton } from "../components/ui/Skeleton";
import { useIncidents, replayIncident, apiErrorMessage } from "../api/data.js";
import type { Incident } from "../fixtures/types.js";
import { incidentMeta } from "../lib/status";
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

function IncidentBlock({
  inc,
  onReplay,
}: {
  inc: Incident;
  onReplay: (inc: Incident) => void;
}) {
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
              Each of these {c.failed} deliveries exhausted its retry budget —
              undropped will not send them again until you replay them.
              <span className="text-danger"> Automatic recovery has stopped for
              them.</span>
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
            Last failure {timeAgo(inc.lastFailure.at)} ago — {inc.lastFailure.reason}
            {inc.lastSuccessAt &&
              ` · last success ${timeAgo(inc.lastSuccessAt)} ago`}
          </p>
        )}

        <div className="space-y-2 border-t border-line pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            {c.failed > 0 ? (
              <Button size="sm" variant="primary" onClick={() => onReplay(inc)}>
                Replay {c.failed} failed deliveries
              </Button>
            ) : (
              <span className="text-xs font-medium text-ok">
                Nothing to replay — automatic recovery is handling the backlog
              </span>
            )}
            <Link
              to={`/events?destination=${inc.destinationId}&status=${inc.status === "needs_intervention" ? "failed" : "awaiting"}`}
              className={cn(buttonClass("secondary", "sm"), "no-underline")}
            >
              View affected events
            </Link>
          </div>
          <p className="text-xs text-ink-3">
            Replay is scoped to this episode — only its failed deliveries are
            re-sent, as a fresh retry cycle. Deliveries may arrive more than
            once, so destinations should deduplicate by delivery id.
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
      <span className="text-sm font-medium text-ink-2">{inc.destinationName}</span>
      <span
        className="min-w-0 truncate text-xs"
        title={`${absoluteTime(inc.openedAt)} → ${inc.closedAt ? absoluteTime(inc.closedAt) : ""}`}
      >
        {timeAgo(inc.openedAt)} ago →{" "}
        {inc.closedAt ? `${timeAgo(inc.closedAt)} ago` : "recently"}
      </span>
      <span className="ml-auto text-xs tnum">
        {c.events} events · {c.deliveries} deliveries · all recovered
      </span>
    </div>
  );
}

export function IncidentsPage() {
  const { data, loading, error, stale, needsAuth, refresh } = useIncidents();
  const [target, setTarget] = useState<Incident | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const doReplay = async (inc: Incident) => {
    setBusy(true);
    setResult(null);
    try {
      const n = await replayIncident(inc.id);
      setResult({
        ok: true,
        text: `${n} ${n === 1 ? "delivery" : "deliveries"} queued for retry to ${inc.destinationName}.`,
      });
      setTarget(null);
      await refresh();
    } catch (err) {
      setResult({ ok: false, text: apiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-7">
        <PageHeader title="Incidents" subtitle="Loading incidents…" />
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
        <PageHeader title="Incidents" subtitle="Recovery workspace" />
        <ErrorState resource="incidents" />
      </div>
    );
  }
  if (!data) return null;

  const active = data.active;
  const resolved = data.resolved;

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
        actions={
          stale ? (
            <Button size="sm" variant="secondary" onClick={() => void refresh()}>
              Last known state — retry
            </Button>
          ) : undefined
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

      {active.length > 0 ? (
        <section aria-label="Active incidents" className="space-y-5">
          <SectionLabel>Active</SectionLabel>
          {active.map((inc) => (
            <IncidentBlock key={inc.id} inc={inc} onReplay={setTarget} />
          ))}
        </section>
      ) : resolved.length > 0 ? (
        <EmptyState
          icon={<CheckCircle2 />}
          headline="Nothing needs intervention"
          detail="No open episodes. When a destination degrades, undropped groups every affected delivery here with its own recovery progress — resolved episodes below are history, not a live problem."
        />
      ) : (
        <EmptyState
          icon={<CheckCircle2 />}
          headline="No open incidents"
          detail="When a destination starts failing, its deliveries group here automatically. Send events from the playground to watch an episode form and recover."
        />
      )}

      {resolved.length > 0 && (
        <section aria-label="Resolved incidents">
          <SectionLabel>Resolved — history preserved</SectionLabel>
          <div className="rounded-md border border-line bg-surface">
            {resolved.map((inc) => (
              <ResolvedRow key={inc.id} inc={inc} />
            ))}
          </div>
        </section>
      )}

      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
        title="Replay failed deliveries?"
        description={
          target
            ? `Exactly ${target.counts.failed} failed deliveries to ${target.destinationName} will be re-sent as a new retry cycle. Deliveries already delivered or currently succeeding are not touched. Deliveries may arrive more than once — destinations should deduplicate by delivery id.`
            : ""
        }
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTarget(null)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void doReplay(target!)}
              disabled={busy}
            >
              {busy ? "Replaying…" : `Replay ${target?.counts.failed ?? 0}`}
            </Button>
          </>
        }
      />
    </div>
  );
}
