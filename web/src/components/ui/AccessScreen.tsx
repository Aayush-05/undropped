import { useState } from "react";
import { api, ApiError } from "../../api/client.js";
import { Mark } from "../../brand/Logo";
import { Button } from "./Button";
import { Input } from "./Field";
import { cn } from "../../lib/cn";

/**
 * The production demo gate. The access code is validated SERVER-SIDE;
 * this screen only collects it and establishes the HttpOnly session
 * cookie. Nothing about the code is embedded in this bundle.
 */
export function AccessScreen({ onAccess }: { onAccess: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/session", { code });
      await onAccess();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Incorrect access code."
          : "Could not reach the server — try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-md border border-line bg-surface p-6">
        <div className="flex items-center gap-2.5 text-ink">
          <Mark className="h-5 w-5" />
          <span className="text-sm font-semibold tracking-tight">undropped</span>
        </div>
        <h1 className="mt-5 text-lg font-semibold tracking-tight text-ink">
          Demo access
        </h1>
        <p className="mt-1.5 text-sm text-ink-2">
          This evaluation deployment is protected. Enter the access code
          provided with the submission.
        </p>
        <form
          className="mt-5 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="block">
            <span className="text-xs font-medium text-ink-2">Access code</span>
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              className={cn("mt-1.5 font-mono", error && "border-danger")}
              aria-label="Demo access code"
            />
          </label>
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <Button
            type="submit"
            variant="primary"
            className="w-full"
            disabled={busy || !code.trim()}
          >
            {busy ? "Checking…" : "Enter"}
          </Button>
        </form>
      </div>
    </div>
  );
}
