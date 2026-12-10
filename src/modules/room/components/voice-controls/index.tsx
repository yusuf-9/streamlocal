import type { ReactNode } from "react";
import type useAudioConference from "../../hooks/use-audio-conference";

type Voice = ReturnType<typeof useAudioConference>;

type Props = {
  voice: Voice;
  children?: ReactNode;
};

export default function VoiceControls({ voice, children }: Props) {
  const muteLabel = voice.muted ? "Unmute microphone" : "Mute microphone";

  return (
    <>
      {(voice.micDenied || voice.error) && (
        <div className="room-notices">
          {voice.micDenied && (
            <p className="listener-warning" role="status">
              <strong>You joined as a listener.</strong>
              <span>
                Allow the microphone in your browser’s site settings, then
                request access again. You can keep listening until then.
                Headphones are recommended to prevent echo.
              </span>
            </p>
          )}
          {voice.error && (
            <p className="error-note" role="alert">
              {voice.error}
            </p>
          )}
        </div>
      )}
      <div className="room-toolbar">
        <div className="toolbar-actions" aria-label="Voice controls">
          {voice.micPublished ? (
            <IconButton label={muteLabel} onClick={voice.toggleMute}>
              <MicIcon muted={voice.muted} />
            </IconButton>
          ) : (
            <IconButton
              label={
                voice.micRequestPending
                  ? "Requesting microphone access"
                  : "Request microphone"
              }
              onClick={() => void voice.enableMicrophone()}
            >
              <MicIcon muted />
            </IconButton>
          )}
          {voice.playbackBlocked && (
            <IconButton
              label="Enable voice audio"
              onClick={() => void voice.enablePlayback()}
            >
              <SpeakerIcon />
            </IconButton>
          )}
          {voice.voiceState === "error" && (
            <IconButton
              label="Reconnect voice"
              onClick={() => void voice.reconnectVoice()}
            >
              <RefreshIcon />
            </IconButton>
          )}
        </div>
        {children}
      </div>
    </>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      data-tooltip={label}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function MicIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M5 11a7 7 0 0 0 14 0M12 18v3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {muted && (
        <path
          d="M5 5l14 14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function SpeakerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M4 10v4h4l5 4V6L8 10H4Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M16 9a4 4 0 0 1 0 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M20 12a8 8 0 1 1-2.2-5.5M20 4v5h-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
