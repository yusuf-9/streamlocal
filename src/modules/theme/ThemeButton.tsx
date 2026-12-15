import { Monitor, Moon, Sun } from "lucide-react";
import Button from "@/common/components/Button";
import { themes, useTheme } from "./theme";

const themeIcons = { system: Monitor, light: Sun, dark: Moon };
const themeNames = { system: "System", light: "Light", dark: "Dark" };

/**
 * Cycles the room theme while keeping the active and next choices available
 * to keyboard and assistive technology users.
 */
export default function ThemeButton() {
  const { theme, select } = useTheme();
  const Icon = themeIcons[theme];
  const next = themes[(themes.indexOf(theme) + 1) % themes.length]!;
  const label = `Theme: ${themeNames[theme]}. Switch to ${themeNames[next].toLowerCase()}`;
  return (
    <Button
      className="theme-button"
      title={label}
      aria-label={label}
      onClick={() => select(next)}
    >
      <Icon size={18} aria-hidden="true" />
    </Button>
  );
}
