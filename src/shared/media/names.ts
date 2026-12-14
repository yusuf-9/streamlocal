/** Object names the starter upload accepts. The client never chooses a bucket key. */
export const MEDIA_FILE_PATTERN = /^(init\.mp4|seg_\d{3,}\.m4s|captions\.vtt)$/;

export function objectKey(
  roomId: string,
  videoId: string,
  name: string,
): string {
  return `rooms/${roomId}/videos/${videoId}/${name}`;
}

export function roomPrefix(roomId: string): string {
  return `rooms/${roomId}/`;
}

export function videoPrefix(roomId: string, videoId: string): string {
  return `rooms/${roomId}/videos/${videoId}/`;
}
