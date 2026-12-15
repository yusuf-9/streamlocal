import { Toaster } from "sonner";
import { useEffect } from "react";
import { Link, Route, Routes, useLocation } from "react-router";
import {
  publicPages,
  ROOM_ROUTE,
  type PublicPath,
} from "@/shared/contracts/paths";
import type { PublicSettings } from "@/shared/config/settings";
import AppVersion from "@/common/components/AppVersion";
import ThemeProvider from "@/modules/theme/ThemeProvider";
import type { ThemeEnvironment } from "@/modules/theme/theme";
import Room from "@/modules/room";
import Landing from "@/modules/landing";
import PublicLayout from "./components/PublicLayout";
import { About, Privacy, Terms } from "./components/PublicPages";

function RouteMetadata() {
  const { pathname } = useLocation();
  useEffect(() => {
    const path = (pathname.replace(/\/$/, "") || "/") as PublicPath;
    document.title = Object.hasOwn(publicPages, path)
      ? publicPages[path].title
      : "Room | Streamlocal";
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    if (Object.hasOwn(publicPages, path)) {
      const metadata = description ?? document.createElement("meta");
      metadata.name = "description";
      metadata.content = publicPages[path].description;
      if (!description) document.head.append(metadata);
    } else description?.remove();
    const existing = document.querySelector('meta[name="robots"]');
    if (pathname.startsWith("/room")) {
      if (existing) return;
      const metadata = document.createElement("meta");
      metadata.name = "robots";
      metadata.content = "noindex";
      document.head.append(metadata);
    } else {
      existing?.remove();
    }
  }, [pathname]);
  return null;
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
      <Toaster
        position="bottom-center"
        toastOptions={{ className: "room-toast" }}
      />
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
