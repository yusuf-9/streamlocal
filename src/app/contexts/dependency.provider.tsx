import type { PropsWithChildren } from "react";
import { DependencyContext, type AppDependencies } from "./dependency.context";

/**
 * Exposes the injected services to the route tree. The caller owns their
 * lifetime so rerendering this provider cannot reset the page identity.
 */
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
