import { MEDIA_FILE_PATTERN, objectKey } from "../../../src/shared/media/names";
import type { Principal, RoomAuthorization } from "./authorization";
import type { RoomRepository } from "./repository";

export interface MediaGrant {
  readonly key: string;
  readonly expiresAt: number;
}

/**
 * Grants reads for a currently published object after validating live room
 * membership. The resulting object key and deadline constrain edge signing.
 */
export function authorizeRoomMedia(
  repository: RoomRepository,
  authorization: RoomAuthorization,
  principal: Principal,
  videoId: string,
  filename: string,
  now: number,
): MediaGrant | null {
  const room = repository.findRoom();
  const participant = repository.findMembership(
    principal.roomId,
    principal.participantId,
  );
  if (!room || !authorization.member(principal, { room, participant }, now))
    return null;
  if (filename !== "playlist.m3u8" && !MEDIA_FILE_PATTERN.test(filename))
    return null;

  const media = repository.findMedia(principal.roomId, videoId);
  if (
    !media ||
    media.status === "DISCARDING" ||
    media.availability === "UNAVAILABLE"
  )
    return null;
  if (filename === "captions.vtt" && !media.hasSubtitles) return null;
  if (filename.startsWith("seg_")) {
    const index = Number(filename.slice(4, -4));
    if (
      !Number.isSafeInteger(index) ||
      index >= media.uploadedSegments ||
      filename !== `seg_${String(index).padStart(3, "0")}.m4s`
    )
      return null;
  }
  return {
    key: objectKey(principal.roomId, videoId, filename),
    expiresAt: room.expiresAt,
  };
}
