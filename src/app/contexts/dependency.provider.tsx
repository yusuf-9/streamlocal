import type { PropsWithChildren } from "react";
import { DependencyContext, type AppDependencies } from "./dependency.context";

export default function DependencyProvider({
  children,
  value,
}: PropsWithChildren<{ value: AppDependencies }>) {
  return (
    <DependencyContext.Provider value={value}>
      {children}
    </DependencyContext.Provider>
  );
}
