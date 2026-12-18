import { useEffect, useState, type ReactNode } from "react";
import type { RoomSnapshot } from "@/shared/contracts/domain";

const TABS = ["Participants", "Chat"] as const;
type Tab = (typeof TABS)[number];

interface Props {
  snapshot: RoomSnapshot;
  participants: ReactNode;
  chat: (visible: boolean) => ReactNode;
}

/**
 * Keeps both panels mounted across rotation and tab switches. Compact
 * layouts open on Participants. Unread chat counts only messages that
 * arrived after Chat was last visible.
 */
export default function RoomSidebar({ snapshot, participants, chat }: Props) {
  const [query] = useState(() =>
    window.matchMedia(
      "(max-width: 700px), (max-width: 60rem) and (max-height: 500px)",
    ),
  );
  const [compact, setCompact] = useState(query.matches);
  const [chatSelected, setChatSelected] = useState(!query.matches);
  const [seenCount, setSeenCount] = useState(snapshot.messages.length);
  useEffect(() => {
    function resize() {
      const nextCompact = query.matches;
      setCompact(nextCompact);
      if (nextCompact) {
        setChatSelected(false);
        setSeenCount(snapshot.messages.length);
      } else {
        setChatSelected(true);
      }
    }
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, [query, snapshot.messages.length]);
  const selected: Tab = !compact || chatSelected ? "Chat" : "Participants";
  const unread =
    compact && !chatSelected
      ? snapshot.messages
          .slice(seenCount)
          .filter(
            (message) => message.participantId !== snapshot.selfParticipantId,
          ).length
      : 0;
  function select(tab: Tab) {
    if (tab === "Chat") {
      setChatSelected(true);
      setSeenCount(snapshot.messages.length);
      return;
    }
    setChatSelected(false);
    setSeenCount(snapshot.messages.length);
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
                    ? "Participants"
                    : event.key === "End"
                      ? "Chat"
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
