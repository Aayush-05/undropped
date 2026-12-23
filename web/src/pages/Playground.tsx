import { useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader } from "../components/ui/PageHeader";
import { Button, buttonClass } from "../components/ui/Button";
import { Select } from "../components/ui/Field";
import { Switch } from "../components/ui/Switch";
import { CopyButton } from "../components/ui/CopyButton";
import { StatusChip } from "../components/ui/Status";
import { ErrorState } from "../components/ui/ErrorState";
import { AccessScreen } from "../components/ui/AccessScreen";
import { SectionSkeleton } from "../components/ui/Skeleton";
import {
  useSimulators,
  playgroundSend,
  setSimulatorMode,
  apiErrorMessage,
  type SimulatorLive,
} from "../api/data.js";
import { cn } from "../lib/cn";

const EVENT_TYPES = [
  "playground.payment.succeeded",
  "playground.order.updated",
  "playground.refund.created",
];

function SimulatorCard({
  sim,
  onToggle,
  busy,
}: {
  sim: SimulatorLive;
  onToggle: (name: string, patch: { recovered?: boolean; mode?: "ok" | "failing" | "slow" }) => void;
  busy: boolean;
}) {
  const failing = sim.mode === "failing" && !sim.recovered;
  const mode = failing
    ? { tone: "danger" as const, label: "Failing" }
    : sim.mode === "slow"
      ? { tone: "warn" as const, label: "Slow — 8s" }
      : { tone: "ok" as const, label: "Responding" };

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="font-mono text-sm font-medium text-ink">{sim.name}</span>
        <StatusChip tone={mode.tone} label={mode.label} />
        {sim.attempts !== undefined && (
          <span className="ml-auto text-xs text-ink-3 tnum">
            {sim.attempts.toLocaleString()} attempts
          </span>
        )}
      </div>
      <p className="mt-1.5 text-sm text-ink-2">{sim.description}</p>
      <div className="mt-3 flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-2" title={sim.url}>
          {sim.url}
        </span>
        <CopyButton value={sim.url} title="Copy simulator URL" />
      </div>

      {sim.id !== "sim-ok" && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-xs text-ink-2">
            {sim.id === "sim-fail"
              ? "Flip to Recovered — queued deliveries drain on their retry schedule"
              : "Slow responses trigger the 5s delivery timeout"}
          </span>
          <Switch
            label={sim.id === "sim-fail" ? "Recover sim-fail" : "Enable slow responses"}
            checked={sim.id === "sim-fail" ? sim.recovered : sim.mode === "slow"}
            disabled={busy}
            onCheckedChange={(checked) =>
              onToggle(
                sim.id,
                sim.id === "sim-fail" ? { recovered: checked } : { mode: checked ? "slow" : "ok" },
              )
            }
          />
        </div>
      )}
    </div>
  );
}

export function PlaygroundPage() {
  const { data, loading, error, needsAuth, refresh } = useSimulators();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<
    { ok: boolean; text: string; link?: boolean } | null
  >(null);

  if (needsAuth) {
    return <AccessScreen onAccess={refresh} />;
  }
  const sims = data ?? [];

  const send = async (count: number) => {
    setBusy(true);
    setFeedback(null);
    try {
      const r = await playgroundSend(count);
      setFeedback({
        ok: true,
        text: `Sent ${r.sent} ${r.sent === 1 ? "event" : "events"} — ${r.deliveries} deliveries created through the real pipeline.`,
        link: true,
      });
      await refresh();
    } catch (err) {
      setFeedback({ ok: false, text: apiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (
    name: string,
    patch: { recovered?: boolean; mode?: "ok" | "failing" | "slow" },
  ) => {
    setBusy(true);
    try {
      await setSimulatorMode(name, patch);
      await refresh();
    } catch (err) {
      setFeedback({ ok: false, text: apiErrorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Playground"
        subtitle="A reliability test bench — synthetic events through the same ingestion, storage, scheduling and delivery engine providers use."
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className="min-w-0 space-y-4" aria-label="Send test events">
          <h2 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
            Send test events
          </h2>

          <div className="rounded-md border border-line bg-surface p-4">
            <div className="flex items-center gap-2">
              <span className="min-w-0 truncate font-mono text-xs text-ink-2">
                POST /ingest/ep_demo_token
              </span>
              <CopyButton value="POST /ingest/ep_demo_token" title="Copy ingestion path" />
            </div>
            <p className="mt-1.5 text-xs text-ink-3">
              The demo ingestion endpoint — providers POST here, and undropped
              stores every event before acknowledging it.
            </p>
          </div>

          <label className="block">
            <span className="text-xs font-medium text-ink-2">Event type</span>
            <Select className="mt-1.5" defaultValue={EVENT_TYPES[0]}>
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </label>

          <p className="text-xs text-ink-3">
            Every playground event fans out to all three simulated
            destinations, whose behavior is controlled below. Events are
            clearly typed <span className="font-mono">playground.*</span> so
            synthetic traffic never mixes with real destinations.
          </p>

          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-2.5">
              <Button variant="primary" disabled={busy} onClick={() => void send(1)}>
                {busy ? "Sending…" : "Send 1 event"}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => void send(100)}>
                Send 100 events
              </Button>
            </div>
            {feedback && (
              <div
                role="status"
                className={cn(
                  "rounded-sm border-l-2 px-3 py-2 text-xs leading-relaxed text-ink-2",
                  feedback.ok
                    ? "border-ok bg-ok-soft"
                    : "border-danger bg-danger-soft",
                )}
              >
                {feedback.text}
                {feedback.link && (
                  <>
                    {" "}
                    <Link
                      to="/events?q=playground."
                      className={cn(buttonClass("ghost", "sm"), "h-auto px-0 text-accent underline")}
                    >
                      Watch them on Events →
                    </Link>
                  </>
                )}
              </div>
            )}
            <p className="text-xs text-ink-3">
              A 100-event batch must be durably recorded within ten seconds —
              the same durability test the test suite runs against the real
              pipeline.
            </p>
          </div>
        </section>

        <section className="min-w-0 space-y-4" aria-label="Test environment">
          <h2 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
            Test environment — simulated destinations
          </h2>
          {loading && !data ? (
            <SectionSkeleton />
          ) : error && !data ? (
            <ErrorState resource="simulators" />
          ) : (
            <>
              {sims.map((sim) => (
                <SimulatorCard
                  key={sim.id}
                  sim={sim}
                  onToggle={(name, patch) => void toggle(name, patch)}
                  busy={busy}
                />
              ))}
              <p className="text-xs text-ink-3">
                Simulators run inside undropped and their state lives in the
                database — every delivery is a real HTTP request through the
                delivery engine, with real failures, timeouts and recovery.
              </p>
            </>
          )}
        </section>
      </div>

      <section className="border-t border-line pt-5" aria-label="Recovery walkthrough">
        <h2 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
          Watch a full recovery
        </h2>
        <ol className="mt-3 space-y-2 text-sm text-ink-2">
          {[
            "Send 100 events — sim-fail fails and backs off automatically while sim-ok and sim-slow keep flowing.",
            "Open Incidents: the failures are grouped into one episode, not 100 rows to triage.",
            "Flip sim-fail to Recovered — queued deliveries drain on their retry schedule. If any exhausted first, replay them from the incident.",
          ].map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="font-mono text-xs text-ink-3 tnum">{i + 1}.</span>
              {step}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
