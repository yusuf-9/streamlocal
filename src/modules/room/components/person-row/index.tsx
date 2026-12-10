import type { Participant } from "@/shared/rest";

type Props = {
  participant: Participant;
  self: boolean;
  volume: number;
  onVolumeChange: (volume: number) => void;
};

export default function PersonRow({
  participant,
  self,
  volume,
  onVolumeChange,
}: Props) {
  const micTitle =
    participant.microphoneAvailable === null
      ? "Microphone not checked"
      : participant.microphoneAvailable
        ? "Microphone available"
        : "Listener mode";

  return (
    <li className="person-row">
      <span className="avatar">
        {participant.displayName.slice(0, 1).toUpperCase()}
      </span>
      <span className="person-name">
        {participant.displayName}
        {self ? " (you)" : ""}
        <small>
          {participant.role === "host"
            ? "Host"
            : participant.presence === "reconnecting"
              ? "Reconnecting"
              : participant.isSpeaking
                ? "Speaking"
                : "In room"}
        </small>
      </span>
      <span
        className="mic-state"
        title={
          participant.audioSessionId
            ? participant.microphoneMuted
              ? "Microphone muted"
              : "Microphone live"
            : micTitle
        }
      >
        {participant.audioSessionId
          ? participant.microphoneMuted
            ? "◌"
            : "◉"
          : participant.microphoneAvailable === null
            ? "—"
            : participant.microphoneAvailable
              ? "◉"
              : "◌"}
      </span>
      {!self && participant.audioSessionId && (
        <label className="person-volume">
          Voice{" "}
          <input
            aria-label={`Voice volume for ${participant.displayName}`}
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={volume}
            onChange={(event) => onVolumeChange(Number(event.target.value))}
          />
        </label>
      )}
    </li>
  );
}
