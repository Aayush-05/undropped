import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  CheckCircle2,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import { api } from "../api/client";
import {
  apiErrorMessage,
  replayDelivery,
  replayIncident,
  type IncidentsData,
} from "../api/data";
import { useLive } from "../api/useLive";
import { useDashboard } from "../components/layout/AppShell";
import { display, AppIcon, Pill, n, age } from "../components/Delivery";
import { Button, buttonClass } from "../components/ui/Button";
import { Dialog } from "../components/ui/Dialog";
import { ErrorState } from "../components/ui/ErrorState";
import { PageHeader } from "../components/ui/PageHeader";
import { SectionSkeleton } from "../components/ui/Skeleton";
import { absoluteTime } from "../lib/time";
import type { Incident } from "../fixtures/types";

export function Wake() {
  const [message, set] = useState("");
  return (
    <div>
      <Button
        onClick={async () => {
          set("Requesting…");
          try {
            const r = await api.post<{ scheduled: boolean }>(
              "/api/worker/check",
            );
            set(
              r.scheduled
                ? "Worker requested."
                : "Check the local worker process.",
            );
          } catch (e) {
            set(apiErrorMessage(e));
          }
        }}
      >
        <RotateCw size={15} />
        Check queue
      </Button>
      <p className="hint" role="status">
        {message}
      </p>
    </div>
  );
}

