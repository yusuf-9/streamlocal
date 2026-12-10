export type {
  Participant,
  PublicConfig,
  RoomSnapshot,
  RoomStatus,
} from "@/shared/rest";

export type ParticipantEventType =
  "participant:joined" | "participant:updated" | "participant:left";
