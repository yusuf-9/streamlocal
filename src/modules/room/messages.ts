const CHAT_ERRORS: Record<string, string> = {
  CHAT_RATE_LIMITED: "You’re sending messages too quickly. Try again shortly.",
  RECONNECTING: "You are reconnecting. Please try sending again.",
  HISTORY_UNAVAILABLE: "Chat history could not be loaded.",
  OLDER_UNAVAILABLE: "Older messages could not be loaded. Try again.",
  CHAT_FAILED: "Message could not be sent.",
};

export function chatErrorText(code: string, maxLength = 2000): string {
  if (code === "CHAT_INVALID") {
    return `Messages must be 1 to ${maxLength} characters.`;
  }
  return CHAT_ERRORS[code] ?? CHAT_ERRORS.CHAT_FAILED;
}

export const roomConnectionLabel = {
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting…",
  ended: "Session ended",
} as const;

export type RoomConnection = keyof typeof roomConnectionLabel;

const VIDEO_ERRORS: Record<string, string> = {
  FILE_TOO_LARGE: "This file is over the upload limit.",
  NOT_HOST: "Only the host can change the video.",
  SEEK_OUT_OF_RANGE: "That position is not uploaded yet.",
  WAITING_FOR_UPLOAD: "Playback is waiting for more of the video to upload.",
  UPLOAD_INCOMPLETE: "The video is still uploading.",
  FINGERPRINT_MISMATCH: "Choose the same video file to continue this upload.",
  UPLOAD_FAILED: "The upload failed. You can try the same file again.",
  PLAYLIST_FAILED: "The live playlist could not be updated.",
  INVALID_MEDIA: "This video could not be accepted.",
};

export function videoErrorText(code: string, fallback?: string): string {
  return VIDEO_ERRORS[code] ?? fallback ?? "The video could not be played.";
}
