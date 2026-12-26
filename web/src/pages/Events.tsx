import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Search,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  RotateCcw,
} from "lucide-react";
import { useDashboard } from "../components/layout/AppShell";
import { useLive } from "../api/useLive";
import { api } from "../api/client";
import { apiErrorMessage } from "../api/data";
import type { EventDetail, Page } from "../api/data";
import {
  AppIcon,
  display,
  EventName,
  EventRow,
  Pill,
  n,
} from "../components/Delivery";
import { absoluteTime, clockTime, formatBytes, timeAgo } from "../lib/time";
import { Input, Select } from "../components/ui/Field";
import { Button } from "../components/ui/Button";
import { ErrorState } from "../components/ui/ErrorState";
import { CopyButton } from "../components/ui/CopyButton";
import { EventListSkeleton, SectionSkeleton } from "../components/ui/Skeleton";
import { PageHeader } from "../components/ui/PageHeader";
import { Replay, Wake } from "./Incidents";
import { useMediaQuery } from "../lib/useMediaQuery";
import { eventParams } from "../lib/eventParams";

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  const [full, expand] = useState(false);
  const text = JSON.stringify(value, null, 2);
  return (
    <section className="detail-part">
      <div className="flex items-center justify-between">
        <h3>{title}</h3>
        <CopyButton label="Copy JSON" value={text} />
      </div>
      <pre>{full ? text : text.slice(0, 16000)}</pre>
      {!full && text.length > 16000 && (
        <Button size="sm" className="mt-3" onClick={() => expand(true)}>
          Show full payload
        </Button>
      )}
    </section>
  );
}

