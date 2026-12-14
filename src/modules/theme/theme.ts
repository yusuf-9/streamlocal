import { createContext, useContext } from "react";

export const THEME_KEY = "streamlocal.theme";
export const themes = ["system", "light", "dark"] as const;
export type Theme = (typeof themes)[number];
export interface ThemeEnvironment {
  read(): string | null;
  write(theme: Theme): void;
  apply(theme: Theme): void;
}

export const ThemeContext = createContext<{
  theme: Theme;
  select: (theme: Theme) => void;
} | null>(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("Missing theme provider.");
  return context;
}

export function browserTheme(browser: Window): ThemeEnvironment {
  return {
    read: () => browser.localStorage.getItem(THEME_KEY),
    write: (theme) => browser.localStorage.setItem(THEME_KEY, theme),
    apply: (theme) => {
      browser.document.documentElement.dataset.theme = theme;
    },
  };
}
