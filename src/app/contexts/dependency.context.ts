import { createContext, useContext } from "react";
import type RoomsApi from "@/common/api/rooms";

export interface AppDependencies {
  roomsApi: RoomsApi;
}

const DependencyContext = createContext<AppDependencies | null>(null);

export function useDependencies(): AppDependencies {
  const dependencies = useContext(DependencyContext);
  if (!dependencies) {
    throw new Error("useDependencies must be used within DependencyProvider");
  }
  return dependencies;
}

export default DependencyContext;