export function Replay({
  id,
  name,
  count,
  refresh,
}: {
  id: string;
  name: string;
  count?: number;
  refresh: () => Promise<void>;
}) {
  const [open, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const { refresh: sync } = useDashboard();
  const label =
    count === undefined ? "Replay delivery" : "Replay " + n(count, "failure");
  async function replay() {
    wait(true);
    fail("");
    try {
      if (count === undefined) await replayDelivery(id);
      else await replayIncident(id);
      show(false);
      await Promise.all([refresh(), sync()]);
    } catch (e) {
      fail(apiErrorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <Button
        size="sm"
        variant="primary"
        onClick={() => {
          show(true);
          fail("");
        }}
      >
        <RotateCw size={15} />
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={show}
        title={"Replay to " + display(name) + "?"}
        description={
          count === undefined
            ? "Only this failed delivery will be retried."
            : "Retry all remaining failures in this incident (" +
              count +
              " at last refresh). Other apps and successful deliveries are skipped."
        }
        footer={
          <>
            <Button onClick={() => show(false)} disabled={busy}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={replay} variant="primary">
              {busy ? "Queuing…" : "Confirm replay"}
            </Button>
          </>
        }
      >
        <p className="hint mb-4">
          Make sure the receiver is back online. If it already processed a
          request, it may receive it twice. Deduplicate by delivery ID.
        </p>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </Dialog>
    </>
  );
}
function Episode({
  inc,
  refresh,
}: {
  inc: Incident;
  refresh: () => Promise<void>;
}) {
  const c = inc.counts,
    manual = c.manual ?? 0;
  const resolved = !c.failed && !c.awaitingRetry;
  const link =
    "/events?incident=" + inc.id + "&destination=" + inc.destinationId;
  return (
    <article className="panel overflow-hidden">
      <div className="section-head flex-wrap">
        <div className="flex items-center gap-3 flex-wrap">
          <AppIcon name={inc.destinationName} />
          <h2>{display(inc.destinationName)}</h2>
          <Pill
            tone={c.failed || c.overdue ? "bad" : resolved ? "good" : "waiting"}
          >
            {c.failed
              ? "Needs replay"
              : resolved
                ? "Recovered"
                : inc.paused
                  ? "Paused"
                  : c.overdue
                    ? "Overdue"
                    : "Retrying"}
          </Pill>
        </div>
        <span className="hint">Started {age(inc.openedAt).toLowerCase()}</span>
      </div>
      <div className="padded">
        <div className="stats">
          {[
            [c.events, "Affected"],
            [c.delivered - manual, "Auto-recovered"],
            [manual, "Replayed successfully"],
            [c.awaitingRetry, inc.paused ? "On hold" : "In progress"],
            [c.failed, "Need replay"],
          ].map(([num, label]) => (
            <div key={label}>
              <strong>{num}</strong>
              <div className="hint">{label}</div>
            </div>
          ))}
        </div>
        <div className="progress">
          <i style={{ flex: c.delivered, background: "var(--color-ok)" }} />
          <i style={{ flex: c.awaitingRetry, background: "#c78a2b" }} />
          <i style={{ flex: c.failed, background: "var(--color-danger)" }} />
        </div>
        <p className="font-medium mb-2">
          {resolved
            ? "All affected deliveries succeeded."
            : c.failed
              ? "Check the receiver before replaying. Other apps will not be contacted."
              : inc.paused
                ? "Resume this destination to continue."
                : c.overdue
                  ? "A scheduled attempt is overdue."
                  : inc.nextAt
                    ? "Next scheduled attempt · " + absoluteTime(inc.nextAt)
                    : "Sending queued requests…"}
        </p>
        <p className="hint break-all">Last error · {inc.lastFailure?.reason}</p>
      </div>
      <footer className="panel-footer">
        {c.failed > 0 && (
          <Replay
            count={c.failed}
            id={inc.id}
            name={inc.destinationName}
            refresh={refresh}
          />
        )}
        {!!c.overdue && <Wake />}
        <Link to={link} className={buttonClass("secondary", "sm")}>
          View affected events
        </Link>
        {!resolved && (
          <Link
            to={inc.paused ? "/destinations" : "/playground"}
            className="action"
          >
            {inc.paused ? "Manage destination" : "Receiver controls"}{" "}
            <ArrowRight size={15} />
          </Link>
        )}
      </footer>
    </article>
  );
}

export function IncidentsPage() {
  const live = useLive<IncidentsData>("/api/incidents");
  const {
    data: { totals: t },
  } = useDashboard();
  return (
    <div className="stack">
      <PageHeader
        title="Incidents"
        subtitle="One recovery decision per affected app."
      />
      {live.stale && (
        <div role="alert" className="notice">
          Showing the last known incident history.
        </div>
      )}
      {!!(t.unmatched || t.overdue) && (
        <div className="notice">
          <TriangleAlert size={17} />
          {!!t.overdue && (
            <Link className="action" to="/events?status=overdue">
              {t.overdue} overdue
            </Link>
          )}
          {!!t.unmatched && (
            <Link className="action" to="/events?status=unmatched">
              {t.unmatched} without a route
            </Link>
          )}
        </div>
      )}
      {live.loading ? (
        <SectionSkeleton />
      ) : !live.data ? (
        <ErrorState resource="incidents" retry={live.refresh} />
      ) : (
        <>
          {live.data.active.length ? (
            live.data.active.map((inc) => (
              <Episode key={inc.id} inc={inc} refresh={live.refresh} />
            ))
          ) : (
            <div className="panel empty">
              <CheckCircle2 className="text-ok mx-auto mb-3" size={30} />
              <h2>No open incidents</h2>
              <p className="hint mt-2">
                Failed deliveries will be grouped here by destination.
              </p>
              <Link to="/playground" className="action mt-4">
                Simulate an outage <ArrowRight size={15} />
              </Link>
            </div>
          )}
          {!!live.data.resolved.length && (
            <section className="panel">
              <div className="section-head">
                <h2>Resolved incidents</h2>
              </div>
              {live.data.resolved.map((i) => (
                <Link
                  key={i.id}
                  className="history"
                  to={
                    "/events?incident=" +
                    i.id +
                    "&destination=" +
                    i.destinationId
                  }
                >
                  <AppIcon name={i.destinationName} />
                  <b>{display(i.destinationName)}</b>
                  <span className="hint">
                    {i.counts.delivered - (i.counts.manual ?? 0)} automatic ·{" "}
                    {i.counts.manual ?? 0} replayed
                  </span>
                  <time>{absoluteTime(i.closedAt!)}</time>
                  <ArrowRight size={16} />
                </Link>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
