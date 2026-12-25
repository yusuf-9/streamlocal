import { useContext, useEffect, useState } from "react";
import { DependencyContext } from "@/app/contexts/dependency.context";
import type { Metrics } from "@/shared/contracts/metrics";

/**
 * Hydrate independently of admission. Leave the strip out of static markup
 * and hide it when the optional aggregate read fails or times out.
 */
export default function UsageTotals() {
  const api = useContext(DependencyContext)?.roomsApi;
  const [totals, setTotals] = useState<Metrics | null>(null);
  useEffect(() => {
    setTotals(null);
    if (!api) return;
    let active = true;
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => controller.abort(), 5000);
    void Promise.resolve()
      .then(() => {
        if (!active || signal.aborted) return null;
        return api.metrics(signal);
      })
      .then((result) => {
        if (!active || signal.aborted || !result) return;
        setTotals(result[0]);
      })
      .catch((error: unknown) => {
        if (active) {
          console.warn(
            "Usage totals could not be loaded.",
            error instanceof Error ? error.name : "unexpected",
          );
          setTotals(null);
        }
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [api]);

  if (!totals) return null;
  return (
    <section className="landing-totals" aria-label="Streamlocal totals">
      <dl>
        <div>
          <dt>Rooms created</dt>
          <dd>{totals.roomsCreated.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Videos played</dt>
          <dd>{totals.videosPlayed.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Users joined</dt>
          <dd>{totals.usersJoined.toLocaleString("en-US")}</dd>
        </div>
      </dl>
    </section>
  );
}
