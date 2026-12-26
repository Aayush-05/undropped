import { RotateCcw } from "lucide-react";
import { Button } from "./Button";
export function ErrorState({
  resource,
  retry,
}: {
  resource: string;
  retry: () => void;
}) {
  return (
    <div className="panel p-6" role="alert">
      <h2>Couldn’t load {resource}</h2>
      <p className="hint my-3">
        Check your connection. This view will also try again automatically.
      </p>
      <Button onClick={retry}>
        <RotateCcw size={15} />
        Retry
      </Button>
    </div>
  );
}
