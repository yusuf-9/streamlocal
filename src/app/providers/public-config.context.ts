import { createContext, useContext } from "react";
import type { PublicConfig } from "@/shared/rest";

const PublicConfigContext = createContext<PublicConfig | null>(null);

export function usePublicConfig(): PublicConfig | null {
  return useContext(PublicConfigContext);
}

export default PublicConfigContext;
