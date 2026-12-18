import { useEffect } from "react";
import { useLocation } from "react-router";
import { publicPages, type PublicPath } from "@/shared/contracts/paths";

/**
 * Keeps the document title, description and robots metadata aligned with the
 * current route. Room URLs stay noindex and drop the public description.
 */
export default function RouteMetadata() {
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
