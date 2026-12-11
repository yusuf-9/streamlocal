import type { CSSProperties } from "react";
import { Toaster } from "sonner";

const toasterStyle = {
  fontFamily: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
  "--error-bg": "#2a1c18",
  "--error-border": "rgba(232, 158, 127, 0.28)",
  "--error-text": "#f6d2c6",
} as CSSProperties;

export default function RoomToaster() {
  return (
    <Toaster
      theme="dark"
      richColors
      closeButton
      position="top-right"
      duration={5000}
      offset={16}
      gap={8}
      containerAriaLabel="Room errors"
      style={toasterStyle}
    />
  );
}
