import { useState } from "react";
import { Link } from "react-router-dom";
import { Send, ArrowRight, Check, Clock3, X, RotateCcw } from "lucide-react";
import { api } from "../api/client";
import { useLive } from "../api/useLive";
import {
  setSimulatorMode,
  apiErrorMessage,
  type SimulatorLive,
} from "../api/data";
import { useDashboard } from "../components/layout/AppShell";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { AppIcon, display, n } from "../components/Delivery";
import { PageHeader } from "../components/ui/PageHeader";
import { Select } from "../components/ui/Field";
import { ErrorState } from "../components/ui/ErrorState";
import { SectionSkeleton } from "../components/ui/Skeleton";
const options = [
  ["ok", "Succeed", Check],
  ["failing", "Fail", X],
  ["slow", "Slow", Clock3],
] as const;
const types = ["payment.succeeded", "order.updated", "refund.created"];
type Sent = {
  sent: number;
  deliveries: number;
  eventIds: string[];
  batchId: string;
  elapsed: string;
};
export function PlaygroundPage() {
  const live = useLive<SimulatorLive[]>("/api/simulators");
  const { data, refresh } = useDashboard();
  const [busy, set] = useState(""),
    [error, fail] = useState(""),
    [result, show] = useState<Sent | null>(null);
  const [type, choose] = useState(types[0]),
    [large, expand] = useState(false);
  async function run(label: string, action: () => Promise<void>) {
    fail("");
    set(label);
    try {
      await action();
      await Promise.all([live.refresh(), refresh()]);
    } catch (e) {
      fail(apiErrorMessage(e));
    } finally {
      set("");
    }
  }
  function send(count: number) {
    return run("send" + count, async () => {
      show(null);
      const start = performance.now();
      const r = await api.post<Sent>("/api/playground/send", {
        type: "playground." + type,
        count,
        size: large ? "large" : "normal",
      });
      show({ ...r, elapsed: ((performance.now() - start) / 1000).toFixed(2) });
    });
  }
  const sims = live.data ?? [];
  return (
    <div className="stack">
      <PageHeader
        title="Playground"
        subtitle="Send sample webhooks through the same queue as incoming events."
      />
      {error && (
        <div role="alert" className="notice">
          {error}
        </div>
      )}
      <div className="lab">
        <section className="panel">
          <div className="section-head">
            <h2>
              <span className="step">1</span>Set receiver behavior
            </h2>
            <button
              className="action"
              disabled={!!busy || !sims.length}
              onClick={() =>
                run("reset", async () => {
                  await Promise.all(
                    sims.map((s) =>
                      setSimulatorMode(s.name, { mode: "ok", recovered: true }),
                    ),
                  );
                })
              }
            >
              <RotateCcw size={15} />
              Restore all
            </button>
          </div>
          {live.loading ? (
            <div className="padded">
              <SectionSkeleton />
            </div>
          ) : !live.data ? (
            <ErrorState resource="receivers" retry={live.refresh} />
          ) : (
            sims.map((s) => {
              const state = s.mode === "failing" && s.recovered ? "ok" : s.mode;
              const paused = data.destinations.find(
                (d) => d.name === s.name,
              )?.paused;
              return (
                <div className="sim" key={s.id}>
                  <div className="flex gap-3 items-center">
                    <AppIcon name={s.name} />
                    <div>
                      <b>{display(s.name)}</b>
                      <div className="hint">
                        {paused ? (
                          <Link className="action" to="/destinations">
                            Paused · resume
                          </Link>
                        ) : state === "ok" ? (
                          "200 OK"
                        ) : state === "failing" ? (
                          "500 Server error"
                        ) : (
                          "8s response · 5s timeout"
                        )}
                      </div>
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label={display(s.name)}
                    className="seg"
                  >
                    {options.map(([mode, label, Icon]) => (
                      <button
                        key={mode}
                        aria-pressed={mode === state}
                        className={mode}
                        disabled={!!busy || live.stale}
                        onClick={() =>
                          run(s.name, () =>
                            setSimulatorMode(s.name, {
                              mode,
                              recovered: mode !== "failing",
                              delayMs: mode === "slow" ? 8000 : 0,
                            }),
                          )
                        }
                      >
                        <Icon size={14} />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
          <div className="lesson">
            <b>Try a short outage</b>
            <p>
              Set Orders API to Fail and send a payment. Check its attempts in
              Events. Switch Orders API back to Succeed while retries are
              running. If retries stop, replay the failure in{" "}
              <Link to="/incidents">Incidents</Link>.
            </p>
          </div>
        </section>
        <section className="panel">
          <div className="section-head">
            <h2>
              <span className="step">2</span>Send events
            </h2>
          </div>
          <div className="padded space-y-5">
            <label className="field">
              Event type
              <Select
                value={type}
                onChange={(e) => choose(e.target.value)}
                disabled={!!busy}
              >
                {types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </Select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={large}
                onChange={(e) => expand(e.target.checked)}
                disabled={!!busy}
              />
              Large payload (117 KB, single event)
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={!!busy || !sims.length || live.stale}
                onClick={() => send(1)}
              >
                <Send size={16} />
                {busy === "send1" ? "Sending…" : "Send 1 event"}
              </Button>
              {!large && (
                <Button
                  disabled={!!busy || !sims.length || live.stale}
                  onClick={() => send(100)}
                >
                  {busy === "send100" ? "Sending…" : "Send 100 events"}
                </Button>
              )}
            </div>
            {result && (
              <div role="status" className="result">
                <strong>
                  {n(result.sent, "event")} stored in {result.elapsed}s
                </strong>
                <p className="mt-1">
                  {n(result.deliveries, "delivery", "deliveries")} queued
                </p>
                <Link
                  className="action mt-2"
                  to={
                    result.sent === 1
                      ? "/events?id=" + result.eventIds[0]
                      : "/events?batch=" + result.batchId
                  }
                >
                  {result.sent === 1 ? "Inspect event" : "View this batch"}{" "}
                  <ArrowRight size={15} />
                </Link>
              </div>
            )}
          </div>
        </section>
      </div>
      {live.stale && (
        <div className="notice">
          Receiver settings may be out of date. Reconnecting…
        </div>
      )}
      <section className="panel padded">
        <h2>Send from your terminal</h2>
        <p className="hint my-2">
          Use made-up data only. The built-in receivers match types starting
          with <code>playground.</code> Settings and events are shared across
          demo sessions.
        </p>
        <div className="endpoint">
          <code>{data.ingestUrl}</code>
          <CopyButton value={data.ingestUrl} label="Copy URL" />
          <CopyButton
            label="Copy cURL"
            value={`curl -X POST '${data.ingestUrl}' -H 'Content-Type: application/json' -d '{"type":"playground.${type}","order":"ORD-10482"}'`}
          />
        </div>
      </section>
    </div>
  );
}
