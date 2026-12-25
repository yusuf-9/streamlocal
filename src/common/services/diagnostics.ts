import { uuidSchema } from "@/shared/contracts/domain";
import { ROOM_PATH_PATTERN } from "@/shared/contracts/paths";
import type { ClientError } from "@/shared/contracts/client-errors";

/**
 * Read only coarse browser families and the room UUID at report time.
 * No URL, invitation query, or raw user agent leaves the browser.
 */
export function diagnosticContext(
  agent: string,
): Pick<ClientError, "browser" | "platform"> & { roomId?: string } {
  const browser = /Edg/.test(agent)
    ? "Edge"
    : /Chrome|CriOS/.test(agent)
      ? "Chrome"
      : /Firefox|FxiOS/.test(agent)
        ? "Firefox"
        : /Safari/.test(agent)
          ? "Safari"
          : "other";
  const platform = /iPhone|iPad|iPod/.test(agent)
    ? "iOS"
    : /Android/.test(agent)
      ? "Android"
      : "other";
  const path = typeof window === "undefined" ? "" : window.location.pathname;
  const room = uuidSchema.safeParse(ROOM_PATH_PATTERN.exec(path)?.[1]);
  return {
    browser,
    platform,
    ...(room.success && { roomId: room.data.toLowerCase() }),
  };
}
