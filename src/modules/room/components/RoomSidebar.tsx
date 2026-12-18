import { useState, type KeyboardEvent, type ReactNode } from "react";
import type { RoomSnapshot } from "@/shared/contracts/domain";
import { useCompactLayout } from "../hooks/use-compact-layout";

const TABS = ["Participants", "Chat"] as const;
type Tab = (typeof TABS)[number];

interface Props {
  snapshot: RoomSnapshot;
  participants: ReactNode;
  chat: (visible: boolean) => ReactNode;
}

function unreadCount(snapshot: RoomSnapshot, seenCount: number): number {
  return snapshot.messages
    .slice(seenCount)
    .filter((message) => message.participantId !== snapshot.selfParticipantId)
    .length;
}

/**
 * Keeps both panels mounted across rotation and tab switches. Compact
 * layouts open on Participants. Unread chat counts only messages that
 * arrived after Chat was last visible.
 */
export default function RoomSidebar({ snapshot, participants, chat }: Props) {
  const compact = useCompactLayout();
  const [selection, setSelection] = useState<
    { tab: "Participants"; seenCount: number } | { tab: "Chat" } | null
  >(() =>
    compact
      ? { tab: "Participants", seenCount: snapshot.messages.length }
      : null,
  );

  // Wide layouts have no tab selection. Reset only that state on rotation
  // so the mounted chat keeps its draft and scroll position.
  if (!compact && selection) setSelection(null);
  if (compact && !selection)
    setSelection({ tab: "Participants", seenCount: snapshot.messages.length });

  const selected = selection?.tab ?? "Chat";
  const unread =
    selection?.tab === "Participants"
      ? unreadCount(snapshot, selection.seenCount)
      : 0;

  function select(tab: Tab) {
    if (tab === selected) return;
    setSelection(
      tab === "Chat" ? { tab } : { tab, seenCount: snapshot.messages.length },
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

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, tab: Tab) {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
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
              onKeyDown={(event) => moveTab(event, tab)}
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
