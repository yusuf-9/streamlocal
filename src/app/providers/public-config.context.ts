import { createContext, useContext } from "react";
import type { PublicConfig } from "@/shared/rest";

const PublicConfigContext = createContext<PublicConfig | null>(null);
const PublicConfigUnavailableContext = createContext(false);

export function usePublicConfig(): PublicConfig | null {
  return useContext(PublicConfigContext);
}

export function usePublicConfigUnavailable(): boolean {
  return useContext(PublicConfigUnavailableContext);
}

export { PublicConfigUnavailableContext };

export default PublicConfigContext;
