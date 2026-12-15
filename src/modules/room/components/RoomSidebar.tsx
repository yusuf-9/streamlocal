import { useEffect, useState, type ReactNode } from "react";
import type { RoomSnapshot } from "@/shared/contracts/domain";

const TABS = ["Chat", "Participants"] as const;
type Tab = (typeof TABS)[number];

interface Props {
  snapshot: RoomSnapshot;
  participants: ReactNode;
  chat: (visible: boolean) => ReactNode;
}

/**
 * Keeps both panels mounted across rotation and tab switches. A marker into
 * the room's append-only history excludes initial history, local echoes and
 * repeated snapshots from the count.
 */
export default function RoomSidebar({ snapshot, participants, chat }: Props) {
  const [query] = useState(() =>
    window.matchMedia(
      "(max-width: 700px), (max-width: 60rem) and (max-height: 500px)",
    ),
  );
  const [compact, setCompact] = useState(query.matches);
  const [hiddenSince, setHiddenSince] = useState<number | null>(null);
  useEffect(() => {
    function resize() {
      setCompact(query.matches);
      if (!query.matches) setHiddenSince(null);
    }
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, [query]);
  const selected: Tab = hiddenSince === null ? "Chat" : "Participants";
  const unread =
    hiddenSince === null
      ? 0
      : snapshot.messages
          .slice(hiddenSince)
          .filter(
            (message) => message.participantId !== snapshot.selfParticipantId,
          ).length;
  function select(tab: Tab) {
    setHiddenSince(
      tab === "Chat" ? null : (hiddenSince ?? snapshot.messages.length),
    );
  }
  function panelProps(tab: Tab) {
    return {
      id: tab + "-panel",
      role: compact ? "tabpanel" : undefined,
      "aria-labelledby": compact ? tab + "-tab" : undefined,
      hidden: compact && selected !== tab,
      tabIndex: compact ? 0 : undefined,
    };
  }
  return (
    <div className="room-sidebar">
      {compact && (
        <div role="tablist" aria-label="Room sidebar">
          {TABS.map((tab) => (
            <button
              key={tab}
              id={tab + "-tab"}
              role="tab"
              type="button"
              aria-controls={tab + "-panel"}
              aria-selected={selected === tab}
              tabIndex={selected === tab ? 0 : -1}
              onClick={() => select(tab)}
              onKeyDown={(event) => {
                if (
                  !["ArrowRight", "ArrowLeft", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? "Chat"
                    : event.key === "End"
                      ? "Participants"
                      : tab === "Chat"
                        ? "Participants"
                        : "Chat";
                select(next);
                document.getElementById(next + "-tab")?.focus();
              }}
            >
              {tab}
              {tab === "Participants" && ` (${snapshot.participants.length})`}
              {tab === "Chat" && unread > 0 && (
                <span aria-live="polite"> ({unread} unread)</span>
              )}
            </button>
          ))}
        </div>
      )}
      <div {...panelProps("Participants")}>{participants}</div>
      <div className="room-sidebar-chat" {...panelProps("Chat")}>
        {chat(selected === "Chat")}
      </div>
    </div>
  );
}
