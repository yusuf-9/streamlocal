import type { Participant } from "@/shared/rest";

type Props = {
  participant: Participant;
  self: boolean;
};

export default function PersonRow({ participant, self }: Props) {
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
              : "In room"}
        </small>
      </span>
      <span className="mic-state" title={micTitle}>
        {participant.microphoneAvailable === null
          ? "—"
          : participant.microphoneAvailable
            ? "◉"
            : "◌"}
      </span>
    </li>
  );
}
