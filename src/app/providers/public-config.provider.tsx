import { useEffect, useState, type PropsWithChildren } from "react";
import type { PublicConfig } from "@/shared/rest";
import { useDependencies } from "@/app/contexts/dependency.context";
import PublicConfigContext from "./public-config.context";

/** Loads safe product limits and the Turnstile site key once for the whole app. */
export default function PublicConfigProvider({ children }: PropsWithChildren) {
  const { roomsApi } = useDependencies();
  const [config, setConfig] = useState<PublicConfig | null>(null);

  useEffect(() => {
    let active = true;
    roomsApi
      .getPublicConfig()
      .then((loaded) => {
        if (active) setConfig(loaded);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [roomsApi]);

  return (
    <PublicConfigContext.Provider value={config}>
      {children}
    </PublicConfigContext.Provider>
  );
}
