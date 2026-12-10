import type { Participant } from "@/shared/rest";
import { personStatusLabel } from "../../person-status";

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
  return (
    <li className="person-row">
      <span className="avatar">
        {participant.displayName.slice(0, 1).toUpperCase()}
      </span>
      <span className="person-name">
        {participant.displayName}
        {self ? " (you)" : ""}
        <small>{personStatusLabel(participant)}</small>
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
