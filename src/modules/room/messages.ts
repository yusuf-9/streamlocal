const CHAT_ERRORS: Record<string, string> = {
  CHAT_INVALID: "Messages must be 1 to 2000 characters.",
  CHAT_RATE_LIMITED: "You’re sending messages too quickly. Try again shortly.",
  RECONNECTING: "You are reconnecting. Please try sending again.",
  HISTORY_UNAVAILABLE: "Chat history could not be loaded.",
  OLDER_UNAVAILABLE: "Older messages could not be loaded. Try again.",
  CHAT_FAILED: "Message could not be sent.",
};

export function chatErrorText(code: string): string {
  return CHAT_ERRORS[code] ?? CHAT_ERRORS.CHAT_FAILED;
}

export const roomConnectionLabel = {
  connecting: "Connecting",
  connected: "Connected",
  reconnecting: "Reconnecting…",
  ended: "Session ended",
} as const;

export type RoomConnection = keyof typeof roomConnectionLabel;
