import { useState } from "react";
import { Pause, Play, Plus } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";
import { AppIcon, display, Pill } from "../components/Delivery";
import { useDashboard } from "../components/layout/AppShell";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { Dialog } from "../components/ui/Dialog";
import { Input, Select } from "../components/ui/Field";
import {
  createDestination,
  setDestinationPaused,
  apiErrorMessage,
  type DestinationDraft,
} from "../api/data.js";
import { healthMeta } from "../lib/status";

function AddDestinationDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => Promise<void>;
}) {
  const { data } = useDashboard();
  const [draft, setDraft] = useState<DestinationDraft>({
    name: "",
    url: "",
    eventFilter: null,
    timeoutMs: 5000,
    concurrency: 5,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await createDestination({
        ...draft,
        name: draft.name.trim(),
        url: draft.url.trim(),
        eventFilter: draft.eventFilter?.trim() || null,
      });
      await onCreated();
      onOpenChange(false);
      setDraft({
        name: "",
        url: "",
        eventFilter: null,
        timeoutMs: 5000,
        concurrency: 5,
      });
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add destination"
      description="Every accepted event whose type matches the filter fans out to this destination independently."
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void submit()}
            disabled={busy || !draft.name.trim() || !draft.url.trim()}
          >
            {busy ? "Adding…" : "Add destination"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className="text-xs font-medium text-ink-2">Name</span>
          <Input
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder="orders-service"
            className="mt-1.5"
          />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-ink-2">URL</span>
          {data.sandbox ? (
            <Select
              className="mt-1.5"
              value={draft.url}
              onChange={(e) => setDraft({ ...draft, url: e.target.value })}
            >
              <option value="">Choose a simulated receiver</option>
              {["sim-ok", "sim-slow", "sim-fail"].map((key) => (
                <option
                  key={key}
                  value={new URL(data.ingestUrl).origin + "/simulators/" + key}
                >
                  {display(key)}
                </option>
              ))}
            </Select>
          ) : (
            <Input
              value={draft.url}
              onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
              placeholder="https://your-service.example/webhook"
              className="mt-1.5 font-mono text-xs"
            />
          )}
        </label>
        <label className="block">
          <span className="text-xs font-medium text-ink-2">
            Event filter · comma-separated type prefixes, empty for all events
          </span>
          <Input
            value={draft.eventFilter ?? ""}
            onChange={(e) =>
              setDraft((d) => ({ ...d, eventFilter: e.target.value || null }))
            }
            placeholder="playground.payment.,playground.refund."
            className="mt-1.5 font-mono text-xs"
          />
        </label>
        <div className="flex gap-3">
          <label className="flex-1">
            <span className="text-xs font-medium text-ink-2">Timeout</span>
            <Select
              value={String(draft.timeoutMs)}
              onChange={(e) =>
                setDraft((d) => ({ ...d, timeoutMs: Number(e.target.value) }))
              }
              className="mt-1.5"
            >
              {[1000, 2000, 5000, 10000, 30000].map((ms) => (
                <option key={ms} value={ms}>
                  {ms / 1000}s
                </option>
              ))}
            </Select>
          </label>
          <label className="flex-1">
            <span className="text-xs font-medium text-ink-2">
              Concurrent deliveries
            </span>
            <Input
              type="number"
              min={1}
              max={5}
              value={draft.concurrency}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  concurrency: Math.max(
                    1,
                    Math.min(5, Number(e.target.value) || 1),
                  ),
                }))
              }
              className="mt-1.5"
            />
          </label>
        </div>
        {error && (
          <p className="rounded-sm border-l-2 border-danger bg-danger-soft px-3 py-2 text-xs text-ink-2">
            {error}
          </p>
        )}
        <p className="text-xs text-ink-3">
          In demo mode, destination URLs are restricted to undropped’s simulated
          endpoints. Self-hosted deployments can deliver to any URL behind SSRF
          guards.
        </p>
      </div>
    </Dialog>
  );
}

export function DestinationsPage() {
  const { data, refresh } = useDashboard();
  const [add, setAdd] = useState(false),
    [busy, setBusy] = useState(""),
    [error, fail] = useState("");
  async function toggle(id: string, paused: boolean) {
    setBusy(id);
    fail("");
    try {
      await setDestinationPaused(id, paused);
      await refresh();
    } catch (e) {
      fail(apiErrorMessage(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="stack">
      <PageHeader
        title="Destinations"
        subtitle="Each matching app gets its own delivery and retry history."
        actions={
          <Button variant="primary" onClick={() => setAdd(true)}>
            <Plus size={17} />
            Add destination
          </Button>
        }
      />
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      <section className="panel">
        {data.destinations.map((d) => {
          const c = d.counts24h;
          const meta = healthMeta(d.health);
          return (
            <article key={d.id} className="dest">
              <div className="flex gap-3 items-center flex-wrap">
                <AppIcon name={d.name} />
                <h2 className="break-all">{display(d.name)}</h2>
                <Pill
                  tone={
                    d.paused
                      ? "plain"
                      : c.failed
                        ? "bad"
                        : c.awaitingRetry
                          ? "waiting"
                          : c.delivered
                            ? "good"
                            : "plain"
                  }
                >
                  {c.awaitingRetry && !d.paused && !c.failed
                    ? "Retrying"
                    : meta.label}
                </Pill>
                <Button
                  className="ml-auto"
                  size="sm"
                  disabled={!!busy}
                  onClick={() => toggle(d.id, !d.paused)}
                >
                  {d.paused ? <Play size={14} /> : <Pause size={14} />}
                  {d.paused ? "Resume" : "Pause"}
                </Button>
              </div>
              <div className="dest-info">
                <div className="min-w-0">
                  <div className="id-row">
                    <code>{d.url}</code>
                    <CopyButton title="Copy destination URL" value={d.url} />
                  </div>
                  <p className="hint break-all">
                    Filter · {d.eventFilter || "All event types"}
                  </p>
                </div>
                <div>
                  <b>{c.delivered} delivered</b>
                  <p className="hint">
                    {(c.pending ?? 0) + c.awaitingRetry + c.inFlight}{" "}
                    {d.paused ? "on hold" : "open"} · {c.failed} failed
                  </p>
                </div>
                <div>
                  <b>{d.timeoutMs / 1000}s timeout</b>
                  <p className="hint">{d.concurrency} concurrent</p>
                </div>
              </div>
            </article>
          );
        })}
      </section>
      <p className="hint">
        Pausing holds new deliveries in the queue. Resume to release them.{" "}
        {data.sandbox
          ? "This demo accepts only built-in receiver URLs."
          : "Playground events only go to built-in receiver URLs."}
      </p>
      <AddDestinationDialog
        open={add}
        onOpenChange={setAdd}
        onCreated={refresh}
      />
    </div>
  );
}
