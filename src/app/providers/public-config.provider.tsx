import { useEffect, useState, type PropsWithChildren } from "react";
import type { PublicConfig } from "@/shared/rest";
import { useDependencies } from "@/app/contexts/dependency.context";
import PublicConfigContext, {
  PublicConfigUnavailableContext,
} from "./public-config.context";

/** Loads safe product limits and the Turnstile site key once for the whole app. */
export default function PublicConfigProvider({ children }: PropsWithChildren) {
  const { roomsApi } = useDependencies();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    roomsApi
      .getPublicConfig()
      .then((loaded) => {
        if (active) {
          setConfig(loaded);
          setUnavailable(false);
        }
      })
      .catch(() => {
        if (active) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [roomsApi]);

  return (
    <PublicConfigContext.Provider value={config}>
      <PublicConfigUnavailableContext.Provider value={unavailable}>
        {children}
      </PublicConfigUnavailableContext.Provider>
    </PublicConfigContext.Provider>
  );
}
