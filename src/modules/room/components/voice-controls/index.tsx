import type useAudioConference from "../../hooks/use-audio-conference";

type Voice = ReturnType<typeof useAudioConference>;

type Props = {
  voice: Voice;
};

export default function VoiceControls({ voice }: Props) {
  return (
    <div className="voice-controls" aria-label="Voice controls">
      <p className="voice-status" role="status">
        {voice.voiceState === "connected"
          ? "Voice connected"
          : voice.voiceState === "listener"
            ? "Listening to the room"
            : voice.voiceState === "connecting"
              ? "Connecting to voice…"
              : "Voice unavailable"}
      </p>
      {voice.micPublished ? (
        <button className="secondary-button" onClick={voice.toggleMute}>
          {voice.muted ? "Unmute microphone" : "Mute microphone"}
        </button>
      ) : voice.micDenied ? (
        <>
          <div className="listener-warning" role="status">
            <strong>You joined as a listener</strong>
            <span>
              You won’t be able to talk, but you can keep listening. Request
              microphone access to join the conversation.
            </span>
          </div>
          <button
            className="secondary-button"
            onClick={() => void voice.enableMicrophone()}
          >
            Request microphone
          </button>
        </>
      ) : voice.micRequestPending ? (
        <p className="voice-status" role="status">
          Requesting microphone access…
        </p>
      ) : (
        <button
          className="secondary-button"
          onClick={() => void voice.enableMicrophone()}
        >
          Request microphone
        </button>
      )}
      {voice.playbackBlocked && (
        <button
          className="secondary-button"
          onClick={() => void voice.enablePlayback()}
        >
          Enable voice audio
        </button>
      )}
      {voice.voiceState === "error" && (
        <button
          className="secondary-button"
          onClick={() => void voice.reconnectVoice()}
        >
          Reconnect voice
        </button>
      )}
      {voice.error && (
        <p className="error-note" role="alert">
          {voice.error}
        </p>
      )}
    </div>
  );
}
