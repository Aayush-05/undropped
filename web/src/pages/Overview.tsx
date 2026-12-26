import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  CircleCheck,
  TriangleAlert,
  Clock3,
  Inbox,
  FlaskConical,
  ChevronRight,
  Webhook,
} from "lucide-react";
import { useDashboard } from "../components/layout/AppShell";
import {
  AppIcon,
  display,
  n,
  age,
  EventRow,
  Pill,
} from "../components/Delivery";
import { Mark } from "../brand/Logo";
import { useLive } from "../api/useLive";
import type { Page } from "../api/data";
import { ErrorState } from "../components/ui/ErrorState";
import { EventListSkeleton } from "../components/ui/Skeleton";
import { buttonClass } from "../components/ui/Button";
import { healthMeta } from "../lib/status";
import { CopyButton } from "../components/ui/CopyButton";
import { Wake } from "./Incidents";

export function OverviewPage() {
  const { data } = useDashboard();
  const { totals: t, incidents, destinations, latestEventAt } = data;
  const events = useLive<Page>("/api/events?paged=1&limit=5");
  const pending = t.awaiting + t.inFlight;
  const problem = t.failed || t.overdue || t.unmatched;
  const Icon = problem
    ? TriangleAlert
    : pending
      ? Clock3
      : t.events
        ? CircleCheck
        : Inbox;
  const names = incidents
    .filter((i) => i.counts.failed || i.counts.awaitingRetry)
    .map((i) => display(i.destinationName))
    .join(", ");
  const title = t.failed
    ? n(t.failed, "delivery", "deliveries") + " to replay"
    : t.overdue
      ? n(t.overdue, "overdue delivery", "overdue deliveries")
      : t.unmatched
        ? n(t.unmatched, "event", "events") + " without a route"
        : t.held
          ? n(t.held, "delivery", "deliveries") + " on hold"
          : pending
            ? n(pending, "delivery", "deliveries") + " in progress"
            : t.events
              ? "All deliveries complete"
              : "Ready for your first event";
  const detail = t.failed
    ? "Retries stopped for " +
      (names || "a destination") +
      ". Check the receiver before replaying."
    : t.overdue
      ? "The worker missed a deadline. Check the queue before sending more events."
      : t.unmatched
        ? "These events were stored, but no destination matched their type."
        : t.held
          ? "Resume the paused destination to release its queue."
          : names
            ? "Waiting for " + names + ". Retries run automatically."
            : latestEventAt
              ? "Last event " +
                age(latestEventAt).toLowerCase() +
                " · " +
                n(t.delivered, "successful delivery", "successful deliveries") +
                " across " +
                n(destinations.length, "destination") +
                "."
              : "Use the playground to see what happens when an app goes down.";
  return (
    <div className="stack">
      <div className="headline">
        <div
          className={
            "headline-icon " + (problem ? "bad" : pending ? "waiting" : "good")
          }
        >
          <Icon size={25} />
        </div>
        <div className="grow min-w-0">
          <h1 className="page-title">{title}</h1>
          <p className="hint mt-1">{detail}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {!!t.overdue && <Wake />}
          <Link
            className={buttonClass("primary")}
            to={
              t.failed
                ? "/incidents"
                : t.overdue
                  ? "/events?status=overdue"
                  : t.unmatched
                    ? "/events?status=unmatched"
                    : t.held
                      ? "/destinations"
                      : names
                        ? "/incidents"
                        : "/playground"
            }
          >
            {problem || names || t.held ? (
              <>
                {t.unmatched && !t.failed && !t.overdue
                  ? "View events"
                  : t.overdue && !t.failed
                    ? "View queue"
                    : t.held && !t.failed && !t.unmatched
                      ? "Manage destinations"
                      : "Review incidents"}
                <ArrowRight size={16} />
              </>
            ) : (
              <>
                <FlaskConical size={16} />
                Send test event
              </>
            )}
          </Link>
        </div>
      </div>
      <section className="panel">
        <div className="section-head">
          <h2>Delivery routes</h2>
          <Link className="action" to="/destinations">
            Manage routes <ArrowUpRight size={15} />
          </Link>
        </div>
        <div className="route-map grid-paper">
          <div className="source node">
            <div className="kicker flex gap-2 items-center">
              <Webhook size={16} />
              Incoming events
            </div>
            <strong>{t.events.toLocaleString()}</strong>
            <div className="flex items-center gap-2">
              Ingestion URL{" "}
              <CopyButton value={data.ingestUrl} title="Copy ingestion URL" />
            </div>
          </div>
          <div className="connector">
            <i />
          </div>
          <Link className="router" to="/events">
            <Mark className="size-14" />
            <b>Undropped</b>
            <small>{n(t.deliveries, "delivery", "deliveries")}</small>
          </Link>
          <div className="targets">
            {destinations.map((d, i) => {
              const c = d.counts24h,
                meta = healthMeta(d.health),
                queue = (c.pending ?? 0) + c.inFlight + c.awaitingRetry;
              const tone = d.paused
                ? "plain"
                : c.failed
                  ? "bad"
                  : queue
                    ? "waiting"
                    : c.delivered
                      ? "good"
                      : "plain";
              const delta = (i - (destinations.length - 1) / 2) * 76;
              return (
                <Link
                  key={d.id}
                  className={"target node " + tone}
                  to={"/events?destination=" + d.id}
                >
                  <svg
                    className="branch"
                    viewBox="0 0 140 76"
                    preserveAspectRatio="none"
                    aria-hidden
                  >
                    <path
                      d={`M0 ${38 - delta} H25 C81 ${38 - delta} 56 38 112 38 H140`}
                    />
                    <circle cx="138" cy="38" r="3" />
                  </svg>
                  <AppIcon name={d.name} />
                  <span className="grow min-w-0">
                    <b className="truncate block">{display(d.name)}</b>
                    <small>
                      {c.delivered.toLocaleString()} delivered
                      {queue > 0 ? " · " + queue + " open" : ""}
                    </small>
                  </span>
                  <Pill tone={tone}>
                    {d.paused
                      ? "Paused"
                      : c.failed
                        ? c.failed + " failed"
                        : c.awaitingRetry
                          ? "Retrying"
                          : queue
                            ? "Sending"
                            : d.health === "idle"
                              ? "Idle"
                              : meta.label}
                  </Pill>
                  <ChevronRight className="text-ink-3" size={15} />
                </Link>
              );
            })}
          </div>
        </div>
        <div className="map-foot">
          {[
            ["Delivered", t.delivered, "good", "delivered"],
            ["In progress", pending - t.held, "waiting", "awaiting"],
            ["Failed", t.failed, "bad", "failed"],
            ["On hold", t.held, "plain", "held"],
            ["No route", t.unmatched, "plain", "unmatched"],
          ].map(([label, value, tone, status]) => (
            <Link
              key={label}
              to={"/events?status=" + status}
              className={String(tone)}
            >
              <i />
              {label} <b>{value.toLocaleString()}</b>
            </Link>
          ))}
        </div>
      </section>
      <section className="panel overflow-hidden">
        <div className="section-head">
          <h2>Recent events</h2>
          <Link className="action" to="/events">
            View all events <ArrowRight size={15} />
          </Link>
        </div>
        {events.loading ? (
          <EventListSkeleton rows={3} />
        ) : events.error && !events.data ? (
          <ErrorState resource="events" retry={events.refresh} />
        ) : events.data?.items.length ? (
          events.data.items.map((ev) => (
            <EventRow key={ev.id} ev={ev} to={"/events?id=" + ev.id} />
          ))
        ) : (
          <div className="empty">
            New events will appear here.{" "}
            <Link className="action" to="/playground">
              Try the playground
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
