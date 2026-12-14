import { useId } from "react";
import { useTheme } from "./theme";

export default function ThemeSelect() {
  const theme = useTheme();
  const id = useId();
  return (
    <div className="theme-field">
      <label htmlFor={id}>Theme</label>
      <select
        id={id}
        value={theme.theme}
        onChange={(event) => {
          const selected = event.target.value;
          if (
            selected === "system" ||
            selected === "light" ||
            selected === "dark"
          )
            theme.select(selected);
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </div>
  );
}
