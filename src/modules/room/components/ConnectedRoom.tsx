import ReportBug from "@/common/components/ReportBug";
import VideoPlayer from "./VideoPlayer";
import VideoUpload from "./VideoUpload";
import { useEffect, useState } from "react";
import { Link2, LogOut, Mic, MicOff } from "lucide-react";
import Brand from "@/common/components/Brand";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";
import type { AdmissionResponse } from "@/shared/contracts/http";
import ThemeButton from "@/modules/theme/ThemeButton";
import { useRoomStore } from "../contexts/store.context";
import { useRoomConnection } from "../hooks/use-room-connection";
import { useVoiceConnection } from "../hooks/use-voice-connection";
import RoomConfirmation from "./RoomConfirmation";
import RoomOverview from "./RoomOverview";
import RoomTerminal from "./RoomTerminal";

const roomDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function timestamp(value: number) {
  const date = new Date(value);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
      {roomDate.format(date)}
    </time>
  );
}

/**
 * Renders the admitted room. Connection, chat and playback commands stay on
 * the room session. Voice starts after the first snapshot and ends with this
 * view. Temporary websocket loss keeps the same VoiceConnection.
 */
export default function ConnectedRoom({
  admission,
  settings,
  onUnavailable,
}: {
  admission: Readonly<AdmissionResponse>;
  settings: PublicSettings;
  onUnavailable: () => void;
}) {
  const controller = useRoomConnection(admission, settings);
  const snapshot = useRoomStore((state) => state.snapshot);
  const [confirmation, setConfirmation] = useState<
    "leave" | "terminate" | null
  >(null);
  const host = snapshot?.room.hostParticipantId === admission.participantId;
  const connected = controller.state === "connected";
  const busy = !connected || controller.pending;
  const { state } = controller;
  const terminal =
    state === "closed" || state === "unavailable" || state === "left";

  useEffect(() => {
    if (controller.state === "unavailable") onUnavailable();
  }, [controller.state, onUnavailable]);

  const voice = useVoiceConnection(
    snapshot && !terminal ? admission.participantId : null,
    settings,
    controller.sendVoice,
    connected,
  );

  if (terminal) {
    return (
      <RoomTerminal
        state={state}
        reason={controller.reason}
        host={host}
        reference={controller.reference}
      />
    );
  }

  const room = snapshot?.room ?? admission;

  return (
    <main className="room-shell active-room">
      <header className="room-header">
        <Brand homeLink={false} />
        <div className="room-heading">
          <h1 dir="auto">{snapshot?.room.name ?? "Watch room"}</h1>
          <dl className="room-dates">
            <div>
              <dt>Created</dt>
              <dd>{timestamp(room.createdAt)}</dd>
            </div>
            <div>
              <dt>Expires</dt>
              <dd>{timestamp(room.expiresAt)}</dd>
            </div>
          </dl>
        </div>
        <ReportBug compact />
        <ThemeButton />
        <div className="room-actions">
          <Button
            aria-label="Copy invitation"
            title="Copy invitation"
            disabled={!snapshot}
            onClick={controller.copyInvitation}
          >
            <Link2 size={16} aria-hidden="true" /> Invite
          </Button>
          {voice.view?.capture === "available" && (
            <Button
              aria-label={
                voice.view.muted ? "Unmute microphone" : "Mute microphone"
              }
              title={voice.view.muted ? "Unmute microphone" : "Mute microphone"}
              aria-pressed={voice.view.muted}
              onClick={voice.toggleMute}
            >
              {voice.view.muted ? (
                <Mic size={16} aria-hidden="true" />
              ) : (
                <MicOff size={16} aria-hidden="true" />
              )}
              {voice.view.muted ? "Unmute" : "Mute"}
            </Button>
          )}
          {voice.view?.capture === "unavailable" && (
            <Button
              aria-label="Enable microphone"
              title="Enable microphone"
              onClick={voice.capture}
            >
              Enable mic
            </Button>
          )}
          <Button
            className="button-danger"
            aria-label="Leave room"
            disabled={busy}
            onClick={() =>
              host
                ? setConfirmation("leave")
                : void controller.request("room.leave")
            }
          >
            <LogOut className="room-leave-icon" size={16} aria-hidden="true" />
            Leave
          </Button>
          {host && (
            <Button
              className="button-danger"
              disabled={busy}
              onClick={() => setConfirmation("terminate")}
            >
              End room
            </Button>
          )}
        </div>
      </header>

      {controller.state === "connecting" && (
        <p role="status">Connecting to the room…</p>
      )}
      {controller.state === "reconnecting" && (
        <p role="status" className="room-banner">
          Connection lost. Reconnecting…
        </p>
      )}
      {snapshot && (
        <RoomOverview
          upload={
            <VideoUpload
              connected={connected}
              settings={settings}
              send={controller.sendUpload}
            />
          }
          video={
            <>
              {snapshot.video && snapshot.playback.status !== "IDLE" && (
                <VideoPlayer
                  key={snapshot.video.id}
                  snapshot={snapshot}
                  video={snapshot.video}
                  token={admission.token}
                  connected={connected}
                  send={controller.sendPlayback}
                  intervalSeconds={settings.playbackReportIntervalSeconds}
                />
              )}
            </>
          }
          snapshot={snapshot}
          capacity={settings.maxParticipants}
          connected={connected}
          chatMaxLength={settings.chatMaxLength}
          sendChat={controller.sendChat}
          voice={voice}
        />
      )}
      {confirmation && host && (
        <RoomConfirmation
          pending={busy}
          action={confirmation}
          cancel={() => setConfirmation(null)}
          confirm={() => {
            setConfirmation(null);
            void controller.request(
              confirmation === "leave" ? "room.leave" : "room.terminate",
            );
          }}
        />
      )}
    </main>
  );
}
