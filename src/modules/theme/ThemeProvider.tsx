import {
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from "react";
import { ThemeContext, type Theme, type ThemeEnvironment } from "./theme";

/**
 * Reads a persisted light or dark preference. Missing, unknown or blocked
 * storage leaves the system theme in place so CSS preferences still apply.
 */
function readStoredTheme(environment?: ThemeEnvironment): Theme {
  if (!environment) return "system";
  try {
    const saved = environment.read();
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    console.warn("Saved theme unavailable. Using system theme.");
    return "system";
  }
  return "system";
}

// The selection changes through React. Only hydration needs a distinct
// snapshot so the first button label and icon match the prerendered HTML.
function subscribeHydration(): () => void {
  return () => undefined;
}

function getServerTheme(): Theme {
  return "system";
}

/**
 * Owns the selected theme at the UI boundary. The first client render reads
 * the injected environment so a saved preference does not wait for an effect.
 * Server rendering stays on the system theme to match prerendered public HTML.
 */
export default function ThemeProvider({
  children,
  environment,
}: PropsWithChildren<{ environment?: ThemeEnvironment }>) {
  const [selection, setSelection] = useState(() =>
    readStoredTheme(environment),
  );
  const theme = useSyncExternalStore(
    subscribeHydration,
    () => selection,
    getServerTheme,
  );

  // Apply after commit so the document theme matches the first client paint.
  useLayoutEffect(() => {
    if (!environment) return;
    try {
      environment.apply(selection);
    } catch {
      // Preserve the selection for the next page even if DOM access fails.
      console.warn("Could not apply document theme.");
    }
  }, [environment, selection]);

  const select = useCallback(
    (value: Theme): void => {
      setSelection(value);
      try {
        environment?.write(value);
      } catch {
        // The state update above still applies the selection in this tab.
        console.warn("Theme preference will apply to this page only.");
      }
    },
    [environment],
  );

  return (
    <ThemeContext.Provider value={{ theme, select }}>
      {children}
    </ThemeContext.Provider>
  );
}
