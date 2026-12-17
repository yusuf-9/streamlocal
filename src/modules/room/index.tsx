import VideoPlayer from "./components/VideoPlayer";
import VideoUpload from "./components/VideoUpload";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { Link2, LogOut, Mic, MicOff } from "lucide-react";
import { useDependencies } from "@/app/contexts/dependency.context";
import AdmissionForm from "@/common/components/AdmissionForm";
import Brand from "@/common/components/Brand";
import Button from "@/common/components/Button";
import type { PublicSettings } from "@/shared/config/settings";
import { uuidSchema } from "@/shared/contracts/domain";
import type { AdmissionResponse } from "@/shared/contracts/http";
import ThemeButton from "@/modules/theme/ThemeButton";
import RoomStoreProvider from "./contexts/store.provider";
import { useRoomStore } from "./contexts/store.context";
import { useRoomConnection } from "./hooks/use-room-connection";
import { useVoiceConnection } from "./hooks/use-voice-connection";
import RoomConfirmation from "./components/RoomConfirmation";
import RoomOverview from "./components/RoomOverview";

interface RoomScope {
  roomId: string;
  settings: PublicSettings;
}

/**
 * Scopes admission and connection resources to the canonical room ID. A
 * direct link needs a new admission unless this application already holds it.
 */
export default function Room({ settings }: { settings: PublicSettings }) {
  const { roomId } = useParams();
  const id = uuidSchema.safeParse(roomId);
  if (!id.success)
    return (
      <main className="room-shell">
        <ThemeButton />
        <RoomUnavailable text="This room link is invalid." />
      </main>
    );
  const canonicalId = id.data.toLowerCase();
  return (
    <RoomStoreProvider key={canonicalId}>
      <RoomEntry roomId={canonicalId} settings={settings} />
    </RoomStoreProvider>
  );
}

type RoomEntryState =
  | { kind: "checking"; admission: Readonly<AdmissionResponse> }
  | { kind: "admitted"; admission: Readonly<AdmissionResponse> }
  | { kind: "join"; unavailable: boolean; notice: string | null };

const REJOIN_REJECTED_NOTICE =
  "Your previous room session could not be restored. Join again to continue.";

function RoomEntry({ roomId, settings }: RoomScope) {
  const { identity, roomsApi } = useDependencies();
  const [entry, setEntry] = useState<RoomEntryState>(() => {
    const stored = identity.read(roomId);
    return stored
      ? { kind: "checking", admission: stored }
      : { kind: "join", unavailable: false, notice: null };
  });

  useEffect(() => {
    if (entry.kind !== "checking") return;
    const controller = new AbortController();
    const { admission } = entry;
    void roomsApi
      .verifyMembership(roomId, admission.token, controller.signal)
      .then(([membership, error]) => {
        if (controller.signal.aborted) return;
        if (
          membership &&
          membership.roomId === admission.roomId &&
          membership.participantId === admission.participantId
        ) {
          setEntry({ kind: "admitted", admission });
          return;
        }
        if (
          membership ||
          error === "FORBIDDEN" ||
          error === "UNAUTHORIZED" ||
          error === "INVALID_INPUT"
        ) {
          identity.clear(roomId);
          setEntry({
            kind: "join",
            unavailable: false,
            notice: REJOIN_REJECTED_NOTICE,
          });
          return;
        }
        if (error === "ROOM_UNAVAILABLE") {
          identity.clear(roomId);
          setEntry({ kind: "join", unavailable: true, notice: null });
          return;
        }
        setEntry({ kind: "admitted", admission });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        console.warn("Room session could not be revalidated.");
        setEntry({ kind: "admitted", admission });
      });
    return () => controller.abort();
  }, [entry, identity, roomId, roomsApi]);

  const handleUnavailable = useCallback(() => {
    identity.clear(roomId);
    setEntry({
      kind: "join",
      unavailable: false,
      notice: REJOIN_REJECTED_NOTICE,
    });
  }, [identity, roomId]);

  if (entry.kind === "checking")
    return (
      <main className="room-shell">
        <ThemeButton />
        <p role="status">Reconnecting to the room…</p>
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
        <ThemeButton />
      </header>
      <section className="join-card">
        <Link to="/" className="join-back">
          ← Home
        </Link>
        {entry.unavailable ? (
          <RoomUnavailable text="The room could not be found or has already closed." />
        ) : (
          <>
            <p className="eyebrow">Room invitation</p>
            <h1>Join a watch room</h1>
            <p>
              Choose the display name others will see in this room. The host
              streams a local video without re-encoding, so you’ll watch it
              without any quality loss.
            </p>
            {entry.notice && <p role="status">{entry.notice}</p>}
            <AdmissionForm
              roomId={roomId}
              siteKey={settings.turnstileSiteKey}
              admitted={(admission) =>
                setEntry({ kind: "admitted", admission })
              }
              unavailable={() =>
                setEntry({
                  kind: "join",
                  unavailable: true,
                  notice: null,
                })
              }
            />
          </>
        )}
      </section>
    </main>
  );
}

function ConnectedRoom({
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
  const terminal =
    controller.state === "closed" ||
    controller.state === "unavailable" ||
    controller.state === "left";
  useEffect(() => {
    if (controller.state === "unavailable") onUnavailable();
  }, [controller.state, onUnavailable]);
  const voice = useVoiceConnection(
    snapshot && !terminal ? admission.participantId : null,
    settings,
    controller.sendVoice,
    connected,
    snapshot?.voiceSessions,
  );
  const lastVoiceStatus = useRef(voice.view?.status ?? null);
  useEffect(() => {
    const status = voice.view?.status ?? null;
    if (status === "FAILED" && lastVoiceStatus.current !== "FAILED")
      toast.error(
        "Voice connection failed. Retry voice or continue listening.",
      );
    lastVoiceStatus.current = status;
  }, [voice.view?.status]);
  const lastCapture = useRef(voice.view?.capture ?? "pending");
  useEffect(() => {
    const capture = voice.view?.capture ?? "pending";
    if (
      capture === "unavailable" &&
      lastCapture.current !== "unavailable" &&
      voice.view
    )
      toast.error("Microphone unavailable. You can still listen to others.");
    lastCapture.current = capture;
  }, [voice.view]);

  if (terminal) {
    return (
      <main className="room-shell">
        <ThemeButton />
        {controller.state === "closed" ? (
          <>
            <h1>Room closed</h1>
            <p>
              {controller.reason === "EXPIRED"
                ? "This room expired."
                : "The host ended this room."}
            </p>
            <Link to="/">Back to Streamlocal</Link>
          </>
        ) : controller.state === "unavailable" ? (
          <p role="status">Returning to the join form…</p>
        ) : (
          <p role="status">Returning to Streamlocal…</p>
        )}
      </main>
    );
  }

  return (
    <main className="room-shell active-room">
      <header className="room-header">
        <Brand homeLink={false} />
        <div className="room-heading">
          <h1>Watch room</h1>
          {snapshot && (
            <small>
              {
                snapshot.participants.filter(
                  ({ status }) => status === "CONNECTED",
                ).length
              }{" "}
              connected
            </small>
          )}
        </div>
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

function RoomUnavailable({ text }: { text: string }) {
  return (
    <>
      <h1>Room unavailable</h1>
      <p>{text}</p>
      <Link to="/">Back to Streamlocal</Link>
    </>
  );
}
