import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import useStore from "../../../store";
import { Avatar } from "../../../components/ui/Avatar";
import { Button } from "../../../components/ui/Button";
import { IconButton } from "../../../components/ui/IconButton";
import { Tooltip } from "../../../components/ui/Tooltip";
import { Brand } from "../../../components/Brand";
import { goHome } from "../utils";
import { cn } from "../../../lib/cn";

const useDummyFeed = new URLSearchParams(window.location.search).has("useDummyVideoFeed");
const autoJoin = new URLSearchParams(window.location.search).has("auto_join");

async function getDummyVideoStream() {
  const video = document.createElement("video");
  video.src = `${import.meta.env.BASE_URL}dummy-video.mp4`;
  video.loop = true;
  video.muted = true;
  video.playsInline = true;

  await new Promise((resolve, reject) => {
    video.addEventListener("canplay", resolve, { once: true });
    video.addEventListener("error", reject, { once: true });
    video.play().catch(reject);
  });

  const capturedStream = video.captureStream();

  let audioTrack;
  if (capturedStream.getAudioTracks().length > 0) {
    audioTrack = capturedStream.getAudioTracks()[0];
  } else {
    const audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    audioTrack = dest.stream.getAudioTracks()[0];
    audioTrack._audioCtx = audioCtx;
  }

  const stream = new MediaStream([...capturedStream.getVideoTracks(), audioTrack]);
  stream._sourceVideo = video;

  return stream;
}

