import type { BugDraft } from "@/shared/contracts/bug-reports";
import type { submitBugReport } from "@/common/services/bug-reports";
import { createContext, useContext } from "react";
import type { RoomsApi } from "@/common/api/rooms";
import type { RoomIdentity } from "@/common/services/identity";
import type TurnstileService from "@/common/services/turnstile";

/**
 * Application-scoped services supplied by the browser composition root.
 * Tests can provide deterministic implementations through DependencyProvider
 * without initializing browser adapters. Room resources have a shorter life
 * and are created only after admission.
 */
export interface AppDependencies {
  readonly submitBugReport: (
    draft: BugDraft,
  ) => ReturnType<typeof submitBugReport>;
  readonly roomsApi: RoomsApi;
  readonly identity: RoomIdentity;
  readonly turnstile: Pick<TurnstileService, "challenge">;
  readonly browser: {
    origin: string;
    clock: () => number;
    randomId: () => string;
    later: (callback: () => void, delay: number) => () => void;
    createSocket: (url: string, protocols: string[]) => WebSocket;
    copyText: (text: string) => Promise<void>;
  };
}

export const DependencyContext = createContext<AppDependencies | null>(null);

export function useDependencies(): AppDependencies {
  const value = useContext(DependencyContext);
  if (!value) throw new Error("Missing application dependencies.");
  return value;
}
