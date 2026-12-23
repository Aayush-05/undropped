import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "./Button";

/**
 * Designed error state — the fixture "Error" preview scenario shows it.
 * The copy states what happened and what happens next, without theater.
 */
export function ErrorState({ resource }: { resource: string }) {
  return (
    <div className="rounded-md border border-line bg-surface px-4 py-5">
      <div className="flex items-center gap-2.5">
        <TriangleAlert className="h-4 w-4 text-danger" />
        <h2 className="text-sm font-semibold text-ink">
          Couldn’t load {resource}
        </h2>
      </div>
      <p className="mt-2 max-w-md text-sm text-ink-2">
        The request to the undropped server failed before a response arrived.
        Events accepted before this failure remain stored, and delivery
        attempts continue in the worker independently of this view.
      </p>
      <Button
        size="sm"
        variant="secondary"
        className="mt-4"
        disabled
        title="Retries the live API — wired in Milestone 4"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Retry
      </Button>
    </div>
  );
}
