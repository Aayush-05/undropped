import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "../../lib/cn";

/**
 * Clipboard copy with inline confirmation · no toast theater, the label
 * itself confirms what happened.
 */
export function CopyButton({
  value,
  label,
  className,
  title,
}: {
  value: string;
  label?: string;
  className?: string;
  title?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      title={title ?? "Copy"}
      aria-label={title ?? "Copy"}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-sm px-1.5 text-xs text-ink-2",
        "hover:bg-subtle hover:text-ink",
        className,
      )}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          setFailed(true);
          setTimeout(() => setFailed(false), 2500);
          return;
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
    >
      {failed ? (
        "Copy failed"
      ) : copied ? (
        <Check className="h-3.5 w-3.5 text-ok" aria-label="Copied" />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {label ? <span>{copied ? "Copied" : label}</span> : null}
    </button>
  );
}
