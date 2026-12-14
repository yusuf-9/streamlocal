import { createContext, useContext } from "react";
import type { RoomsApi } from "@/common/api/rooms";
import type { RoomIdentity } from "@/common/services/identity";

export interface AppDependencies {
  readonly roomsApi: RoomsApi;
  readonly identity: RoomIdentity;
}

export const DependencyContext = createContext<AppDependencies | null>(null);

export function useDependencies(): AppDependencies {
  const value = useContext(DependencyContext);
  if (!value) throw new Error("Missing application dependencies.");
  return value;
}