function Delivery({
  d,
  refresh,
}: {
  d: EventDetail["deliveries"][number];
  refresh: () => Promise<void>;
}) {
  const ok = d.status === "delivered",
    failed = d.status === "failed",
    paused = d.paused && !failed && !ok && d.status !== "in_flight";
  const remaining = d.nextAttemptAt
    ? Date.parse(d.nextAttemptAt) - Date.now()
    : 0;
  const overdue = !paused && !ok && !failed && remaining < -15000;
  const label = ok
    ? d.cycle > 1
      ? "Replayed"
      : d.attemptCount > 1
        ? "Recovered"
        : "Delivered"
    : failed
      ? "Failed"
      : paused
        ? "On hold"
        : overdue
          ? "Overdue"
          : d.status === "in_flight"
            ? "Sending"
            : d.status === "pending"
              ? "Queued"
              : "Retrying";
  return (
    <article className="delivery">
      <div className="flex flex-wrap items-center gap-2">
        <AppIcon name={d.destinationName} />
        <b className="grow break-all">{display(d.destinationName)}</b>
        <Pill
          tone={
            ok
              ? "good"
              : failed || overdue
                ? "bad"
                : paused
                  ? "plain"
                  : "waiting"
          }
        >
          {label}
        </Pill>
      </div>
      <details className="meta">
        <summary>Destination and delivery ID</summary>
        <p>{d.url}</p>
        <code>{d.id}</code>
        <CopyButton title="Copy delivery ID" value={d.id} />
      </details>
      {d.attempts.map((a, i) => (
        <div key={a.id}>
          {a.cycle > 1 && d.attempts[i - 1]?.cycle !== a.cycle && (
            <div className="divider">
              <RotateCcw size={13} />
              Manual replay · cycle {a.cycle}
            </div>
          )}
          <details className="attempt">
            <summary>
              <span>#{a.attemptNumber}</span>
              <time title={absoluteTime(a.startedAt)}>
                {clockTime(a.startedAt)}
              </time>
              <strong
                className={
                  a.outcome === "success"
                    ? "text-ok"
                    : a.outcome === "in_progress"
                      ? ""
                      : "text-danger"
                }
              >
                {a.statusCode
                  ? "HTTP " + a.statusCode
                  : a.outcome.replaceAll("_", " ")}
              </strong>
              <span>{a.latencyMs != null ? a.latencyMs + " ms" : ""}</span>
              <ChevronDown size={14} />
            </summary>
            <div className="trace">
              <p>
                {absoluteTime(a.startedAt)} · {a.outcome.replaceAll("_", " ")}
              </p>
              <p>{a.detail || "Waiting for a response."}</p>
              <code>{a.id}</code>
              <CopyButton title="Copy attempt ID" value={a.id} />
            </div>
          </details>
        </div>
      ))}
      {failed ? (
        <div className="delivery-action">
          <span>
            {d.attemptCount >= d.maxAttempts
              ? "Retry limit reached"
              : "Non-retryable response"}
          </span>
          <Replay id={d.id} name={d.destinationName} refresh={refresh} />
        </div>
      ) : paused ? (
        <Link className="action mt-2" to="/destinations">
          Resume from Destinations
        </Link>
      ) : overdue ? (
        <div className="delivery-action">
          <span>Overdue by {timeAgo(d.nextAttemptAt!)}</span>
          <Wake />
        </div>
      ) : !ok && d.status === "awaiting_retry" ? (
        <p className="next">
          {remaining > 0
            ? "Next try in about " + Math.ceil(remaining / 1000) + "s"
            : "Retry is due"}{" "}
          · attempt {d.attemptCount + 1} of {d.maxAttempts}
        </p>
      ) : null}
    </article>
  );
}
function Inspector({ id }: { id: string }) {
  const [routing, setRouting] = useState(false);
  const [routeError, setRouteError] = useState("");
  const detail = useLive<EventDetail>("/api/events/" + encodeURIComponent(id));
  if (detail.loading)
    return (
      <div className="padded">
        <SectionSkeleton />
      </div>
    );
  const e = detail.data;
  if (!e) return <ErrorState resource="this event" retry={detail.refresh} />;
  return (
    <>
      {detail.stale && (
        <div className="notice">Showing previous event details. Retrying…</div>
      )}
      <div className="detail-part">
        <EventName type={e.type} />
        <div className="hint mt-2">
          {absoluteTime(e.receivedAt)} · {formatBytes(e.payloadBytes)} ·{" "}
          {e.source}
        </div>
        <div className="id-row">
          <code>{e.id}</code>
          <CopyButton title="Copy event ID" value={e.id} />
        </div>
      </div>
      <section className="detail-part">
        <h3>
          Deliveries <span className="hint">· {e.deliveries.length}</span>
        </h3>
        {e.deliveries.length ? (
          e.deliveries.map((d) => (
            <Delivery key={d.id} d={d} refresh={detail.refresh} />
          ))
        ) : (
          <div className="notice mt-3">
            Stored without delivery. No destination matched this event.{" "}
            <Link className="action" to="/destinations">
              Review routes
            </Link>
            <div className="mt-3">
              <Button
                size="sm"
                disabled={routing || detail.stale}
                onClick={async () => {
                  setRouting(true);
                  setRouteError("");
                  try {
                    await api.post("/api/events/" + id + "/route");
                    await detail.refresh();
                  } catch (err) {
                    setRouteError(apiErrorMessage(err));
                  } finally {
                    setRouting(false);
                  }
                }}
              >
                {routing ? "Checking routes…" : "Send to matching destinations"}
              </Button>
              {routeError && (
                <p role="alert" className="mt-2">
                  {routeError}
                </p>
              )}
            </div>
          </div>
        )}
      </section>
      <JsonBlock title="Payload" value={e.payload} />
      <JsonBlock title="Request headers" value={e.headers} />
    </>
  );
}
export function EventsPage() {
  const { data } = useDashboard();
  const [params, set] = useSearchParams();
  const id = params.get("id"),
    q = params.get("q") ?? "",
    dest = params.get("destination") ?? "",
    status = params.get("status") ?? "all";
  const input = useRef<HTMLInputElement>(null);
  const searchTimer = useRef<number>();
  // Navigation can be deferred. Keep keystrokes synchronous, then commit one URL per pause.
  const [search, setSearch] = useState(q);
  const [previousQuery, setPreviousQuery] = useState(q);
  if (previousQuery !== q) {
    setPreviousQuery(q);
    setSearch(q);
  }
  useEffect(() => {
    if (search === q) return;
    searchTimer.current = window.setTimeout(() => {
      set(eventParams(params, search), { replace: true, preventScrollReset: true });
    }, 220);
    return () => window.clearTimeout(searchTimer.current);
  }, [search, q, params, set]);
  const desktop = useMediaQuery("(min-width: 960px)");
  const smallDetail = !!id && !desktop;
  const qs = new URLSearchParams({ paged: "1", limit: "30", status });
  if (dest) qs.set("destination_id", dest);
  for (const key of ["q", "cursor", "batch", "incident"])
    if (params.get(key)) qs.set(key, params.get(key)!);
  const page = useLive<Page>(
    smallDetail ? null : "/api/events?" + qs.toString(),
  );
  const detailRef = useRef<HTMLDivElement>(null);
  const scroll = useRef(0);
  useEffect(() => {
    if (id) {
      if (!desktop) {
        window.scrollTo(0, 0);
        detailRef.current?.focus({ preventScroll: true });
      }
      if (detailRef.current) detailRef.current.scrollTop = 0;
    }
  }, [id, desktop]);
  useEffect(() => {
    if (!desktop && !id && page.data && scroll.current) {
      window.scrollTo(0, scroll.current);
      scroll.current = 0;
    }
  }, [desktop, id, page.data]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        document.activeElement !== input.current &&
        input.current
      ) {
        e.preventDefault();
        input.current.focus();
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const update = (key: string, value: string) => {
    const p = new URLSearchParams(params);
    p.delete("id");
    if (key !== "cursor") p.delete("cursor");
    if (key === "destination") {
      p.delete("incident");
      if (status === "unmatched") p.delete("status");
    }
    if (key === "status" && value === "unmatched") {
      p.delete("destination");
      p.delete("incident");
    }
    if (value) p.set(key, value);
    else p.delete(key);
    set(p, { preventScrollReset: true });
    if (key === "cursor") window.scrollTo(0, 0);
  };
  const back = new URLSearchParams(params);
  back.delete("id");
  const filter = !!(
    q ||
    dest ||
    status !== "all" ||
    params.has("batch") ||
    params.has("incident") ||
    params.has("cursor")
  );
  return (
    <div className="stack">
      {!smallDetail && (
        <>
          <PageHeader
            title={
              params.has("batch")
                ? "Test batch"
                : params.has("incident")
                  ? "Affected events"
                  : "Events"
            }
            subtitle="Find a payment, check every attempt and replay a failed delivery."
            actions={
              filter ? (
                <Link className="action" to="/events">
                  Clear filters
                </Link>
              ) : null
            }
          />
          <div className="filters">
            <label className="relative">
              <Search size={16} />
              <Input
                ref={input}
                aria-label="Search events"
                className="pl-10"
                placeholder="Order, event type or ID   /"
                maxLength={120}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <Select
              aria-label="Delivery status"
              value={status}
              onChange={(e) => update("status", e.target.value)}
            >
              <option value="all">All states</option>
              <option value="delivered">Delivered</option>
              <option value="awaiting">In progress</option>
              <option value="held">On hold</option>
              <option value="failed">Failed</option>
              <option value="overdue">Overdue</option>
              <option value="unmatched">No route</option>
            </Select>
            <Select
              aria-label="Destination"
              value={dest}
              onChange={(e) => {
                update("destination", e.target.value);
              }}
            >
              <option value="">All destinations</option>
              {data.destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {display(d.name)}
                </option>
              ))}
            </Select>
          </div>
        </>
      )}
      <div className="event-split">
        {!smallDetail && (
          <section className="panel min-w-0">
            {page.stale && (
              <div className="notice">
                Connection lost. Showing earlier results.
              </div>
            )}
            {page.loading ? (
              <EventListSkeleton />
            ) : !page.data ? (
              <ErrorState resource="events" retry={page.refresh} />
            ) : (
              <>
                <div className="list-info">
                  <span>
                    {page.data.items.length} of{" "}
                    {n(page.data.remaining, "event")}
                    {params.has("cursor") ? " remaining" : ""}
                  </span>
                  <div className="flex gap-3">
                    {params.has("cursor") && (
                      <button
                        className="action"
                        onClick={() => update("cursor", "")}
                      >
                        Newest
                      </button>
                    )}
                    {page.data.next && (
                      <button
                        className="action"
                        onClick={() => update("cursor", page.data!.next!)}
                      >
                        Older <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                </div>
                {page.data.items.map((e) => {
                  const p = eventParams(params, search, e.id);
                  return (
                    <EventRow
                      key={e.id}
                      ev={e}
                      compact
                      onOpen={(click) => {
                        if (!click.metaKey && !click.ctrlKey && !click.shiftKey && !click.altKey) {
                          window.clearTimeout(searchTimer.current);
                        }
                        scroll.current = window.scrollY;
                      }}
                      to={"/events?" + p.toString()}
                      selected={e.id === id}
                    />
                  );
                })}
                {!page.data.items.length && (
                  <div className="empty">
                    <h2>{filter ? "No matching events" : "No events yet"}</h2>
                    <Link
                      className="action mt-3"
                      to={filter ? "/events" : "/playground"}
                    >
                      {filter ? "Clear filters" : "Send a test event"}
                    </Link>
                  </div>
                )}
                {page.data.next && (
                  <div className="list-info">
                    <button
                      className="action"
                      onClick={() => update("cursor", page.data!.next!)}
                    >
                      Load older events <ArrowRight size={15} />
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
        {(desktop || smallDetail) && (
          <div className="inspector panel" tabIndex={-1} ref={detailRef}>
            {smallDetail && (
              <Link
                className="action mx-4 mt-4"
                to={"/events?" + back.toString()}
                replace
              >
                <ArrowLeft size={16} />
                Back to events
              </Link>
            )}
            {id ? (
              <Inspector key={id} id={id} />
            ) : (
              <div className="empty">
                <Search size={24} className="mx-auto mb-3 text-ink-3" />
                <h2>Select an event</h2>
                <p className="hint mt-2">
                  See its payload, destinations and responses here.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
