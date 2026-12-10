import { z } from "zod";

const socketAttachmentSchema = z.object({
  participantId: z.string().uuid(),
});

/** Reads the participant id persisted on a hibernated socket. */
export function readSocketParticipantId(socket: WebSocket): string | null {
  const parsed = socketAttachmentSchema.safeParse(
    socket.deserializeAttachment(),
  );
  return parsed.success ? parsed.data.participantId : null;
}
