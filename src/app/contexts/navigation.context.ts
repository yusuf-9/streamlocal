import { createContext, useContext } from "react";

export interface Navigation {
  path: string;
  navigate: (path: string) => void;
}

const NavigationContext = createContext<Navigation | null>(null);

export function useNavigation(): Navigation {
  const navigation = useContext(NavigationContext);
  if (!navigation) {
    throw new Error("useNavigation must be used within NavigationProvider");
  }
  return navigation;
}

export default NavigationContext;
