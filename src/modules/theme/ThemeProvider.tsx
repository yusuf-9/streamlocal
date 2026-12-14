import { useEffect, useState, type PropsWithChildren } from "react";
import { ThemeContext, type Theme, type ThemeEnvironment } from "./theme";

export default function ThemeProvider({
  children,
  environment,
}: PropsWithChildren<{ environment?: ThemeEnvironment }>) {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    if (!environment) return;
    try {
      const saved = environment.read();
      if (saved === "light" || saved === "dark") {
        setTheme(saved);
        environment.apply(saved);
      }
    } catch {
      // CSS system preferences still apply when storage is blocked.
    }
  }, [environment]);

  function select(value: Theme): void {
    setTheme(value);
    environment?.apply(value);
    try {
      environment?.write(value);
    } catch {
      // Keep the selected theme for this instance.
    }
  }

  return (
    <ThemeContext.Provider value={{ theme, select }}>
      {children}
    </ThemeContext.Provider>
  );
}
