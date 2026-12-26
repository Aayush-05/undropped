import { useState } from "react";
import { api, ApiError } from "../../api/client";
import { Mark } from "../../brand/Logo";
import { Button } from "./Button";
import { Input } from "./Field";
import { ArrowRight, LockKeyhole } from "lucide-react";
export function AccessScreen({ onAccess }: { onAccess: () => Promise<void> }) {
  const [code, set] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  async function login() {
    wait(true);
    fail("");
    try {
      await api.post("/api/session", { code: code.trim() });
      await onAccess();
    } catch (e) {
      fail(
        e instanceof ApiError && e.status === 401
          ? "Incorrect code. Check the code in the submission."
          : "Couldn’t connect. Try again.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <main className="auth grid-paper">
      <form
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          void login();
        }}
      >
        <div className="brand mb-10">
          <Mark className="size-9" />
          Undropped
        </div>
        <h1 className="page-title">Open the demo</h1>
        <p className="hint mt-3 mb-6">
          Follow a payment across three apps, simulate an outage and recover
          missed webhooks.
        </p>
        <label className="field">
          Access code
          <Input
            type="password"
            autoComplete="current-password"
            aria-label="Demo access code"
            autoFocus
            value={code}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="mt-3 text-danger">
            {error}
          </p>
        )}
        <Button
          disabled={busy || !code.trim()}
          variant="primary"
          className="w-full mt-5"
        >
          {busy ? "Checking…" : "Enter workspace"} <ArrowRight size={16} />
        </Button>
        <p className="flex gap-2 items-center mt-5 text-sm text-ink-3">
          <LockKeyhole size={15} />
          Use the code included with the submission.
        </p>
      </form>
    </main>
  );
}
