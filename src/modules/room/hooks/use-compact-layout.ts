import { useSyncExternalStore } from "react";

const COMPACT_LAYOUT_QUERY =
  "(max-width: 700px), (max-width: 60rem) and (max-height: 500px)";

function subscribeCompactLayout(onStoreChange: () => void): () => void {
  const query = window.matchMedia(COMPACT_LAYOUT_QUERY);
  query.addEventListener("change", onStoreChange);
  return () => query.removeEventListener("change", onStoreChange);
}

function getCompactLayoutSnapshot(): boolean {
  return window.matchMedia(COMPACT_LAYOUT_QUERY).matches;
}

function getCompactLayoutServerSnapshot(): boolean {
  return false;
}

/**
 * Subscribes to the room sidebar media query. Compact layouts present
 * Participants and Chat as tabs and open on Participants.
 */
export function useCompactLayout(): boolean {
  return useSyncExternalStore(
    subscribeCompactLayout,
    getCompactLayoutSnapshot,
    getCompactLayoutServerSnapshot,
  );
}
