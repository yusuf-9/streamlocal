import { LoaderCircle } from "lucide-react";
import { Link } from "react-router";
import ReportBug from "@/common/components/ReportBug";
import AdmissionForm from "@/common/components/AdmissionForm";
import Brand from "@/common/components/Brand";
import type { PublicSettings } from "@/shared/config/settings";
import ThemeButton from "@/modules/theme/ThemeButton";
import { useRoomEntry } from "../hooks/use-room-entry";
import ConnectedRoom from "./ConnectedRoom";
import RoomUnavailable from "./RoomUnavailable";

/**
 * Announces a pending room-entry operation with a visible spinner.
 */
function LoadingStatus({ label }: { label: string }) {
  return (
    <p className="loading-status" role="status">
      <LoaderCircle className="media-spinner" size={24} aria-hidden="true" />
      <span>{label}</span>
    </p>
  );
}

/**
 * Presents stored-session checking, room information loading, the join form,
 * unavailable state or admitted room. Admission lookup, invitation loading and
 * membership revalidation stay in the entry hook.
 */
export default function RoomEntry({
  roomId,
  settings,
}: {
  roomId: string;
  settings: PublicSettings;
}) {
  const { roomName, entry, admit, showUnavailable, handleUnavailable } =
    useRoomEntry(roomId);

  if (entry.kind === "checking")
    return (
      <main className="room-shell">
        <ThemeButton />
        <LoadingStatus label="Reconnecting to the room…" />
      </main>
    );

  if (entry.kind === "admitted")
    return (
      <ConnectedRoom
        admission={entry.admission}
        settings={settings}
        onUnavailable={handleUnavailable}
      />
    );

  return (
    <main className="room-admission">
      <header className="room-admission-header">
        <Brand />
        <div className="flex items-center gap-1">
          <ReportBug compact />
          <ThemeButton />
        </div>
      </header>
      <section className="join-card">
        <Link to="/" className="join-back">
          ← Home
        </Link>
        {entry.kind === "loading" ? (
          <LoadingStatus label="Loading room…" />
        ) : entry.unavailable ? (
          <RoomUnavailable text="The room could not be found or has already closed." />
        ) : (
          <>
            <p className="eyebrow">Room invitation</p>
            <h1 dir="auto">{roomName ?? "Join a watch room"}</h1>
            <p>
              Choose the display name others will see in this room. You’ll watch
              the host’s local video together, with no quality loss.
            </p>
            {entry.notice && <p role="status">{entry.notice}</p>}
            <AdmissionForm
              roomId={roomId}
              siteKey={settings.turnstileSiteKey}
              admitted={admit}
              unavailable={showUnavailable}
            />
          </>
        )}
      </section>
    </main>
  );
}
