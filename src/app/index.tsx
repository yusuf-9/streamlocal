import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Toaster } from "sonner";
import { Link, Route, Routes } from "react-router";
import { ROOM_ROUTE } from "@/shared/contracts/paths";
import type { PublicSettings } from "@/shared/config/settings";
import AppVersion from "@/common/components/AppVersion";
import ThemeProvider from "@/modules/theme/ThemeProvider";
import type { ThemeEnvironment } from "@/modules/theme/theme";
import Room from "@/modules/room";
import Landing from "@/modules/landing";
import About from "./components/About";
import Privacy from "./components/Privacy";
import PublicLayout from "./components/PublicLayout";
import RouteMetadata from "./components/RouteMetadata";
import Terms from "./components/Terms";

/**
 * Fullscreen elements occupy the browser top layer. Keep the notification
 * surface inside the player while it owns that layer.
 */
function Notifications() {
  const [target, setTarget] = useState<Element | null>(null);
  useEffect(() => {
    const update = () => setTarget(document.fullscreenElement);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const playerOffset = {
    bottom: "calc(96px + env(safe-area-inset-bottom, 0px))",
  };
  return target ? (
    createPortal(
      <Toaster
        position="bottom-center"
        offset={playerOffset}
        mobileOffset={playerOffset}
        richColors
      />,
      target,
    )
  ) : (
    <Toaster position="bottom-center" richColors />
  );
}

export default function App({
  settings,
  theme,
}: {
  settings: PublicSettings;
  theme?: ThemeEnvironment;
}) {
  return (
    <ThemeProvider environment={theme}>
      <RouteMetadata />
      <Notifications />
      <Routes>
        <Route element={<PublicLayout />}>
          <Route
            index
            element={<Landing siteKey={settings.turnstileSiteKey} />}
          />
          <Route path="about" element={<About settings={settings} />} />
          <Route path="privacy" element={<Privacy />} />
          <Route path="terms" element={<Terms />} />
        </Route>
        <Route path={ROOM_ROUTE} element={<Room settings={settings} />} />
        <Route path="/room" element={<Room settings={settings} />} />
        <Route
          path="*"
          element={
            <main className="room-shell">
              <h1>Page unavailable</h1>
              <Link to="/">Back to Streamlocal</Link>
            </main>
          }
        />
      </Routes>
      <AppVersion />
    </ThemeProvider>
  );
}
