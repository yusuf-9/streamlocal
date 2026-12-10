import type { z } from "zod";
import {
  participantSchema,
  publicConfigSchema,
  roomSnapshotSchema,
  roomStatusSchema,
} from "./schemas";

export type Participant = z.infer<typeof participantSchema>;
export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;
export type PublicConfig = z.infer<typeof publicConfigSchema>;
export type RoomStatus = z.infer<typeof roomStatusSchema>;
