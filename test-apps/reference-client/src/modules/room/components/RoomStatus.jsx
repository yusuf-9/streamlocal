import { AlertTriangle, ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import { Brand } from "../../../components/Brand";
import { Button } from "../../../components/ui/Button";

const stepLabels = {
  "creating-room": "Creating your room",
  "joining-room": "Joining the room",
  "connecting-to-socket": "Connecting to the room",
};

export function RoomStatus({ error, step, onRetry, onHome }) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-6">
      <div className="w-full max-w-md text-center">
        <div className="flex justify-center">
          <Brand size="lg" />
        </div>

        {error ? (
          <div className="mt-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-soft text-danger ring-1 ring-danger/20">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="mt-5 text-xl font-semibold text-foreground">
              Couldn&apos;t join the room
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">{error}</p>

            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <Button onClick={onRetry}>
                <RefreshCw className="h-4 w-4" />
                Try again
              </Button>
              <Button variant="secondary" onClick={onHome}>
                <ArrowLeft className="h-4 w-4" />
                Back to home
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-accent ring-1 ring-accent/20">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <h1 className="mt-5 text-xl font-semibold text-foreground">Setting things up</h1>
            <p className="mt-2 text-sm text-muted">
              {stepLabels[step] || "Preparing your meeting"}
              <span className="inline-flex w-8 justify-start">
                <span className="animate-pulse">…</span>
              </span>
            </p>
            <p className="mt-1 text-xs text-muted/70">This usually only takes a few seconds.</p>
          </div>
        )}
      </div>
    </div>
  );
}