export function PreJoin() {
  const {
    room,
    user,
    userToken,
    members,
    roomManager,
    conferenceState,
    updateConferenceState,
    addLocalFeed,
  } = useStore();

  const [stream, setStream] = useState(null);
  const [streamLoaded, setStreamLoaded] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [videoEnabled, setVideoEnabled] = useState(true);
  const [cameraError, setCameraError] = useState(null);
  const [isRequesting, setIsRequesting] = useState(false);
  const [isJoining, setIsJoining] = useState(false);

  const videoRef = useRef(null);
  const requestedRef = useRef(false);
  const autoJoinTriggeredRef = useRef(false);

  const requestCameraAccess = useCallback(async () => {
    setIsRequesting(true);
    setCameraError(null);
    setStreamLoaded(false);

    try {
      const mediaStream = useDummyFeed
        ? await getDummyVideoStream()
        : await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              sampleRate: 48000,
              sampleSize: 16,
              channelCount: 2,
            },
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
      }

      setStream(mediaStream);
      setStreamLoaded(true);
    } catch (error) {
      setCameraError(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setIsRequesting(false);
    }
  }, []);

  useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;
    requestCameraAccess();
  }, [requestCameraAccess]);

  const handleJoin = useCallback(() => {
    if (!stream || !roomManager || isJoining) return;

    setIsJoining(true);
    updateConferenceState({
      step: "joined",
      joinRequestState: { isLoading: true, error: null },
    });

    roomManager.tempLocalStream = stream;

    addLocalFeed({
      id: `local-temp-${Date.now()}`,
      feedId: null,
      userId: user?.id,
      feedType: "camera",
      audioEnabled,
      videoEnabled,
      handRaised: false,
      stream,
      isLocal: true,
      userName: "You",
    });

    roomManager.joinConferenceAsPublisher({
      feedType: "camera",
      audio: audioEnabled,
      video: videoEnabled,
    });
  }, [
    addLocalFeed,
    audioEnabled,
    isJoining,
    roomManager,
    stream,
    updateConferenceState,
    user?.id,
    videoEnabled,
  ]);

  useEffect(() => {
    if (!autoJoin || !streamLoaded || autoJoinTriggeredRef.current) return;
    autoJoinTriggeredRef.current = true;
    handleJoin();
  }, [handleJoin, streamLoaded]);

  const membersInCall = members.filter((member) => member.joinedCall);
  const joinError = conferenceState.joinRequestState.error;
  const showVideo = streamLoaded && videoEnabled;

  const handleLeaveRoom = async () => {
    try {
      if (roomManager && room && userToken) {
        await roomManager.leaveRoom(room.id, userToken);
      }
    } catch (error) {
      console.error("Failed to leave room:", error);
    } finally {
      goHome();
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex items-center justify-between px-5 py-4 sm:px-8">
        <Brand />
        <Button variant="ghost" size="sm" onClick={handleLeaveRoom}>
          <ArrowLeft className="h-4 w-4" />
          Leave room
        </Button>
      </header>

      <main className="flex flex-1 items-center justify-center px-5 pb-8 sm:px-8">
        <div className="grid w-full max-w-5xl gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(320px,1fr)]">
          <section className="relative aspect-video overflow-hidden rounded-3xl border border-border bg-black shadow-elevated">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={cn(
                "h-full w-full scale-x-[-1] object-cover transition-opacity duration-200",
                showVideo ? "opacity-100" : "opacity-0",
              )}
            />

            {!showVideo && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.05),transparent_65%)]">
                {isRequesting ? (
                  <>
                    <Loader2 className="h-8 w-8 animate-spin text-accent" />
                    <p className="text-sm text-muted">Requesting camera access…</p>
                  </>
                ) : (
                  <>
                    <Avatar name={user?.name} size="xl" />
                    <div className="text-center">
                      <p className="text-sm font-medium text-foreground">{user?.name}</p>
                      <p className="mt-1 text-xs text-muted">
                        {streamLoaded ? "Camera is off" : "Camera unavailable"}
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-xs font-medium text-white backdrop-blur">
              <ShieldCheck className="h-3.5 w-3.5" />
              Preview
            </div>

            <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 bg-gradient-to-t from-black/80 to-transparent px-4 pb-4 pt-10">
              <Tooltip label={audioEnabled ? "Mute microphone" : "Unmute microphone"}>
                <IconButton
                  tone={audioEnabled ? "default" : "muted"}
                  label={audioEnabled ? "Mute microphone" : "Unmute microphone"}
                  aria-pressed={!audioEnabled}
                  onClick={() => setAudioEnabled((value) => !value)}
                  className="border-white/10 bg-black/50 text-white backdrop-blur hover:bg-white/15"
                >
                  {audioEnabled ? <Mic /> : <MicOff />}
                </IconButton>
              </Tooltip>

              <Tooltip label={videoEnabled ? "Turn camera off" : "Turn camera on"}>
                <IconButton
                  tone={videoEnabled ? "default" : "muted"}
                  label={videoEnabled ? "Turn camera off" : "Turn camera on"}
                  aria-pressed={!videoEnabled}
                  onClick={() => setVideoEnabled((value) => !value)}
                  className="border-white/10 bg-black/50 text-white backdrop-blur hover:bg-white/15"
                >
                  {videoEnabled ? <Video /> : <VideoOff />}
                </IconButton>
              </Tooltip>
            </div>
          </section>

          <section className="flex flex-col rounded-3xl border border-border bg-surface p-6 shadow-elevated sm:p-7">
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-accent">
              Ready to join?
            </p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
              {room?.name || "Meeting"}
            </h1>
            <p className="mt-1 text-sm text-muted">
              You&apos;ll join as{" "}
              <span className="font-medium text-muted-strong">{user?.name || "Guest"}</span>
            </p>

            <div className="mt-6 flex items-center gap-3 rounded-2xl border border-border bg-canvas/50 p-3.5">
              <div className="flex -space-x-2">
                {membersInCall.slice(0, 3).map((member) => (
                  <Avatar
                    key={member.id}
                    name={member.name}
                    size="sm"
                    className="ring-2 ring-surface"
                  />
                ))}
                {membersInCall.length === 0 && (
                  <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-surface-raised text-muted ring-1 ring-white/10">
                    <Users className="h-4 w-4" />
                  </span>
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {membersInCall.length === 0
                    ? "You're the first one here"
                    : `${membersInCall.length} ${membersInCall.length === 1 ? "person" : "people"} in the call`}
                </p>
                <p className="truncate text-xs text-muted">The room is ready when you are.</p>
              </div>
            </div>

            <div className="mt-auto space-y-4 pt-6">
              {(cameraError || joinError) && (
                <div className="rounded-2xl border border-danger/25 bg-danger-soft/70 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-danger">
                        {cameraError ? "Camera access failed" : "Could not join the call"}
                      </p>
                      <p className="mt-0.5 break-words text-xs leading-relaxed text-danger/80">
                        {cameraError || joinError}
                      </p>
                      {cameraError && (
                        <button
                          type="button"
                          onClick={requestCameraAccess}
                          className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-danger hover:text-foreground"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Try again
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <Button
                size="lg"
                className="w-full"
                onClick={handleJoin}
                disabled={!streamLoaded || isJoining}
              >
                {isJoining ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Joining…
                  </>
                ) : (
                  "Join now"
                )}
              </Button>

              <p className="text-center text-xs text-muted">
                Your camera and microphone are only shared once you join.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
