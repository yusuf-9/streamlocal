import { useMemo, type PropsWithChildren } from "react";
import RoomsApi from "@/common/api/rooms";
import AxiosService from "@/common/services/axios";
import DependencyContext, { type AppDependencies } from "./dependency.context";

/** App composition root: builds concrete adapters once per app instance. */
export default function DependencyProvider({ children }: PropsWithChildren) {
  const value = useMemo<AppDependencies>(
    () => ({ roomsApi: new RoomsApi(new AxiosService()) }),
    [],
  );

  return (
    <DependencyContext.Provider value={value}>
      {children}
    </DependencyContext.Provider>
  );
}
