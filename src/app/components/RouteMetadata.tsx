import { useEffect } from "react";
import { matchPath, useLocation } from "react-router";
import {
  publicPages,
  ROOM_ROUTE,
  type PublicPath,
} from "@/shared/contracts/paths";

/**
 * Keeps the document title, description and robots metadata aligned with the
 * current route. Rooms and unknown URLs stay out of the search index.
 */
export default function RouteMetadata() {
  const { pathname } = useLocation();

  useEffect(() => {
    const path = (pathname.replace(/\/$/, "") || "/") as PublicPath;
    const isPublic = Object.hasOwn(publicPages, path);
    const isRoom =
      matchPath("/room", pathname) || matchPath(ROOM_ROUTE, pathname);
    const page = isPublic ? publicPages[path] : publicPages["/"];
    document.title = isRoom ? "Room | Streamlocal" : page.title;
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    if (!isRoom) {
      const metadata = description ?? document.createElement("meta");
      metadata.name = "description";
      metadata.content = page.description;
      if (!description) document.head.append(metadata);
    } else description?.remove();
    const existing = document.querySelector('meta[name="robots"]');
    if (!isPublic) {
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
