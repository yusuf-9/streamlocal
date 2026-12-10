import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoomDependencies } from "../contexts/dependencies.context";
import { useRoomStore } from "../contexts/store.context";

type VoiceState = "connecting" | "connected" | "listener" | "error";

/** Publish keeps the snapshot mute. A missing flag is not an explicit mute. */
export function publishedMicrophoneMuted(
  microphoneMuted: boolean | null | undefined,
): boolean {
  return microphoneMuted === true;
}

export default function useAudioConference() {
  const { audio, microphone, socket } = useRoomDependencies();
  const snapshot = useRoomStore((state) => state.snapshot);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const autoMicAttemptedRef = useRef(false);
  const disposeTimerRef = useRef<number | null>(null);
  const [voiceState, setVoiceState] = useState<VoiceState>("connecting");
  const [error, setError] = useState("");
  const [micPublished, setMicPublished] = useState(false);
  const [micRequestPending, setMicRequestPending] = useState(true);
  const [micDenied, setMicDenied] = useState(false);
  const [muted, setMuted] = useState(true);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  const self = snapshot?.participants.find(
    (person) => person.id === snapshot.selfParticipantId,
  );
  const publicationKey = useMemo(
    () =>
      snapshot?.participants
        .filter((person) => person.audioSessionId)
        .map((person) => `${person.id}:${person.audioSessionId}`)
        .sort()
        .join("|") ?? "",
    [snapshot?.participants],
  );

  const subscribe = useCallback(
    async (restart = false) => {
      const current = snapshotRef.current;
      if (!current) return;
      try {
        setVoiceState("connecting");
        await audio.subscribe(current.participants, restart);
        setVoiceState(micPublished ? "connected" : "listener");
        setError("");
        setPlaybackBlocked(audio.isPlaybackBlocked());
      } catch (cause) {
        setVoiceState("error");
        setError(
          cause instanceof Error ? cause.message : "Voice connection failed.",
        );
      }
    },
    [audio, micPublished],
  );

  useEffect(() => {
    void subscribe();
  }, [publicationKey, subscribe]);
  useEffect(() => {
    audio.setOnConnectionFailure(() => {
      setVoiceState("error");
      setError("Voice connection was interrupted. Reconnect to continue.");
    });
    return () => audio.setOnConnectionFailure(() => undefined);
  }, [audio]);
  useEffect(() => {
    audio.setOnPlaybackBlocked(setPlaybackBlocked);
    return () => audio.setOnPlaybackBlocked(() => undefined);
  }, [audio]);
  useEffect(() => {
    if (disposeTimerRef.current !== null) {
      window.clearTimeout(disposeTimerRef.current);
      disposeTimerRef.current = null;
    }
    return () => {
      disposeTimerRef.current = window.setTimeout(() => {
        audio.dispose();
        disposeTimerRef.current = null;
      }, 0);
    };
  }, [audio]);

  const enableMicrophone = useCallback(async () => {
    setError("");
    setMicRequestPending(true);
    setMicDenied(false);
    try {
      if (!microphone.currentStream()) await microphone.requestAccess();
      await audio.publishMicrophone();
      await audio.startSpeakingDetection((isSpeaking) =>
        socket.setSpeaking(isSpeaking),
      );
      const current = snapshotRef.current;
      const selfMute = publishedMicrophoneMuted(
        current?.participants.find(
          (person) => person.id === current.selfParticipantId,
        )?.microphoneMuted,
      );
      audio.setMuted(selfMute);
      setMicPublished(true);
      setMicRequestPending(false);
      setMuted(selfMute);
      socket.setMicrophoneMuted(selfMute);
      setVoiceState("connected");
    } catch (cause) {
      setMicRequestPending(false);
      setMicDenied(true);
      setError(
        cause instanceof Error
          ? cause.message
          : "Microphone could not connect.",
      );
    }
  }, [microphone, audio, socket]);

  useEffect(() => {
    if (self?.audioSessionId) return;
    if (autoMicAttemptedRef.current && !microphone.currentStream()) return;
    autoMicAttemptedRef.current = true;
    void enableMicrophone();
  }, [enableMicrophone, microphone, self?.audioSessionId]);

  const toggleMute = () => {
    const next = !muted;
    audio.setMuted(next);
    socket.setMicrophoneMuted(next);
    if (next) socket.setSpeaking(false);
    setMuted(next);
  };

  const enablePlayback = async () => {
    try {
      await audio.playRemoteAudio();
      setPlaybackBlocked(false);
      setError("");
    } catch {
      setPlaybackBlocked(true);
      setError(
        "Audio playback is still blocked. Check the browser's site sound settings.",
      );
    }
  };

  const reconnectVoice = async () => {
    setError("");
    if (audio.hasMicrophone()) await enableMicrophone();
    await subscribe(true);
  };

  const setVolume = (participantId: string, volume: number) => {
    audio.setVolume(participantId, volume);
    setVolumes((current) => ({ ...current, [participantId]: volume }));
  };

  return {
    voiceState,
    error,
    micPublished,
    micRequestPending,
    micDenied,
    muted,
    playbackBlocked,
    volumes,
    selfParticipantId: self?.id,
    enableMicrophone,
    toggleMute,
    enablePlayback,
    reconnectVoice,
    setVolume,
  };
}
