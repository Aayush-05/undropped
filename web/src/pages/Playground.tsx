import { useState } from "react";
import { PageHeader } from "../components/ui/PageHeader";
import { Button } from "../components/ui/Button";
import { Select } from "../components/ui/Field";
import { Switch } from "../components/ui/Switch";
import { CopyButton } from "../components/ui/CopyButton";
import { StatusChip } from "../components/ui/Status";
import { useFixtures } from "../fixtures/store";
import type { Simulator } from "../fixtures/types";
import { cn } from "../lib/cn";

const EVENT_TYPES = [
  "payment_intent.succeeded",
  "order.updated",
  "refund.created",
  "large payload (~120 KB)",
];

const NOT_WIRED_NOTE =
  "Fixture preview — nothing was sent. When the pipeline connects (Milestone 4), each send posts to the real ingestion endpoint and links to its deliveries and attempt outcomes here.";

function SimulatorCard({ sim }: { sim: Simulator }) {
  const mode =
    sim.mode === "failing" && !sim.recovered
      ? { tone: "danger" as const, label: "Failing" }
      : sim.mode === "slow"
        ? { tone: "warn" as const, label: "Slow — 8s" }
        : { tone: "ok" as const, label: "Responding" };

  return (
    <div className="rounded-md border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="font-mono text-sm font-medium text-ink">{sim.name}</span>
        <StatusChip tone={mode.tone} label={mode.label} />
      </div>
      <p className="mt-1.5 text-sm text-ink-2">{sim.description}</p>
      <div className="mt-3 flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-2" title={sim.url}>
          {sim.url}
        </span>
        <CopyButton value={sim.url} title="Copy simulator URL" />
      </div>

      {sim.id !== "sim_ok" && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-xs text-ink-2">
            {sim.id === "sim_fail"
              ? "Flip to Recovered — queued deliveries drain on their retry schedule"
              : "Slow responses trigger the 5s delivery timeout"}
          </span>
          <Switch
            label={sim.id === "sim_fail" ? "Recover sim-fail" : "Enable slow responses"}
            checked={sim.id === "sim_fail" ? sim.recovered : sim.mode === "slow"}
            disabled
          />
        </div>
      )}
    </div>
  );
}

export function PlaygroundPage() {
  const { simulators } = useFixtures();
  const [type, setType] = useState(EVENT_TYPES[0]);
  const [selectedSims, setSelectedSims] = useState<string[]>([
    "sim_ok",
    "sim_fail",
  ]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const toggleSim = (id: string) =>
    setSelectedSims((prev) =>
      prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id],
    );

  const send = (count: number) => {
    setFeedback(
      `Send ${count === 1 ? "1 event" : `${count} events`}: ${NOT_WIRED_NOTE}`,
    );
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Playground"
        subtitle="A reliability test bench — synthetic events through the real pipeline, against simulated destinations. Clearly labeled demo data."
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
              <CopyButton
                value="https://undropped.demo/ingest/ep_demo_token"
                title="Copy ingestion endpoint"
              />
            </div>
            <p className="mt-1.5 text-xs text-ink-3">
              The demo ingestion endpoint — providers POST here, and undropped
              stores every event before acknowledging it.
            </p>
          </div>

          <label className="block">
            <span className="text-xs font-medium text-ink-2">Event type</span>
            <Select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="mt-1.5"
            >
              {EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Select>
          </label>

          <div role="group" aria-labelledby="sim-destinations-label">
            <p id="sim-destinations-label" className="text-xs font-medium text-ink-2">
              Destinations
            </p>
            <div className="mt-1.5 space-y-2">
              {simulators.map((sim) => {
                const checked = selectedSims.includes(sim.id);
                return (
                  <label
                    key={sim.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-sm border px-3 py-2 transition-colors duration-100",
                      checked
                        ? "border-accent bg-accent-soft"
                        : "border-line-strong bg-surface hover:border-ink-3",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSim(sim.id)}
                      className="mt-0.5 h-3.5 w-3.5"
                      style={{ accentColor: "var(--color-accent)" }}
                    />
                    <span className="min-w-0">
                      <span className="block font-mono text-sm text-ink">
                        {sim.name}
                      </span>
                      <span className="mt-0.5 block text-xs text-ink-3">
                        {sim.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-2.5">
              <Button variant="primary" onClick={() => send(1)}>
                Send 1 event
              </Button>
              <Button variant="secondary" onClick={() => send(100)}>
                Send 100 events
              </Button>
            </div>
            {feedback && (
              <p
                role="status"
                className="rounded-sm border-l-2 border-warn bg-warn-soft px-3 py-2 text-xs leading-relaxed text-ink-2"
              >
                {feedback}
              </p>
            )}
            <p className="text-xs text-ink-3">
              A 100-event batch arrives over roughly five seconds and must be
              durably recorded within ten — the same durability test the test
              suite runs against the real pipeline.
            </p>
          </div>
        </section>

        <section className="min-w-0 space-y-4" aria-label="Test environment">
          <h2 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
            Test environment — simulated destinations
          </h2>
          {simulators.map((sim) => (
            <SimulatorCard key={sim.id} sim={sim} />
          ))}
          <p className="text-xs text-ink-3">
            Simulators run inside undropped — no external server needed, and
            every delivery is a real HTTP request through the delivery engine.
          </p>
        </section>
      </div>

      <section className="border-t border-line pt-5" aria-label="Recovery walkthrough">
        <h2 className="text-2xs font-medium uppercase tracking-widest text-ink-3">
          Watch a full recovery
        </h2>
        <ol className="mt-3 space-y-2 text-sm text-ink-2">
          {[
            "Send 100 events with sim-fail selected — deliveries fail and back off automatically.",
            "Open Incidents: the failures are grouped into one episode, not 100 rows to triage.",
            "Flip sim-fail to Recovered — queued deliveries drain on their retry schedule; replay the ones that exhausted.",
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
